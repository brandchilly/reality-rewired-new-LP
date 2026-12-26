// Bookings database (Cloudflare D1, binding DB) and the login behind /admin.
// ADMIN_ID and ADMIN_PASSWORD are Secrets in the Cloudflare dashboard. Never write them in this repo, it is public.
const STATUSES = ['New', 'Contacted', 'Call done', 'Won', 'Not a fit', 'No show', 'Cancelled']
const SESSION = 12 * 60 * 60 // seconds
const COOKIE = '__Host-crm'
const LIMIT = 2000 // shortcut: /admin loads the newest 2000 bookings at once, add pages when there are more

const TABLES = [
  `CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, slot_start TEXT NOT NULL, name TEXT NOT NULL, whatsapp TEXT NOT NULL,
    email TEXT NOT NULL, business_type TEXT NOT NULL, revenue TEXT NOT NULL, yearly_revenue TEXT NOT NULL, challenge TEXT NOT NULL,
    utm TEXT NOT NULL, landing_url TEXT NOT NULL, referrer TEXT NOT NULL, synced INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'New', paid INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '')`,
  'CREATE TABLE IF NOT EXISTS attempts (who TEXT NOT NULL, at INTEGER NOT NULL)',
]
let ready = false

const json = (data, status = 200, headers) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
const fail = (status, detail) => json({ detail }, status)
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const bytes = (s) => new TextEncoder().encode(s)

// Counts this try too, so many tries at the same moment cannot slip through.
async function tooMany(request, db, action, max, minutes) {
  const ip = request.headers.get('CF-Connecting-IP') ?? ''
  const who = `${action} ${ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip}` // one IPv6 user owns a whole /64
  const now = Date.now()
  const [, , { results }] = await db.batch([
    db.prepare('DELETE FROM attempts WHERE at < ?').bind(now - 60 * 60 * 1000),
    db.prepare('INSERT INTO attempts (who, at) VALUES (?, ?)').bind(who, now),
    db.prepare('SELECT count(*) AS n FROM attempts WHERE who = ? AND at > ?').bind(who, now - minutes * 60 * 1000),
  ])
  return { blocked: results[0].n > max, clear: () => db.prepare('DELETE FROM attempts WHERE who = ?').bind(who).run() }
}

