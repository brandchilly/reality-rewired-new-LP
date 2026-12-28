// Run: node --test worker/crm.test.js
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import worker from './index.js'

// Stand-in for Cloudflare D1, which is SQLite too.
export function fakeD1() {
  const sqlite = new DatabaseSync(':memory:')
  const prepare = (sql, args = []) => {
    const all = async () => ({ results: sqlite.prepare(sql).all(...args) })
    return { bind: (...a) => prepare(sql, a), all, run: all, first: async () => (await all()).results[0] ?? null }
  }
  return { prepare, batch: async (list) => { const out = []; for (const s of list) out.push(await s.run()); return out } }
}

// The old CRM's calendar and Razorpay. Tests never touch the real ones.
let old = null
const razorpay = { links: {}, down: false }
globalThis.fetch = async (url, { method, headers, body } = {}) => {
  if (url === 'https://learn.coachjyotirani.com/api/slots') return old ? Response.json({ days: old }) : new Response('', { status: 503 })
  const path = url.replace('https://api.razorpay.com/v1', '')
  assert.match(path, /^\/payment(_links|s)\b/)
  assert.equal(headers.Authorization, `Basic ${btoa('rzp_test_1:key-secret')}`)
  if (razorpay.down) return Response.json({ error: { description: 'down' } }, { status: 500 })
  const paid = Object.values(razorpay.links).filter((l) => l.payments).map((l) => ({ id: l.payments[0].payment_id, description: l.id.replace('plink_', '#'), ...l.payer }))
  if (path.startsWith('/payments?count=100&from=')) return Response.json({ items: [{ id: 'pay_other', description: null }, ...paid] })
  if (path.startsWith('/payments/')) return Response.json(paid.find((p) => path.endsWith(`/${p.id}`)))
  if (method === 'GET') {
    const link = razorpay.links[url.split('/').pop()]
    return link ? Response.json(link) : Response.json({ error: { description: 'no such link' } }, { status: 400 })
  }
  const id = `plink_${Object.keys(razorpay.links).length + 1}`
  razorpay.links[id] = { ...JSON.parse(body), id, short_url: `https://rzp.io/i/${id}`, status: 'created', payments: null }
  return Response.json(razorpay.links[id])
}
const pay = (url, payer = { email: 'pay@x.test', contact: '+919000000001' }) => {
  const link = razorpay.links[url.split('/').pop()]
  Object.assign(link, { status: 'paid', payments: [{ payment_id: link.id.replace('plink', 'pay') }], payer })
}
const env = { DB: fakeD1(), ADMIN_ID: 'jyoti', ADMIN_PASSWORD: 'test-password-1' }
const call = (method, path, body, { cookie, ip = '1.1.1.1', origin = 'https://x.test', use = env } = {}) =>
  worker.fetch(new Request(`https://x.test/api${path}`, {
    method, body: body && JSON.stringify(body), headers: { Origin: origin, 'CF-Connecting-IP': ip, ...(cookie && { Cookie: cookie }) },
  }), use)
const login = async () => (await call('POST', '/admin/login', { id: 'jyoti', password: 'test-password-1' })).headers.get('Set-Cookie')
const DAY = 24 * 60 * 60 * 1000
const date = (n) => new Date(Date.now() + 5.5 * 60 * 60 * 1000 + n * DAY).toISOString().slice(0, 10)
const at = (n, time) => `${date(n)}T${time}:00+05:30`
const person = { name: 'Asha', whatsapp: '+919876543210', email: 'a@x.test', utm: { utm_source: 'ig' } }
const answers = { business_type: 'Founder', revenue: '₹5L–10L', yearly_revenue: '₹60L–1.2Cr', challenge: 'Stuck' }
const start = async (change, opts) => { const res = await call('POST', '/start', { utm: person.utm, ...change }, opts); return { status: res.status, ...(await res.json()) } }
const details = async (token, change, opts) => (await call('POST', '/details', { token, ...person, ...change }, opts)).status
const progress = async (token, opts) => { const res = await call('POST', '/progress', { token }, opts); return { status: res.status, ...(await res.json()) } }
const book = async (token, slot_start, change, opts) => (await call('POST', '/book', { token, slot_start, ...answers, ...change }, opts)).status
const list = async (use = env) => (await (await call('GET', '/admin/leads', null, { use, cookie: (await login()).split(';')[0] })).json()).leads

