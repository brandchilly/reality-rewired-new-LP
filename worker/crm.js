// Bookings database (Cloudflare D1, binding DB), the ₹99 payment (Razorpay), the form after it and the login behind /admin.
// ADMIN_ID, ADMIN_PASSWORD, RAZORPAY_WEBHOOK_SECRET, RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are Secrets in the Cloudflare dashboard.
// Never write them in this repo, it is public.
import { PHONE, QUESTIONS } from '../src/questions.js'

const STATUSES = ['New', 'Contacted', 'Call done', 'Won', 'Not a fit', 'No show', 'Cancelled']
const SESSION = 12 * 60 * 60 // seconds
const COOKIE = '__Host-crm'
const RAZORPAY = 'https://api.razorpay.com/v1'
const PRICE = 9900 // paise, so 99 rupees. The page says it too: CTA in src/content.js and src/Booking.jsx
// Jyoti's Payment Page, and the Razorpay account it belongs to (her dashboard shows this ID, without acc_). Change them together.
const PAGE = { id: 'pl_Tggs4dsPyXqhu6', url: 'https://rzp.io/rzp/gUkEeIRI', account: 'acc_TQqFMCZ085w5XJ' }
const LIMIT = 2000 // shortcut: /admin loads the newest 2000 bookings at once, add pages when there are more

const TABLES = [
  `CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, slot_start TEXT NOT NULL, name TEXT NOT NULL, whatsapp TEXT NOT NULL,
    email TEXT NOT NULL, business_type TEXT NOT NULL, revenue TEXT NOT NULL, yearly_revenue TEXT NOT NULL, challenge TEXT NOT NULL,
    utm TEXT NOT NULL, landing_url TEXT NOT NULL, referrer TEXT NOT NULL, synced INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'New', paid INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '')`,
  'CREATE TABLE IF NOT EXISTS attempts (who TEXT NOT NULL, at INTEGER NOT NULL)',
  // token = the visitor's secret ticket, which links their browser to their booking
  `CREATE TABLE IF NOT EXISTS payments (token TEXT PRIMARY KEY, lead_id INTEGER NOT NULL,
    link_id TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', payment_id TEXT NOT NULL DEFAULT '')`,
  // What came in on the Payment Page. email and phone (last 10 digits) are what the payer typed there. Used up once a visitor's ticket has the same lead_id.
  'CREATE TABLE IF NOT EXISTS received (payment_id TEXT PRIMARY KEY, lead_id INTEGER NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL)',
  // The form after paying. answers = JSON with the keys from src/questions.js.
  // Bookings from before this form have a call time (slot_start) and business_type, revenue, yearly_revenue and challenge in leads instead.
  'CREATE TABLE IF NOT EXISTS applications (lead_id INTEGER PRIMARY KEY, sent_at TEXT NOT NULL, answers TEXT NOT NULL)',
]
let ready = false

const json = (data, status = 200, headers) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
const fail = (status, detail) => json({ detail }, status)
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const payerEmail = (v) => (text(v, 200).endsWith('@razorpay.com') ? '' : text(v, 200)) // void@razorpay.com means no email
const bytes = (s) => new TextEncoder().encode(s)
const lastDigits = (v) => text(v, 40).replace(/\D/g, '').slice(-10) // the same number with or without +91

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

const hmacKey = (secret) => crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
// The key comes from the ID and password, so changing either one logs everybody out.
const loginKey = (id, password) => hmacKey(`${id}\n${password}`)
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

// To pause the payment step, add "vars": { "PAYMENTS": "off" } to wrangler.jsonc.
// page = one fixed Payment Page for everybody, Razorpay tells us who paid. test and live = a link for each visitor, made with the API keys.
const webhookSecret = (env) => (env.RAZORPAY_WEBHOOK_SECRET?.trim().length >= 16 ? env.RAZORPAY_WEBHOOK_SECRET.trim() : '')
const payments = (env) => {
  if (env.PAYMENTS === 'off') return 'off'
  if (webhookSecret(env)) return 'page'
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) return 'off'
  return env.RAZORPAY_KEY_ID.trim().startsWith('rzp_test_') ? 'test' : 'live'
}
const usesKeys = (env) => ['test', 'live'].includes(payments(env))

async function razorpay(env, path, body) {
  const res = await fetch(RAZORPAY + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Basic ${btoa(`${env.RAZORPAY_KEY_ID.trim()}:${env.RAZORPAY_KEY_SECRET.trim()}`)}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  })
  const data = await res.json()
  if (!res.ok) throw Object.assign(new Error(`Razorpay ${res.status}: ${data.error?.description}`), { status: res.status })
  return data
}

