// Bookings database (Cloudflare D1, binding DB), the ₹99 payment (Razorpay), the calendar and the login behind /admin.
// ADMIN_ID, ADMIN_PASSWORD, RAZORPAY_WEBHOOK_SECRET, RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET are Secrets in the Cloudflare dashboard.
// Never write them in this repo, it is public.
const STATUSES = ['New', 'Contacted', 'Call done', 'Won', 'Not a fit', 'No show', 'Cancelled']
const SESSION = 12 * 60 * 60 // seconds
const COOKIE = '__Host-crm'
const OLD_SLOTS = 'https://learn.coachjyotirani.com/api/slots' // the other website books the same coach
const RAZORPAY = 'https://api.razorpay.com/v1'
const PRICE = 9900 // paise, so 99 rupees. The page says it too: CTA in src/content.js and src/Booking.jsx
// Jyoti's Payment Page, and the Razorpay account it belongs to (her dashboard shows this ID, without acc_). Change them together.
const PAGE = { id: 'pl_Tggs4dsPyXqhu6', url: 'https://rzp.io/rzp/gUkEeIRI', account: 'acc_TQqFMCZ085w5XJ' }
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/ // start of a call, India time
const LIMIT = 2000 // shortcut: /admin loads the newest 2000 bookings at once, add pages when there are more

const TABLES = [
  `CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, slot_start TEXT NOT NULL, name TEXT NOT NULL, whatsapp TEXT NOT NULL,
    email TEXT NOT NULL, business_type TEXT NOT NULL, revenue TEXT NOT NULL, yearly_revenue TEXT NOT NULL, challenge TEXT NOT NULL,
    utm TEXT NOT NULL, landing_url TEXT NOT NULL, referrer TEXT NOT NULL, synced INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'New', paid INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '')`,
  'CREATE TABLE IF NOT EXISTS attempts (who TEXT NOT NULL, at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL)',
  // token = the visitor's secret ticket, which links their browser to their booking
  `CREATE TABLE IF NOT EXISTS payments (token TEXT PRIMARY KEY, lead_id INTEGER NOT NULL,
    link_id TEXT NOT NULL DEFAULT '', url TEXT NOT NULL DEFAULT '', payment_id TEXT NOT NULL DEFAULT '')`,
  // What came in on the Payment Page. email and phone (last 10 digits) are what the payer typed there. Used up once a visitor's ticket has the same lead_id.
  'CREATE TABLE IF NOT EXISTS received (payment_id TEXT PRIMARY KEY, lead_id INTEGER NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL)',
]
let ready = false

const json = (data, status = 200, headers) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
const fail = (status, detail) => json({ detail }, status)
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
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

// weekly = start times for Sunday to Saturday, dates = days that differ from the week,
// notice = hours before the first bookable call, ahead = how many days the calendar shows.
// Until the admin saves, every time on the Availability page is open: 7 am to 9 pm, all week.
const FIRST = { weekly: Array(7).fill(Array.from({ length: 15 }, (_, i) => `${String(i + 7).padStart(2, '0')}:00`)), dates: {}, notice: 72, ahead: 14 }
const india = (ms) => new Date(ms + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10)

async function savedTimes(db) {
  const row = await db.prepare("SELECT value FROM settings WHERE name = 'availability'").first()
  return row && JSON.parse(row.value)
}

async function saveTimes(body, db) {
  const times = (v) => Array.isArray(v) && v.length <= 48 && v.every((t) => typeof t === 'string' && TIME.test(t)) && [...new Set(v)].sort()
  const weekly = Array.isArray(body.weekly) && body.weekly.length === 7 && body.weekly.map(times)
  const dates = Object.entries(body.dates ?? {}).filter(([date]) => date >= india(Date.now())).map(([date, v]) => [date, times(v)])
  const between = (n, min, max) => Number.isInteger(n) && n >= min && n <= max
  if (!weekly || !weekly.every(Boolean) || dates.length > 400 || !dates.every(([date, v]) => /^\d{4}-\d\d-\d\d$/.test(date) && v)
    || !between(body.notice, 0, 720) || !between(body.ahead, 1, 60)) return fail(400, 'Please check the times.')
  const value = { weekly, dates: Object.fromEntries(dates), notice: body.notice, ahead: body.ahead }
  await db.prepare("INSERT INTO settings (name, value) VALUES ('availability', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").bind(JSON.stringify(value)).run()
  return json({ ...value, saved: true })
}