test('login is needed for every booking', async () => {
  const good = (await login()).split(';')[0]
  const expires = /=(\d+)/.exec(good)[1]
  const old = good.replace(expires, String(Date.now() - 1))
  const later = good.replace(expires, String(Number(expires) + 9e9))
  for (const cookie of [undefined, '__Host-crm=1.ab', old, later, `${good.slice(0, -1)}${good.endsWith('0') ? 1 : 0}`]) {
    assert.equal((await call('GET', '/admin/leads', null, { cookie })).status, 401)
    assert.equal((await call('PATCH', '/admin/leads/1', { paid: true }, { cookie })).status, 401)
  }
  assert.equal((await call('GET', '/admin/leads', null, { cookie: good })).status, 200)
  assert.equal((await call('GET', '/admin/leads', null, { cookie: good, use: { ...env, ADMIN_PASSWORD: 'another-password' } })).status, 401)
  assert.match(await login(), /HttpOnly; Secure; SameSite=Strict/)
})

test('no secrets or a short password means no login at all', async () => {
  for (const use of [{ DB: env.DB }, { ...env, ADMIN_PASSWORD: 'short' }]) {
    assert.equal((await call('POST', '/admin/login', { id: use.ADMIN_ID, password: use.ADMIN_PASSWORD }, { use })).status, 503)
    assert.equal((await call('GET', '/admin/leads', null, { use })).status, 503)
  }
})

test('five wrong passwords block that visitor only', async () => {
  const wrong = () => call('POST', '/admin/login', { id: 'jyoti', password: 'nope' }, { ip: '2.2.2.2' })
  for (let i = 0; i < 5; i++) assert.equal((await wrong()).status, 401)
  assert.equal((await wrong()).status, 429)
  assert.equal((await call('POST', '/admin/login', { id: 'jyoti', password: 'test-password-1' }, { ip: '2.2.2.2' })).status, 429)
  assert.ok(await login())
})

test('without Razorpay keys the details open right away', async () => {
  const cookie = (await login()).split(';')[0]
  assert.equal((await start({}, { origin: 'https://evil.test' })).status, 403)
  const { token, url } = await start()
  assert.equal(url, null)
  assert.equal((await progress(token)).paid, true)
  assert.equal((await list()).length, 0) // nobody has said who they are yet
  assert.equal(await book(token, at(5, '11:00')), 400) // details first

  for (const bad of [{ name: ' ' }, { whatsapp: '12' }, { email: 'a@b' }, { name: { a: 1 } }]) assert.equal(await details(token, bad), 400)
  assert.equal(await details('guess'), 404)
  assert.equal(await details(token, { name: "Robert'); DROP TABLE leads;--" }), 200)
  assert.deepEqual((await progress(token)).lead, { ...person, name: "Robert'); DROP TABLE leads;--", landing_url: '', referrer: '' })
  assert.equal((await progress('guess')).status, 404)
  assert.equal(await book('guess', at(5, '11:00')), 404)
  assert.equal(await book(token, 'soon'), 400)
  assert.equal(await book(token, at(5, '11:00')), 201)
  assert.equal(await book(token, at(5, '12:00')), 400) // one booking for each payment
  assert.equal(await details(token, { name: 'Someone else' }), 404)
  assert.equal((await progress(token)).status, 404)
  assert.notEqual((await start({ token })).token, token) // a finished booking is never overwritten

  const [first] = await list()
  assert.deepEqual([first.slot_start, first.revenue, first.status, first.paid, first.synced], [new Date(at(5, '11:00')).toISOString(), '₹5L–10L', 'New', 0, 0])
  const patch = (id, body) => call('PATCH', `/admin/leads/${id}`, body, { cookie })
  assert.equal((await patch(first.id, { status: 'Won', paid: true, notes: 'Called' })).status, 200)
  assert.equal((await patch(first.id, { status: 'Hacked', email: 'x' })).status, 400)
  assert.equal((await patch(999, { paid: true })).status, 404)
  const [changed] = await list()
  assert.deepEqual([changed.status, changed.paid, changed.notes, changed.email], ['Won', 1, 'Called', 'a@x.test'])
})