// done = the form was sent
const findBooking = (db, token) => db.prepare(`SELECT p.*, l.*, l.slot_start <> '' OR EXISTS (SELECT 1 FROM applications WHERE lead_id = l.id) AS done
  FROM payments p JOIN leads l ON l.id = p.lead_id WHERE p.token = ?`).bind(text(token, 64)).first()

// A ticket links a browser to its booking. The row stays empty, and is not shown in /admin, until the form is sent.
async function newTicket(db, body) {
  const token = crypto.randomUUID()
  const utm = JSON.stringify(body.utm ?? {})
  const lead = {
    created_at: new Date().toISOString(), slot_start: '', name: '', whatsapp: '', email: '', business_type: '', revenue: '', yearly_revenue: '', challenge: '',
    utm: utm.length > 2000 ? '{}' : utm, landing_url: text(body.landing_url, 1000), referrer: text(body.referrer, 1000), synced: 0,
  }
  const columns = Object.keys(lead)
  const { id } = await db.prepare(`INSERT INTO leads (${columns}) VALUES (${columns.map(() => '?')}) RETURNING id`).bind(...Object.values(lead)).first()
  await db.prepare('INSERT INTO payments (token, lead_id) VALUES (?, ?)').bind(token, id).run()
  return findBooking(db, token)
}

// 'paid', or how the link stands at Razorpay. Only Razorpay's own answer counts: anyone can type the address visitors come back on.
async function payStatus(env, db, booking) {
  if (booking.paid) return 'paid'
  if (!booking.link_id.startsWith('plink_') || !usesKeys(env)) return 'none'
  const link = await razorpay(env, `/payment_links/${booking.link_id}`)
  if (link.status === 'paid') {
    const id = link.payments?.[0]?.payment_id
    // The number and email they typed at Razorpay, so the admin can reach somebody who paid and left before the form.
    const payer = id ? await razorpay(env, `/payments/${id}`).catch(() => ({})) : {}
    await db.batch([
      db.prepare("UPDATE leads SET paid = 1, email = iif(email = '', ?, email), whatsapp = iif(whatsapp = '', ?, whatsapp) WHERE id = ?")
        .bind(payerEmail(payer.email), text(payer.contact, 20), booking.lead_id),
      db.prepare('UPDATE payments SET payment_id = ? WHERE token = ?').bind(id ?? link.id, booking.token),
    ])
  }
  return link.status
}

// Any booking button: gives the visitor a ticket and the address of the payment page. Who they are is asked after paying.
async function start(request, body, env, db) {
  if ((await tooMany(request, db, 'start', 100, 60)).blocked) return fail(429, 'Too many tries. Please try again later.') // many phones can share one IP

  const before = await findBooking(db, body.token)
  const booking = before && !before.done ? before : await newTicket(db, body)
  const { token } = booking
  const status = await payStatus(env, db, booking).catch((e) => {
    if (e.status >= 400 && e.status < 500) return 'gone' // for example a test link after switching to live keys
    throw e
  })
  if (status === 'paid' || payments(env) === 'off') return json({ token, url: null }) // nothing to pay, never charge twice
  if (payments(env) === 'page') return json({ token, url: PAGE.url })
  if (status === 'created') return json({ token, url: booking.url })

  try {
    const link = await razorpay(env, '/payment_links', {
      amount: PRICE, currency: 'INR', description: '45-min Clarity Call with Jyoti Rani',
      notify: { sms: false, email: false }, notes: { booking: String(booking.lead_id) },
      callback_url: `${new URL(request.url).origin}/?booking=${token}`, callback_method: 'get',
    })
    await db.prepare('UPDATE payments SET link_id = ?, url = ? WHERE token = ?').bind(link.id, link.short_url, token).run()
    return json({ token, url: link.short_url })
  } catch (e) {
    console.error(e)
    return json({ token, detail: 'The payment page did not open. Please try again in a moment.' }, 502)
  }
}

