// Run: node --test worker/crm.test.js
import assert from 'node:assert/strict'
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

const env = { DB: fakeD1(), ADMIN_ID: 'jyoti', ADMIN_PASSWORD: 'test-password-1' }
const call = (method, path, body, { cookie, ip = '1.1.1.1', origin = 'https://x.test', use = env } = {}) =>
  worker.fetch(new Request(`https://x.test/api${path}`, {
    method, body: body && JSON.stringify(body), headers: { Origin: origin, 'CF-Connecting-IP': ip, ...(cookie && { Cookie: cookie }) },
  }), use)
const login = async () => (await call('POST', '/admin/login', { id: 'jyoti', password: 'test-password-1' })).headers.get('Set-Cookie')
const lead = { name: 'Asha', whatsapp: '+919876543210', slot_start: '2027-01-05T14:00:00+05:30', email: 'a@x.test', revenue: '₹5L–10L', utm: { utm_source: 'ig' }, synced: true }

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

test('save, read and change bookings', async () => {
  const cookie = (await login()).split(';')[0]
  const list = async () => (await (await call('GET', '/admin/leads', null, { cookie })).json()).leads
  const save = (change, opts) => call('POST', '/leads', { ...lead, ...change }, opts)

  assert.equal((await save()).status, 201)
  assert.equal((await save({ website: 'bot' })).status, 200)
  for (const bad of [{ name: ' ' }, { whatsapp: '12' }, { slot_start: 'soon' }, { name: { a: 1 } }]) assert.equal((await save(bad)).status, 400)
  assert.equal((await save({}, { origin: 'https://evil.test' })).status, 403)
  assert.equal((await save({ synced: false })).status, 409) // time already taken
  assert.equal((await save({ synced: false, slot_start: '2027-01-05T15:00:00+05:30', name: "Robert'); DROP TABLE leads;--" })).status, 201)

  const [second, first] = await list()
  assert.equal(second.synced, 0)
  assert.equal(second.name, "Robert'); DROP TABLE leads;--")
  assert.deepEqual([first.name, first.slot_start, first.revenue, first.status, first.paid, first.utm], ['Asha', '2027-01-05T08:30:00.000Z', '₹5L–10L', 'New', 0, '{"utm_source":"ig"}'])

  const patch = (id, body) => call('PATCH', `/admin/leads/${id}`, body, { cookie })
  assert.equal((await patch(first.id, { status: 'Won', paid: true, notes: 'Called' })).status, 200)
  assert.equal((await patch(first.id, { status: 'Hacked', email: 'x' })).status, 400)
  assert.equal((await patch(999, { paid: true })).status, 404)
  const [, changed] = await list()
  assert.deepEqual([changed.status, changed.paid, changed.notes, changed.email], ['Won', 1, 'Called', 'a@x.test'])
})