test('with Razorpay keys nobody gets a time without paying', async () => {
  const use = { ...env, RAZORPAY_KEY_ID: 'rzp_test_1', RAZORPAY_KEY_SECRET: 'key-secret' }
  const on = { use }
  assert.equal((await start({}, { use: { ...use, PAYMENTS: 'off' } })).url, null) // the switch in wrangler.jsonc wins over the keys
  const before = (await list(use)).length
  const { token, url } = await start({}, on)
  const link = razorpay.links[url.split('/').pop()]
  assert.deepEqual([link.amount, link.currency, link.customer, link.callback_url], [9900, 'INR', undefined, `https://x.test/?booking=${token}`])

  assert.equal((await progress(token, on)).paid, false)
  assert.equal(await details(token, {}, on), 402)
  assert.equal(await book(token, at(6, '11:00'), {}, on), 402)
  assert.equal(await book(token, at(6, '11:00'), { synced: true, paid: true }, on), 402)
  assert.equal(await book(token, '', { unfit: true }, on), 402)
  assert.equal((await list(use)).length, before) // looked and did not pay: not in the list

  // Came back without paying: same ticket and same link.
  const again = await start({ token }, on)
  assert.deepEqual([again.token, again.url], [token, url])
  // Paid, then pressed the button again: straight to the details, no second charge.
  pay(url)
  assert.equal((await start({ token }, on)).url, null)
  const back = await progress(token, on)
  assert.deepEqual([back.paid, back.lead.name, back.lead.email, back.lead.whatsapp], [true, '', 'pay@x.test', '+919000000001']) // typed at Razorpay
  assert.equal(await book(token, at(6, '11:00'), {}, on), 400) // details first
  assert.equal(await details(token, { name: 'Asha K' }, on), 200)
  assert.equal(await book(token, '', { unfit: true, revenue: 'Below ₹3L' }, on), 200)
  let [mine] = await list(use)
  assert.deepEqual([mine.status, mine.revenue, mine.paid, mine.payment_id, mine.slot_start], ['Not a fit', 'Below ₹3L', 1, link.id.replace('plink', 'pay'), ''])
  assert.equal(await book(token, at(6, '11:00'), {}, on), 201) // had picked the wrong range
  ;[mine] = await list(use)
  assert.deepEqual([mine.name, mine.email, mine.status, mine.revenue], ['Asha K', 'a@x.test', 'New', '₹5L–10L'])

  // Paid but never came back, after 40 others only looked: the admin list still finds them, with the number from Razorpay.
  const lost = await start({}, on)
  for (let i = 0; i < 40; i++) await start({}, on)
  pay(lost.url, { email: 'void@razorpay.com', contact: '+919000000002' })
  const found = (await list(use))[0]
  assert.deepEqual([found.paid, found.name, found.email, found.whatsapp], [1, '', '', '+919000000002'])
  assert.equal((await list(use)).length, before + 2)

  // An expired link gets a new one.
  const slow = await start({}, on)
  razorpay.links[slow.url.split('/').pop()].status = 'expired'
  assert.notEqual((await start({ token: slow.token }, on)).url, slow.url)

  // Razorpay down: a clear message, nobody gets in, and the admin still sees the bookings.
  razorpay.down = true
  const failed = await start({}, on)
  assert.deepEqual([failed.status, failed.url], [502, undefined])
  assert.equal((await progress(slow.token, on)).status, 500)
  assert.equal(await details(slow.token, {}, on), 500)
  assert.equal(await book(slow.token, at(6, '12:00'), {}, on), 500)
  assert.equal((await list(use)).length, before + 2)
  razorpay.down = false
  assert.equal((await start({ token: failed.token }, on)).token, failed.token)
})