// Razorpay's own message after every payment in the account. The signature proves who sent it, the account ID that the money is Jyoti's.
async function receive(request, env, db) {
  const secret = webhookSecret(env)
  if (!secret) return fail(503, 'Payments are not set up yet.')
  const raw = await request.text()
  const key = await hmacKey(secret)
  if (!(await same(key, request.headers.get('X-Razorpay-Signature') ?? '', await sign(key, raw)))) return fail(401, 'Wrong signature.')
  const { event, account_id, payload } = JSON.parse(raw)
  if (account_id !== PAGE.account) {
    console.error(`Razorpay message from another account: ${account_id}`)
    return fail(400, 'Wrong Razorpay account.')
  }
  const payment = payload?.payment?.entity
  const id = text(payment?.id, 40)
  if (event !== 'payment.captured' || !id || payment.amount !== PRICE || payment.currency !== 'INR') { // the account may sell other things too
    console.log(`Not a clarity call: ${event} ${id} ${payment?.amount} ${payment?.currency}`)
    return json({ ok: true })
  }
  if (await db.prepare('SELECT 1 FROM received WHERE payment_id = ?').bind(id).first()) return json({ ok: true }) // Razorpay may send a message twice

  const email = payerEmail(payment.email)
  const phone = lastDigits(payment.contact)
  const now = Date.now()
  // One step. The payment goes to a visitor who said they paid before this message came, or else to a new row,
  // so /admin shows people who paid and left, too.
  await db.batch([
    db.prepare(`INSERT INTO received (payment_id, lead_id, email, phone) VALUES (?, coalesce(
      (SELECT l.id FROM leads l JOIN payments p ON p.lead_id = l.id WHERE p.link_id = ? AND l.created_at > ?
        AND substr(l.whatsapp, -10) = ? AND NOT EXISTS (SELECT 1 FROM received WHERE lead_id = l.id) ORDER BY l.id DESC LIMIT 1),
      (SELECT coalesce(max(id), 0) + 1 FROM leads)), ?, ?) ON CONFLICT DO NOTHING`)
      .bind(id, PAGE.id, new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(), phone, email.toLowerCase(), phone),
    db.prepare(`INSERT INTO leads (id, created_at, slot_start, name, whatsapp, email, business_type, revenue, yearly_revenue, challenge, utm, landing_url, referrer, synced)
      SELECT lead_id, ?, '', ?, ?, ?, '', '', '', '', '{}', '', '', 0 FROM received WHERE payment_id = ? AND NOT EXISTS (SELECT 1 FROM leads WHERE id = lead_id)`)
      .bind(new Date(now).toISOString(), text(payment.notes?.name, 200), text(payment.contact, 20), email, id),
    db.prepare("UPDATE leads SET paid = 1, email = iif(email = '', ?, email) WHERE id = (SELECT lead_id FROM received WHERE payment_id = ?)").bind(email, id), // the form asks for no email
  ])
  return json({ ok: true })
}

// Gives this visitor a payment that nobody has used yet. who = the number or email they typed at Razorpay. Returns the paid lead's id.
async function claim(db, booking, who) {
  const paid = await db.prepare(`SELECT r.lead_id AS id FROM received r JOIN leads l ON l.id = r.lead_id
    WHERE (r.email = ? OR r.phone = ?) AND l.paid = 1 AND NOT EXISTS (SELECT 1 FROM payments WHERE lead_id = r.lead_id)
    ORDER BY r.lead_id DESC LIMIT 1`).bind(who.toLowerCase(), lastDigits(who) || '-').first() // '-' fits nothing, an empty number could fit a payment without one
  if (!paid) return null
  // Checked again while writing, so two people cannot use the same payment.
  const { results } = await db.prepare('UPDATE payments SET lead_id = ? WHERE token = ? AND NOT EXISTS (SELECT 1 FROM payments WHERE lead_id = ?) RETURNING lead_id')
    .bind(paid.id, booking.token, paid.id).run()
  if (!results.length) return null
  await db.prepare('UPDATE leads SET utm = ?, landing_url = ?, referrer = ? WHERE id = ?').bind(booking.utm, booking.landing_url, booking.referrer, paid.id).run()
  return paid.id
}

// The form after paying. The payment is found by the number in the form, or by what they say they typed on the payment page (paid_with).
// unsure = nothing was found, but they say they paid. /admin then shows "Payment to check".
async function apply(request, body, env, db) {
  if ((await tooMany(request, db, 'apply', 60, 60)).blocked) return fail(429, 'Too many tries. Please try again later.')
  const { name, phone, ...answers } = Object.fromEntries(QUESTIONS.map(([key]) => [key, text(body[key], 2000)]))
  if (!name || !PHONE.test(phone) || !Object.values(answers).every(Boolean)) return fail(400, 'Please answer every question.')

  const booking = (await findBooking(db, body.token)) ?? (await newTicket(db, {})) // for example paid in one browser and sent back to another
  if (booking.done) return json({ ok: true }) // sent twice, for example because the first answer got lost on the way
  let lead = booking.lead_id
  if (payments(env) === 'page' && !booking.paid) {
    const paidWith = text(body.paid_with, 200)
    const paid = await claim(db, booking, paidWith || phone)
    if (!paid && body.unsure !== true) return json({ token: booking.token, lost: true, detail: 'We could not find your ₹99/- payment with these details.' }, 402)
    if (paid) lead = paid
    else {
      if (paidWith) answers.paid_with = paidWith
      await db.prepare('UPDATE payments SET link_id = ? WHERE token = ?').bind(PAGE.id, booking.token).run() // so a late message from Razorpay finds them
    }
  } else if (payments(env) !== 'off' && (await payStatus(env, db, booking)) !== 'paid') return json({ token: booking.token, detail: 'We have not received your payment yet.' }, 402)

  await db.batch([
    db.prepare('UPDATE leads SET name = ?, whatsapp = ? WHERE id = ?').bind(name.slice(0, 200), phone, lead),
    db.prepare('INSERT INTO applications (lead_id, sent_at, answers) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').bind(lead, new Date().toISOString(), JSON.stringify(answers)),
  ])
  return json({ ok: true }, 201)
}

