// Run: node --test worker/crm.test.js
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { QUESTIONS } from '../src/questions.js'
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

// Stand-in for Razorpay. Tests never touch the real one.
const razorpay = { links: {}, down: false }
globalThis.fetch = async (url, { method, headers, body } = {}) => {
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
const form = {
  name: 'Asha', age: '35', phone: '+919876543210', role: 'Founder', monthly: '5 lakh', yearly: '20 lakh', area: 'Money', block: 'Fear',
  why: 'To grow', coaching: 'No', goals: '2X income', discovery: 'Yes', price: 'Yes', invest: 'Yes',
}
const start = async (change, opts) => { const res = await call('POST', '/start', { utm: { utm_source: 'ig' }, ...change }, opts); return { status: res.status, ...(await res.json()) } }
const send = async (token, change, opts) => { const res = await call('POST', '/apply', { token, ...form, ...change }, opts); return { status: res.status, ...(await res.json()) } }
const apply = async (...args) => (await send(...args)).status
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

test('the form: every answer is needed, and it is saved once', async () => {
  const cookie = (await login()).split(';')[0]
  assert.equal((await start({}, { origin: 'https://evil.test' })).status, 403)
  const { token, url } = await start()
  assert.equal(url, null) // no Razorpay here, so nothing to pay
  assert.equal((await start({ token })).token, token)
  assert.equal((await list()).length, 0) // nobody has said who they are yet

  assert.deepEqual(Object.keys(form), QUESTIONS.map(([key]) => key))
  for (const [key] of QUESTIONS) for (const bad of [undefined, ' ', { a: 1 }]) assert.equal(await apply(token, { [key]: bad }), 400, key)
  for (const phone of ['12', '9876543210', '+91 98765 43210', '+919876543210 OR 1=1']) assert.equal(await apply(token, { phone }), 400, phone)
  assert.equal((await list()).length, 0)

  const name = "Robert'); DROP TABLE leads;--"
  assert.deepEqual((await Promise.all([apply(token, { name }), apply(token, { name })])).includes(201), true) // pressed twice
  assert.equal(await apply(token, { name: 'Someone else' }), 200) // sent before: nothing is overwritten
  assert.notEqual((await start({ token })).token, token) // the next booking starts new
  const [first, ...more] = await list()
  const { name: _, phone, ...answers } = form
  assert.deepEqual([more.length, first.name, first.whatsapp, first.status, first.paid, first.utm], [0, name, phone, 'New', 0, '{"utm_source":"ig"}'])
  assert.deepEqual(JSON.parse(first.answers), answers)
  assert.ok(Date.now() - new Date(first.sent_at) < 10000)

  assert.equal(await apply('guess', { name: 'Another browser' }), 201) // paid in one browser, sent back to another
  assert.deepEqual((await list()).map((l) => l.name), ['Another browser', name])

  const patch = (id, body) => call('PATCH', `/admin/leads/${id}`, body, { cookie })
  assert.equal((await patch(first.id, { status: 'Won', paid: true, notes: 'Called' })).status, 200)
  assert.equal((await patch(first.id, { status: 'Hacked', email: 'x' })).status, 400)
  assert.equal((await patch(999, { paid: true })).status, 404)
  const changed = (await list())[1]
  assert.deepEqual([changed.status, changed.paid, changed.notes, changed.email], ['Won', 1, 'Called', ''])
})

test('bookings from before the form stay as they are', async () => {
  await env.DB.prepare(`INSERT INTO leads (id, created_at, slot_start, name, whatsapp, email, business_type, revenue, yearly_revenue, challenge, utm, landing_url, referrer, synced, paid)
    VALUES (500, '2026-12-20T10:00:00Z', '2027-01-04T05:30:00.000Z', 'Old', '+919000000009', 'old@x.test', 'Founder', '₹5L–10L', '₹60L–1.2Cr', 'Stuck', '{}', '', '', 1, 1)`).run()
  await env.DB.prepare("INSERT INTO payments (token, lead_id) VALUES ('old-ticket', 500)").run()
  assert.equal(await apply('old-ticket'), 200)
  assert.notEqual((await start({ token: 'old-ticket' })).token, 'old-ticket')
  const [old] = (await list()).filter((l) => l.id === 500)
  assert.deepEqual([old.name, old.slot_start, old.challenge, old.answers, old.sent_at], ['Old', '2027-01-04T05:30:00.000Z', 'Stuck', null, null])
})

test('with Razorpay keys nobody gets in without paying', async () => {
  const use = { ...env, RAZORPAY_KEY_ID: 'rzp_test_1', RAZORPAY_KEY_SECRET: 'key-secret' }
  const on = { use }
  assert.equal((await start({}, { use: { ...use, PAYMENTS: 'off' } })).url, null) // the switch in wrangler.jsonc wins over the keys
  const before = (await list(use)).length
  const { token, url } = await start({}, on)
  const link = razorpay.links[url.split('/').pop()]
  assert.deepEqual([link.amount, link.currency, link.customer, link.callback_url], [9900, 'INR', undefined, `https://x.test/?booking=${token}`])
  for (const trick of [{}, { paid: true }, { unsure: true }, { paid_with: 'pay@x.test' }]) assert.equal(await apply(token, trick, on), 402)
  assert.equal((await list(use)).length, before) // looked and did not pay: not in the list

  // Came back without paying: same ticket and same link.
  const again = await start({ token }, on)
  assert.deepEqual([again.token, again.url], [token, url])
  // Paid, then pressed the button again: straight to the form, no second charge.
  pay(url)
  assert.equal((await start({ token }, on)).url, null)
  assert.equal(await apply(token, { name: 'Asha K' }, on), 201)
  const [mine] = await list(use)
  assert.deepEqual([mine.name, mine.email, mine.whatsapp, mine.paid, mine.payment_id], ['Asha K', 'pay@x.test', '+919876543210', 1, link.id.replace('plink', 'pay')])

  // Paid but never came back, after 40 others only looked: the admin list still finds them, with the number from Razorpay.
  const lost = await start({}, on)
  for (let i = 0; i < 40; i++) await start({}, on)
  pay(lost.url, { email: 'void@razorpay.com', contact: '+919000000002' })
  const found = (await list(use))[0]
  assert.deepEqual([found.paid, found.name, found.email, found.whatsapp, found.sent_at], [1, '', '', '+919000000002', null])
  assert.equal((await list(use)).length, before + 2)

  // An expired link gets a new one.
  const slow = await start({}, on)
  razorpay.links[slow.url.split('/').pop()].status = 'expired'
  assert.notEqual((await start({ token: slow.token }, on)).url, slow.url)

  // Razorpay down: a clear message, nobody gets in, and the admin still sees the bookings.
  razorpay.down = true
  const failed = await start({}, on)
  assert.deepEqual([failed.status, failed.url], [502, undefined])
  assert.equal(await apply(slow.token, {}, on), 500)
  assert.equal((await list(use)).length, before + 2)
  razorpay.down = false
  assert.equal((await start({ token: failed.token }, on)).token, failed.token)
})

test('payment page: only real ₹99 payments to the right account count, each one once', async () => {
  const secret = 'webhook-secret-for-tests'
  for (const table of ['leads', 'payments', 'applications', 'attempts']) await env.DB.prepare(`DELETE FROM ${table}`).run()
  const use = { ...env, RAZORPAY_WEBHOOK_SECRET: secret }
  const on = { use }
  const page = 'https://rzp.io/rzp/gUkEeIRI'
  // The message as in Razorpay's documents. It comes from their server, so without an Origin.
  const message = (id, payer, change) => JSON.stringify({
    entity: 'event', account_id: 'acc_TQqFMCZ085w5XJ', event: 'payment.captured', contains: ['payment'],
    payload: { payment: { entity: { id, entity: 'payment', amount: 9900, currency: 'INR', status: 'captured', notes: [], ...payer } } }, ...change,
  })
  const post = async (raw, signature = createHmac('sha256', secret).update(raw).digest('hex'), to = use) =>
    (await worker.fetch(new Request('https://x.test/api/payment-received', { method: 'POST', body: raw, headers: signature ? { 'X-Razorpay-Signature': signature } : {} }), to)).status
  const mine = { email: 'Pay@X.test', contact: '+919000000001', notes: { name: 'Asha Pay', email: 'Pay@X.test', phone: '9000000001' } }
  const phone = '+919000000001'

  // Nothing changes on the website until the secret is there.
  for (const RAZORPAY_WEBHOOK_SECRET of [undefined, '', 'too-short']) {
    const off = { ...use, RAZORPAY_WEBHOOK_SECRET }
    assert.equal(await post(message('pay_a', mine), undefined, off), 503)
    assert.equal((await start({}, { use: off })).url, null)
  }
  assert.equal((await start({}, { use: { ...use, PAYMENTS: 'off' } })).url, null)

  // Everybody goes to Jyoti's page, also a ticket from a time without payments. Without paying the form is not taken.
  const early = (await start()).token
  const a = await start({ token: early }, on)
  assert.deepEqual([a.token, a.url], [early, page])
  const no = await send(a.token, { paid: true }, on)
  assert.deepEqual([no.status, no.lost, no.token], [402, true, a.token])

  // Fake, changed or unsuitable messages.
  const raw = message('pay_a', mine)
  const good = createHmac('sha256', secret).update(raw).digest('hex')
  for (const bad of ['', 'x', '0'.repeat(64), good.toUpperCase(), createHmac('sha256', 'another-secret-of-mine').update(raw).digest('hex')]) assert.equal(await post(raw, bad), 401)
  assert.equal(await post(raw.replace('9900', '9901'), good), 401)
  assert.equal(await post(message('pay_a', mine, { account_id: 'acc_somebodyelse1' })), 400)
  for (const other of [message('pay_a', { ...mine, amount: 100 }), message('pay_a', { ...mine, amount: '9900' }), message('pay_a', { ...mine, currency: 'USD' }),
    message('pay_a', mine, { event: 'payment.failed' }), message('', mine), message('pay_a', mine, { payload: {} })]) assert.equal(await post(other), 200)
  assert.equal((await list(use)).length, 0)
  assert.equal(await apply(a.token, { phone }, on), 402)

  // Paid. Sent twice, also at the same moment. The admin sees them before they fill in the form.
  assert.deepEqual(await Promise.all([post(raw), post(raw)]), [200, 200])
  assert.equal(await post(raw), 200)
  let rows = await list(use)
  assert.deepEqual(rows.map((l) => [l.name, l.whatsapp, l.email, l.paid, l.payment_id, l.sent_at]), [['Asha Pay', phone, 'Pay@X.test', 1, 'pay_a', null]])

  // The number must be theirs. One payment, two people at the same moment: only one gets it, and only once.
  const b = await start({}, on)
  assert.equal(await apply(b.token, {}, on), 402)
  const both = await Promise.all([apply(a.token, { phone }, on), apply(b.token, { phone }, on)])
  assert.deepEqual([...both].sort(), [201, 402])
  const [winner, loser] = both[0] === 201 ? [a, b] : [b, a]
  assert.equal(await apply(winner.token, { phone }, on), 200) // the first answer got lost on the way, so sent again
  assert.equal(await apply(loser.token, { phone }, on), 402)
  rows = await list(use)
  assert.deepEqual(rows.map((l) => [l.name, l.email, l.paid, l.payment_id, l.utm, JSON.parse(l.answers).goals]), [['Asha', 'Pay@X.test', 1, 'pay_a', '{"utm_source":"ig"}', '2X income']])
  assert.equal((await start({ token: winner.token }, on)).url, page) // booking again is a new payment

  // Another number on the payment page than in the form: found with that number or that email. The form's number is the one to call.
  assert.equal(await post(message('pay_x', { email: 'Wife@x.test', contact: '+919000000004' })), 200)
  assert.equal(await post(message('pay_y', { email: 'void@razorpay.com', contact: '' })), 200)
  for (const paid_with of ['nobody@x.test', '9000000', '-', 'void@razorpay.com']) assert.equal(await apply(b.token, { paid_with }, on), 402, paid_with)
  assert.equal(await apply(loser.token, { paid_with: ' wife@X.test ' }, on), 201)
  rows = (await list(use)).filter((l) => l.payment_id === 'pay_x')
  assert.deepEqual(rows.map((l) => [l.name, l.whatsapp, l.email, l.paid]), [['Asha', '+919876543210', 'Wife@x.test', 1]])

  // Says they paid, but nothing came in: the admin is told to check. A late message then ticks the same booking, also when the admin has ticked it by hand.
  const cookie = (await login()).split(';')[0]
  for (const [i, byHand] of [false, true].entries()) {
    const late = { phone: `+91900000001${i}` }
    const { token } = await start({}, on)
    assert.equal(await apply(token, late, on), 402)
    assert.equal(await apply(token, { ...late, name: `Late ${i}`, paid_with: 'x@x.test', unsure: true }, on), 201)
    const count = (await list(use)).length
    const [row] = await list(use)
    assert.deepEqual([row.name, row.paid, row.page, row.payment_id, JSON.parse(row.answers).paid_with], [`Late ${i}`, 0, 1, null, 'x@x.test'])
    if (byHand) await call('PATCH', `/admin/leads/${row.id}`, { paid: true }, { use, cookie })
    assert.equal(await post(message(`pay_late${i}`, { email: `late${i}@x.test`, contact: late.phone })), 200)
    const [now] = await list(use)
    assert.deepEqual([(await list(use)).length, now.id, now.name, now.paid, now.payment_id, now.email], [count, row.id, `Late ${i}`, 1, `pay_late${i}`, `late${i}@x.test`])
    assert.equal(await post(message(`pay_next${i}`, { email: '', contact: late.phone })), 200) // a second payment is a new row
    assert.equal((await list(use)).length, count + 1)
  }

  // Refunded and unticked by the admin: that payment no longer opens the form.
  assert.equal(await post(message('pay_c', { email: 'c@x.test', contact: '+919000000003' })), 200)
  const [refunded] = await list(use)
  await call('PATCH', `/admin/leads/${refunded.id}`, { paid: false }, { use, cookie })
  assert.equal(await apply((await start({}, on)).token, { phone: '+919000000003' }, on), 402)

  // Nobody can try out numbers one after the other.
  const guess = await start({}, on)
  const tries = []
  for (let i = 0; i < 61; i++) tries.push(await apply(guess.token, { phone: `+9180000000${10 + i}` }, { use, ip: '3.3.3.3' }))
  assert.deepEqual([tries[59], tries[60]], [402, 429])
})