test('payment page: only real ₹99 payments to the right account count, each one once', async () => {
  const secret = 'webhook-secret-for-tests'
  for (const table of ['leads', 'payments', 'attempts']) await env.DB.prepare(`DELETE FROM ${table}`).run()
  const use = { ...env, RAZORPAY_WEBHOOK_SECRET: secret }
  const on = { use }
  const page = 'https://rzp.io/rzp/gUkEeIRI'
  // The message as in Razorpay's documents. It comes from their server, so without an Origin.
  const message = (id, payer, change) => JSON.stringify({
    entity: 'event', account_id: 'acc_TQqFMCZ085w5XJ', event: 'payment.captured', contains: ['payment'],
    payload: { payment: { entity: { id, entity: 'payment', amount: 9900, currency: 'INR', status: 'captured', notes: [], ...payer } } }, ...change,
  })
  const send = async (raw, signature = createHmac('sha256', secret).update(raw).digest('hex'), to = use) =>
    (await worker.fetch(new Request('https://x.test/api/payment-received', { method: 'POST', body: raw, headers: signature ? { 'X-Razorpay-Signature': signature } : {} }), to)).status
  const mine = { email: 'Pay@X.test', contact: '+919000000001', notes: { name: 'Asha Pay', email: 'Pay@X.test', phone: '9000000001' } }

  // Nothing changes on the website until the secret is there.
  for (const RAZORPAY_WEBHOOK_SECRET of [undefined, '', 'too-short']) {
    const off = { ...use, RAZORPAY_WEBHOOK_SECRET }
    assert.equal(await send(message('pay_a', mine), undefined, off), 503)
    assert.equal((await start({}, { use: off })).url, null)
  }
  assert.equal((await start({}, { use: { ...use, PAYMENTS: 'off' } })).url, null)

  // Everybody goes to Jyoti's page. The second time the form asks first if they paid already.
  const a = await start({}, on)
  assert.deepEqual([a.url, a.page, a.known], [page, true, false])
  assert.deepEqual([(await start({ token: a.token }, on)).known, (await progress(a.token, on)).paid], [true, false])
  assert.equal(await details(a.token, {}, on), 402)
  assert.equal(await book(a.token, at(6, '11:00'), {}, on), 402)
  assert.equal(await book(a.token, '', { unfit: true }, on), 402)

  // Fake, changed or unsuitable messages.
  const raw = message('pay_a', mine)
  const good = createHmac('sha256', secret).update(raw).digest('hex')
  for (const bad of ['', 'x', '0'.repeat(64), good.toUpperCase(), createHmac('sha256', 'another-secret-of-mine').update(raw).digest('hex')]) assert.equal(await send(raw, bad), 401)
  assert.equal(await send(raw.replace('9900', '9901'), good), 401)
  assert.equal(await send(message('pay_a', mine, { account_id: 'acc_somebodyelse1' })), 400)
  for (const other of [message('pay_a', { ...mine, amount: 100 }), message('pay_a', { ...mine, amount: '9900' }), message('pay_a', { ...mine, currency: 'USD' }),
    message('pay_a', mine, { event: 'payment.failed' }), message('', mine), message('pay_a', mine, { payload: {} })]) assert.equal(await send(other), 200)
  assert.equal((await list(use)).length, 0)
  assert.equal(await details(a.token, { whatsapp: '+919000000001' }, on), 402)

  // Paid. Sent twice, also at the same moment. The admin sees them before they fill in anything.
  assert.deepEqual(await Promise.all([send(raw), send(raw)]), [200, 200])
  assert.equal(await send(raw), 200)
  let rows = await list(use)
  assert.deepEqual(rows.map((l) => [l.name, l.whatsapp, l.email, l.paid, l.payment_id, l.slot_start]), [['Asha Pay', '+919000000001', 'Pay@X.test', 1, 'pay_a', '']])

  // The number or the email must be theirs. Nobody gets to see what the payer typed.
  const b = await start({}, on)
  assert.equal(await details(b.token, {}, on), 402)
  assert.deepEqual((await progress(b.token, on)).lead.email, '')
  assert.deepEqual((await Promise.all([details(a.token, { whatsapp: '9000000001' }, on), details(b.token, { email: 'pay@x.TEST' }, on)])).sort(), [200, 402]) // one payment, two people
  const [winner, loser] = (await progress(a.token, on)).paid ? [a, b] : [b, a]
  assert.equal((await progress(winner.token, on)).lead.name, 'Asha')
  assert.equal((await start({ token: winner.token }, on)).url, null) // never charge twice
  assert.equal(await details(loser.token, { whatsapp: '+919000000001' }, on), 402)
  assert.equal(await book(winner.token, at(6, '11:00'), {}, on), 201)
  rows = await list(use)
  assert.deepEqual(rows.map((l) => [l.name, l.paid, l.payment_id, l.utm, l.slot_start]), [['Asha', 1, 'pay_a', '{"utm_source":"ig"}', new Date(at(6, '11:00')).toISOString()]])
  assert.equal(await details(loser.token, { whatsapp: '+919000000001' }, on), 402) // still used after booking

  // Says they paid, but nothing came in: may go on, and the admin is told to check. A late message then ticks the same booking.
  assert.equal(await details(loser.token, { name: 'Late', whatsapp: '+919000000002', unsure: true }, on), 200)
  assert.equal((await start({ token: loser.token }, on)).url, null)
  assert.equal(await book(loser.token, at(6, '12:00'), {}, on), 201)
  rows = await list(use)
  assert.deepEqual([rows.length, rows[0].name, rows[0].paid, rows[0].page, rows[0].payment_id], [2, 'Late', 0, 1, null])
  assert.equal(await send(message('pay_b', { email: 'void@razorpay.com', contact: '+919000000002' })), 200)
  rows = await list(use)
  assert.deepEqual([rows.length, rows[0].name, rows[0].paid, rows[0].payment_id], [2, 'Late', 1, 'pay_b'])

  // Refunded and unticked by the admin: that payment no longer opens the form.
  assert.equal(await send(message('pay_c', { email: 'c@x.test', contact: '+919000000003' })), 200)
  const [refunded] = await list(use)
  await call('PATCH', `/admin/leads/${refunded.id}`, { paid: false }, { use, cookie: (await login()).split(';')[0] })
  assert.equal(await details((await start({}, on)).token, { whatsapp: '+919000000003' }, on), 402)

  // Nobody can try out numbers one after the other.
  const guess = await start({}, on)
  const tries = []
  for (let i = 0; i < 61; i++) tries.push(await details(guess.token, { whatsapp: `+9180000000${10 + i}` }, { use, ip: '3.3.3.3' }))
  assert.deepEqual([tries[59], tries[60]], [402, 429])
})