// Some people pay and close the page before Razorpay sends them back, so the admin list asks Razorpay again.
// shortcut: looks at the 100 newest payments of the last 7 days and adds 15 at a time, use a Razorpay webhook when there are more
async function findPaid(env, db) {
  if (!usesKeys(env)) return
  const { items } = await razorpay(env, `/payments?count=100&from=${Math.floor(Date.now() / 1000) - 7 * 24 * 60 * 60}`)
  // Razorpay describes such a payment as "#" and the link's id without "plink_". payStatus then asks for the link itself.
  const links = JSON.stringify(items.map((p) => `plink_${p.description?.slice(1)}`))
  const { results } = await db.prepare(`SELECT * FROM payments p JOIN leads l ON l.id = p.lead_id
    WHERE l.paid = 0 AND p.payment_id = '' AND p.link_id IN (SELECT value FROM json_each(?)) ORDER BY l.id DESC LIMIT 15`).bind(links).all()
  await Promise.all(results.map((booking) => payStatus(env, db, booking).catch(console.error)))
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
  const webhook = where === 'POST /api/payment-received' // no "razorpay" in the address, they may refuse that. Comes from Razorpay's server, not from a browser on our page: receive() checks the signature
  if (request.method !== 'GET' && !webhook && request.headers.get('Origin') !== origin) return fail(403, 'Not allowed.')
  if (Number(request.headers.get('Content-Length')) > 100_000) return fail(413, 'Too much text.')
  const body = request.method === 'GET' || webhook ? {} : ((await request.json().catch(() => null)) ?? {})

  if (where === 'POST /api/admin/logout') return json({ ok: true }, 200, cookie('', 0))

  const db = env.DB
  if (!ready) {
    await db.batch(TABLES.map((sql) => db.prepare(sql)))
    ready = true
  }
  if (webhook) return receive(request, env, db)
  if (where === 'POST /api/start') return start(request, body, env, db)
  if (where === 'POST /api/apply') return apply(request, body, env, db)
  if (!pathname.startsWith('/api/admin/')) return fail(404, 'Not found.')

  const id = env.ADMIN_ID?.trim()
  if (!id || !(env.ADMIN_PASSWORD?.length >= 12)) return fail(503, 'Login is not set up yet. Add ADMIN_ID and ADMIN_PASSWORD (12 or more characters) in Cloudflare.')
  const key = await loginKey(id, env.ADMIN_PASSWORD)
  if (where === 'POST /api/admin/login') return login(request, body, key, `${id}\n${env.ADMIN_PASSWORD}`, db)
  if (!(await loggedIn(request, key))) return fail(401, 'Please log in.')

  if (where === 'GET /api/admin/leads') {
    await findPaid(env, db).catch(console.error) // Razorpay being down must not hide the bookings
    // Pressing a button and not paying leaves an empty row. Those are not shown.
    const { results } = await db.prepare(`SELECT l.*, coalesce(nullif(p.payment_id, ''), r.payment_id) AS payment_id, p.link_id = ? AS page, a.sent_at, a.answers
      FROM leads l LEFT JOIN payments p ON p.lead_id = l.id LEFT JOIN received r ON r.lead_id = l.id LEFT JOIN applications a ON a.lead_id = l.id
      WHERE l.name <> '' OR l.paid = 1 ORDER BY l.id DESC LIMIT ?`).bind(PAGE.id, LIMIT).all()
    return json({ leads: results, statuses: STATUSES, full: results.length === LIMIT, payments: payments(env) })
  }
  const [, lead] = /^PATCH \/api\/admin\/leads\/(\d+)$/.exec(where) ?? []
  return lead ? updateLead(Number(lead), body, db) : fail(404, 'Not found.')
}

export const api = (request, env) => route(request, env).catch((e) => {
  console.error(e)
  return fail(500, 'Something went wrong. Please try again.')
})