// The key comes from the ID and password, so changing either one logs everybody out.
const loginKey = (id, password) => crypto.subtle.importKey('raw', bytes(`${id}\n${password}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
const sign = async (key, value) => [...new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes(value)))].map((b) => b.toString(16).padStart(2, '0')).join('')
// Takes the same time however much of the text matches, so nothing can be guessed letter by letter.
const same = async (key, a, b) => crypto.subtle.verify('HMAC', key, await crypto.subtle.sign('HMAC', key, bytes(a)), bytes(b))
const cookie = (value, age) => ({ 'Set-Cookie': `${COOKIE}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict` })

async function login(request, body, key, secret, db) {
  const tries = await tooMany(request, db, 'login', 5, 15)
  if (tries.blocked) return fail(429, 'Too many tries. Please wait 15 minutes.')
  if (!(await same(key, `${text(body.id, 200)}\n${typeof body.password === 'string' ? body.password : ''}`, secret))) return fail(401, 'Wrong ID or password.')
  await tries.clear()
  const expires = String(Date.now() + SESSION * 1000)
  return json({ ok: true }, 200, cookie(`${expires}.${await sign(key, expires)}`, SESSION))
}

async function loggedIn(request, key) {
  const [, expires, signature] = new RegExp(`(?:^|; )${COOKIE}=(\\d+)\\.([0-9a-f]+)`).exec(request.headers.get('Cookie')) ?? []
  return Boolean(expires) && Number(expires) > Date.now() && (await same(key, signature, await sign(key, expires)))
}

// Long text is cut, not refused: by now the other CRM may have accepted this booking already.
async function saveLead(request, body, db) {
  if (body.website) return json({ ok: true }) // honeypot, only bots fill it
  const name = text(body.name, 200)
  const whatsapp = text(body.whatsapp, 25)
  const slot = new Date(text(body.slot_start, 40))
  if (!name || !/^\+?\d{10,}$/.test(whatsapp) || Number.isNaN(slot.getTime())) return fail(400, 'Please check your name, WhatsApp number and time.')
  if ((await tooMany(request, db, 'lead', 30, 60)).blocked) return fail(429, 'Too many tries. Please try again later.')

  const slotStart = slot.toISOString()
  const synced = body.synced === true
  // The other CRM checks its own times. Only when it could not be reached do we have to.
  if (!synced && (await db.prepare("SELECT id FROM leads WHERE slot_start = ? AND status <> 'Cancelled' LIMIT 1").bind(slotStart).first())) {
    return fail(409, 'This time was just taken. Please pick another one.')
  }
  const lead = {
    created_at: new Date().toISOString(), slot_start: slotStart, name, whatsapp,
    email: text(body.email, 200), business_type: text(body.business_type, 100), revenue: text(body.revenue, 100),
    yearly_revenue: text(body.yearly_revenue, 100), challenge: text(body.challenge, 5000),
    utm: JSON.stringify(body.utm ?? {}).slice(0, 2000), landing_url: text(body.landing_url, 1000), referrer: text(body.referrer, 1000),
    synced: Number(synced),
  }
  const columns = Object.keys(lead)
  await db.prepare(`INSERT INTO leads (${columns}) VALUES (${columns.map(() => '?')})`).bind(...Object.values(lead)).run()
  return json({ ok: true }, 201)
}

async function updateLead(id, body, db) {
  const change = {}
  if (STATUSES.includes(body.status)) change.status = body.status
  if (typeof body.paid === 'boolean') change.paid = Number(body.paid)
  if (typeof body.notes === 'string') change.notes = text(body.notes, 5000)
  const columns = Object.keys(change)
  if (!columns.length) return fail(400, 'Nothing to change.')
  const { results } = await db.prepare(`UPDATE leads SET ${columns.map((c) => `${c} = ?`)} WHERE id = ? RETURNING *`).bind(...Object.values(change), id).run()
  return results.length ? json(results[0]) : fail(404, 'Booking not found.')
}

async function route(request, env) {
  const { pathname, origin } = new URL(request.url)
  const where = `${request.method} ${pathname}`
  if (request.method !== 'GET' && request.headers.get('Origin') !== origin) return fail(403, 'Not allowed.')
  if (Number(request.headers.get('Content-Length')) > 100_000) return fail(413, 'Too much text.')
  const body = request.method === 'GET' ? {} : ((await request.json().catch(() => null)) ?? {})

  if (where === 'POST /api/admin/logout') return json({ ok: true }, 200, cookie('', 0))

  const db = env.DB
  if (!ready) {
    await db.batch(TABLES.map((sql) => db.prepare(sql)))
    ready = true
  }
  if (where === 'POST /api/leads') return saveLead(request, body, db)
  if (!pathname.startsWith('/api/admin/')) return fail(404, 'Not found.')

  const id = env.ADMIN_ID?.trim()
  if (!id || !(env.ADMIN_PASSWORD?.length >= 12)) return fail(503, 'Login is not set up yet. Add ADMIN_ID and ADMIN_PASSWORD (12 or more characters) in Cloudflare.')
  const key = await loginKey(id, env.ADMIN_PASSWORD)
  if (where === 'POST /api/admin/login') return login(request, body, key, `${id}\n${env.ADMIN_PASSWORD}`, db)
  if (!(await loggedIn(request, key))) return fail(401, 'Please log in.')

  if (where === 'GET /api/admin/leads') {
    const { results } = await db.prepare('SELECT * FROM leads ORDER BY id DESC LIMIT ?').bind(LIMIT).all()
    return json({ leads: results, statuses: STATUSES, full: results.length === LIMIT })
  }
  const [, lead] = /^PATCH \/api\/admin\/leads\/(\d+)$/.exec(where) ?? []
  return lead ? updateLead(Number(lead), body, db) : fail(404, 'Not found.')
}

export const api = (request, env) => route(request, env).catch((e) => {
  console.error(e)
  return fail(500, 'Something went wrong. Please try again.')
})