test('the calendar follows the times set in the admin', async () => {
  const cookie = (await login()).split(';')[0]
  const read = async () => (await (await call('GET', '/slots')).json()).days
  const slots = async (n) => Object.fromEntries(((await read()).find((d) => d.date === date(n))?.slots ?? []).map((s) => [s.start.slice(11, 16), s.available]))
  const put = (change, opts = { cookie }) => call('PUT', '/admin/availability', { weekly: Array(7).fill(['11:00', '10:00', '12:00']), dates: {}, notice: 24, ahead: 5, ...change }, opts)

  // Nothing saved yet: every time is open, except what the old CRM has sold.
  old = [{ date: date(4), slots: [{ start: at(4, '12:00'), available: false }, { start: at(4, '15:00'), available: true }] }]
  const open = await slots(4)
  assert.deepEqual([Object.keys(open).length, open['07:00'], open['12:00'], open['21:00']], [15, true, false, true])
  assert.equal((await (await call('GET', '/admin/availability', null, { cookie })).json()).saved, false)

  assert.equal((await put({}, {})).status, 401)
  for (const bad of [{ weekly: [] }, { weekly: Array(7).fill(['25:00']) }, { weekly: Array(7).fill('11:00') }, { dates: { [date(1)]: ['x'] } }, { dates: { '9999': [] } }, { notice: -1 }, { ahead: 0 }, { ahead: 1.5 }]) {
    assert.equal((await put(bad)).status, 400, JSON.stringify(bad))
  }
  const saved = await (await put({ dates: { [date(2)]: [], [date(3)]: ['19:00'], '2020-01-01': [] } })).json()
  assert.deepEqual(Object.keys(saved.dates), [date(2), date(3)]) // past days are dropped

  assert.deepEqual((await read()).map((d) => d.date).filter((d) => [date(0), date(2), date(5)].includes(d)), [])
  assert.deepEqual(await slots(4), { '10:00': true, '11:00': true, '12:00': false })
  assert.deepEqual(await slots(3), { '19:00': true })

  const [a, b] = [(await start()).token, (await start()).token]
  for (const token of [a, b]) await details(token)
  assert.equal(await book(a, at(4, '12:00')), 409) // sold on the other website
  assert.equal(await book(a, at(4, '13:00')), 409) // never offered
  assert.equal(await book(a, at(2, '10:00')), 409) // day off
  assert.deepEqual((await Promise.all([book(a, at(4, '10:00')), book(b, at(4, '10:00'))])).sort(), [201, 409])
  assert.equal((await slots(4))['10:00'], false)
  const taken = (await list()).find((l) => l.slot_start === new Date(at(4, '10:00')).toISOString())
  await call('PATCH', `/admin/leads/${taken.id}`, { status: 'Cancelled' }, { cookie })
  assert.equal((await slots(4))['10:00'], true) // cancelling opens the time again
  old = null
  assert.equal((await slots(4))['12:00'], true) // still works when the old CRM is down

  // No open time at all: nobody is asked to pay.
  await put({ weekly: Array(7).fill([]) })
  assert.equal((await start()).status, 409)
})