// The times visitors can pick: the admin's times without the ones already booked here or on the other website.
async function calendar(db) {
  const now = Date.now()
  const [saved, booked, old] = await Promise.all([
    savedTimes(db),
    db.prepare("SELECT slot_start FROM leads WHERE slot_start > ? AND status <> 'Cancelled'").bind(new Date(now).toISOString()).all(),
    fetch(OLD_SLOTS, { signal: AbortSignal.timeout(4000) }).then((res) => (res.ok ? res.json() : null)).catch(() => null),
  ])
  const { weekly, dates, notice, ahead } = saved ?? FIRST
  const taken = new Set(booked.results.map((l) => l.slot_start))
  for (const s of old?.days?.flatMap((d) => d.slots) ?? []) if (!s.available) taken.add(new Date(s.start).toISOString())

  return Array.from({ length: ahead }, (_, i) => india(now + i * 24 * 60 * 60 * 1000)).map((date) => ({
    date,
    slots: (dates[date] ?? weekly[new Date(date).getUTCDay()]).map((t) => `${date}T${t}:00+05:30`)
      .filter((start) => new Date(start).getTime() > now + notice * 60 * 60 * 1000)
      .map((start) => ({ start, available: !taken.has(new Date(start).toISOString()) })),
  })).filter((d) => d.slots.length)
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

const findBooking = (db, token) => db.prepare('SELECT * FROM payments p JOIN leads l ON l.id = p.lead_id WHERE p.token = ?').bind(text(token, 64)).first()

// 'paid', or how the link stands at Razorpay. Only Razorpay's own answer counts: anyone can type the address visitors come back on.
async function payStatus(env, db, booking) {
  if (booking.paid) return 'paid'
  if (!booking.link_id.startsWith('plink_') || !usesKeys(env)) return 'none'
  const link = await razorpay(env, `/payment_links/${booking.link_id}`)
  if (link.status === 'paid') {
    const id = link.payments?.[0]?.payment_id
    // The number and email they typed at Razorpay, so the admin can reach somebody who paid and left before the details card.
    const payer = id ? await razorpay(env, `/payments/${id}`).catch(() => ({})) : {}
    const email = text(payer.email, 200)
    await db.batch([
      db.prepare("UPDATE leads SET paid = 1, email = iif(email = '', ?, email), whatsapp = iif(whatsapp = '', ?, whatsapp) WHERE id = ?")
        .bind(email.endsWith('@razorpay.com') ? '' : email, text(payer.contact, 20), booking.lead_id), // void@razorpay.com means no email
      db.prepare('UPDATE payments SET payment_id = ? WHERE token = ?').bind(id ?? link.id, booking.token),
    ])
  }
  return link.status
}

// Any booking button: gives the visitor a ticket and their own Razorpay page. Who they are is asked after paying.
async function start(request, body, env, db) {
  if ((await tooMany(request, db, 'start', 100, 60)).blocked) return fail(429, 'Too many tries. Please try again later.') // many phones can share one IP

  const page = payments(env) === 'page'
  let booking = await findBooking(db, body.token)
  if (booking?.slot_start) booking = null // that one is finished, this is a new one
  const known = Boolean(booking)
  const token = booking?.token ?? crypto.randomUUID()
  let status = 'none'
  if (booking) {
    status = await payStatus(env, db, booking).catch((e) => {
      if (e.status >= 400 && e.status < 500) return 'gone' // for example a test link after switching to live keys
      throw e
    })
    if (status === 'paid' || (page && booking.name)) return json({ token, url: null }) // never charge twice
  } else {
    if (!body.paid && !(await calendar(db)).some((d) => d.slots.some((s) => s.available))) return fail(409, 'No times are open right now. Please check back soon.')
    const utm = JSON.stringify(body.utm ?? {})
    const lead = {
      created_at: new Date().toISOString(), slot_start: '', name: '', whatsapp: '', email: '', business_type: '', revenue: '', yearly_revenue: '', challenge: '',
      utm: utm.length > 2000 ? '{}' : utm, landing_url: text(body.landing_url, 1000), referrer: text(body.referrer, 1000), synced: 0,
    }
    const columns = Object.keys(lead)
    const { id } = await db.prepare(`INSERT INTO leads (${columns}) VALUES (${columns.map(() => '?')}) RETURNING id`).bind(...Object.values(lead)).first()
    await db.prepare('INSERT INTO payments (token, lead_id) VALUES (?, ?)').bind(token, id).run()
    booking = { lead_id: id }
  }
  if (payments(env) === 'off') return json({ token, url: null })
  if (page) { // known = was here before and may have paid already, so the form asks first
    await db.prepare('UPDATE payments SET link_id = ? WHERE token = ?').bind(PAGE.id, token).run()
    return json({ token, url: PAGE.url, page, known })
  }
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

  const email = text(payment.email, 200)
  const phone = lastDigits(payment.contact)
  const now = Date.now()
  // One step. The payment goes to a visitor who said they paid before this message came, or else to a new row,
  // so /admin shows people who paid and left, too.
  await db.batch([
    db.prepare(`INSERT INTO received (payment_id, lead_id, email, phone) VALUES (?, coalesce(
      (SELECT l.id FROM leads l JOIN payments p ON p.lead_id = l.id WHERE p.link_id = ? AND l.paid = 0 AND l.name <> '' AND l.created_at > ?
        AND (lower(l.email) = ? OR substr(l.whatsapp, -10) = ?) ORDER BY l.id DESC LIMIT 1),
      (SELECT coalesce(max(id), 0) + 1 FROM leads)), ?, ?) ON CONFLICT DO NOTHING`)
      .bind(id, PAGE.id, new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString(), email.toLowerCase(), phone, email.toLowerCase(), phone),
    db.prepare(`INSERT INTO leads (id, created_at, slot_start, name, whatsapp, email, business_type, revenue, yearly_revenue, challenge, utm, landing_url, referrer, synced)
      SELECT lead_id, ?, '', ?, ?, ?, '', '', '', '', '{}', '', '', 0 FROM received WHERE payment_id = ? AND NOT EXISTS (SELECT 1 FROM leads WHERE id = lead_id)`)
      .bind(new Date(now).toISOString(), text(payment.notes?.name, 200), text(payment.contact, 20), email, id),
    db.prepare('UPDATE leads SET paid = 1 WHERE id = (SELECT lead_id FROM received WHERE payment_id = ?)').bind(id),
  ])
  return json({ ok: true })
}

// Gives this visitor a payment that nobody has used yet, when the email or number is the one typed at Razorpay. Returns the paid lead's id.
async function claim(db, booking, email, whatsapp) {
  const paid = await db.prepare(`SELECT r.lead_id AS id FROM received r JOIN leads l ON l.id = r.lead_id
    WHERE (r.email = ? OR r.phone = ?) AND l.paid = 1 AND l.slot_start = '' AND NOT EXISTS (SELECT 1 FROM payments WHERE lead_id = r.lead_id)
    ORDER BY r.lead_id DESC LIMIT 1`).bind(email.toLowerCase(), lastDigits(whatsapp)).first()
  if (!paid) return null
  // Checked again while writing, so two people cannot use the same payment.
  const { results } = await db.prepare('UPDATE payments SET lead_id = ? WHERE token = ? AND NOT EXISTS (SELECT 1 FROM payments WHERE lead_id = ?) RETURNING lead_id')
    .bind(paid.id, booking.token, paid.id).run()
  if (!results.length) return null
  await db.prepare('UPDATE leads SET utm = ?, landing_url = ?, referrer = ? WHERE id = ?').bind(booking.utm, booking.landing_url, booking.referrer, paid.id).run()
  return paid.id
}

const GONE = 'This booking is already finished, or the link is not valid.'
// On the Payment Page a name is enough: details() only saves one after finding the payment, or when the visitor says they paid. Then /admin shows "Payment to check".
const paidFor = async (env, db, booking) => payments(env) === 'off' || (payments(env) === 'page' && booking.name !== '') || (await payStatus(env, db, booking)) === 'paid'

// Where a visitor stands, for example when they come back from Razorpay.
async function progress(body, env, db) {
  const booking = await findBooking(db, body.token)
  if (!booking || booking.slot_start) return fail(404, GONE)
  const paid = await paidFor(env, db, booking)
  const { name, email, whatsapp, utm, landing_url, referrer } = await findBooking(db, body.token) // paying may have added the email and number
  return json({ paid, page: payments(env) === 'page', lead: { name, email, whatsapp, utm: JSON.parse(utm), landing_url, referrer } })
}

// The first card after paying. Saved before the questions, so people who stop there can still be called.
async function details(request, body, env, db) {
  const name = text(body.name, 200)
  const email = text(body.email, 200)
  const whatsapp = text(body.whatsapp, 20)
  if (!name || !/^\+?\d{10,}$/.test(whatsapp) || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(400, 'Please check your name, email and WhatsApp number.')
  const booking = await findBooking(db, body.token)
  if (!booking || booking.slot_start) return fail(404, GONE)
  let lead = booking.lead_id
  if (payments(env) === 'page' && !booking.paid) {
    if ((await tooMany(request, db, 'claim', 60, 60)).blocked) return fail(429, 'Too many tries. Please try again later.')
    const paid = await claim(db, booking, email, whatsapp)
    if (!paid && body.unsure !== true) return fail(402, 'We could not find a ₹99/- payment with this email or number. Please check them, or wait a few seconds and try again.')
    lead = paid ?? lead
  } else if (!(await paidFor(env, db, booking))) return fail(402, 'We have not received your payment yet.')
  await db.prepare('UPDATE leads SET name = ?, email = ?, whatsapp = ? WHERE id = ?').bind(name, email, whatsapp, lead).run()
  return json({ ok: true })
}

// The questions, after paying. Long text is cut, not refused: by now the other CRM may have accepted this booking already.
async function book(body, env, db) {
  const booking = await findBooking(db, body.token)
  if (!booking) return fail(404, GONE)
  if (booking.slot_start) return fail(400, 'Your call is already booked.')
  if (!(await paidFor(env, db, booking))) return fail(402, 'We have not received your payment yet.')
  if (!booking.name) return fail(400, 'Please fill in your name, email and number first.')

  if (body.unfit === true) { // below the lowest income, but they have paid, so the admin must see them
    await db.prepare("UPDATE leads SET business_type = ?, revenue = ?, status = 'Not a fit' WHERE id = ? AND slot_start = ''")
      .bind(text(body.business_type, 100), text(body.revenue, 100), booking.lead_id).run()
    return json({ ok: true })
  }
  const slot = new Date(text(body.slot_start, 40))
  if (Number.isNaN(slot.getTime())) return fail(400, 'Please pick a time.')
  const slotStart = slot.toISOString()
  const synced = body.synced === true
  const gone = () => fail(409, 'This time was just taken. Please pick another one.')
  // The old CRM checked the time already when it took the booking. Otherwise we have to.
  if (!synced && !(await calendar(db)).some((d) => d.slots.some((s) => s.available && new Date(s.start).toISOString() === slotStart))) return gone()

  // One step, so two people pressing the button together cannot both get the time.
  const { results } = await db.prepare(`UPDATE leads SET slot_start = ?, business_type = ?, revenue = ?, yearly_revenue = ?, challenge = ?, synced = ?, status = 'New'
    WHERE id = ? AND slot_start = '' AND (? OR NOT EXISTS (SELECT 1 FROM leads WHERE slot_start = ? AND status <> 'Cancelled')) RETURNING id`)
    .bind(slotStart, text(body.business_type, 100), text(body.revenue, 100), text(body.yearly_revenue, 100), text(body.challenge, 5000), Number(synced),
      booking.lead_id, Number(synced), slotStart).run()
  return results.length ? json({ ok: true }, 201) : gone()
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
  if (where === 'GET /api/slots') return json({ days: await calendar(db), payments: payments(env) }) // off, page, test or live
  if (where === 'POST /api/start') return start(request, body, env, db)
  if (where === 'POST /api/progress') return progress(body, env, db)
  if (where === 'POST /api/details') return details(request, body, env, db)
  if (where === 'POST /api/book') return book(body, env, db)
  if (!pathname.startsWith('/api/admin/')) return fail(404, 'Not found.')

  const id = env.ADMIN_ID?.trim()
  if (!id || !(env.ADMIN_PASSWORD?.length >= 12)) return fail(503, 'Login is not set up yet. Add ADMIN_ID and ADMIN_PASSWORD (12 or more characters) in Cloudflare.')
  const key = await loginKey(id, env.ADMIN_PASSWORD)
  if (where === 'POST /api/admin/login') return login(request, body, key, `${id}\n${env.ADMIN_PASSWORD}`, db)
  if (!(await loggedIn(request, key))) return fail(401, 'Please log in.')

  if (where === 'GET /api/admin/leads') {
    await findPaid(env, db).catch(console.error) // Razorpay being down must not hide the bookings
    // Pressing a button and not paying leaves an empty row. Those are not shown.
    const { results } = await db.prepare(`SELECT l.*, coalesce(nullif(p.payment_id, ''), r.payment_id) AS payment_id, p.link_id = ? AS page
      FROM leads l LEFT JOIN payments p ON p.lead_id = l.id LEFT JOIN received r ON r.lead_id = l.id
      WHERE l.name <> '' OR l.paid = 1 ORDER BY l.id DESC LIMIT ?`).bind(PAGE.id, LIMIT).all()
    return json({ leads: results, statuses: STATUSES, full: results.length === LIMIT, payments: payments(env) })
  }
  if (where === 'GET /api/admin/availability') {
    const saved = await savedTimes(db)
    return json({ ...(saved ?? FIRST), saved: Boolean(saved) })
  }
  if (where === 'PUT /api/admin/availability') return saveTimes(body, db)
  const [, lead] = /^PATCH \/api\/admin\/leads\/(\d+)$/.exec(where) ?? []
  return lead ? updateLead(Number(lead), body, db) : fail(404, 'Not found.')
}

export const api = (request, env) => route(request, env).catch((e) => {
  console.error(e)
  return fail(500, 'Something went wrong. Please try again.')
})
