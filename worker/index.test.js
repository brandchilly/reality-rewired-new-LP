// Run: node --test worker/index.test.js
import assert from 'node:assert/strict'
import { test } from 'node:test'
import worker from './index.js'

// Stand-in for Cloudflare's version, which also fails on a wrong length.
globalThis.FixedLengthStream = class extends TransformStream {
  constructor(length) {
    let seen = 0
    super({ transform: (c, t) => { seen += c.length; t.enqueue(c) }, flush: () => assert.equal(seen, length) })
  }
}
const bytes = Uint8Array.from({ length: 1000 }, (_, i) => i % 251)
const env = {
  ASSETS: {
    fetch: async ({ pathname }) => {
      if (pathname === '/video/index.json') return Response.json({ piece: 300, sizes: { '/video/a.mp4': 1000 } })
      const i = Number(/^\/video\/a\.mp4\.([0-3])$/.exec(pathname)[1])
      return new Response(bytes.slice(i * 300, (i + 1) * 300))
    },
  },
}
const get = (range, path = 'a.mp4', method = 'GET') => worker.fetch(new Request(`https://x.test/video/${path}`, { method, headers: range ? { Range: range } : {} }), env)

for (const [range, start, end] of [['bytes=0-1', 0, 1], ['bytes=0-', 0, 999], ['bytes=299-300', 299, 300], ['bytes=300-599', 300, 599], ['bytes=250-950', 250, 950], ['bytes=990-5000', 990, 999], ['bytes=-10', 990, 999], ['bytes=999-', 999, 999]]) {
  test(range, async () => {
    const res = await get(range)
    assert.equal(res.status, 206)
    assert.equal(res.headers.get('Content-Range'), `bytes ${start}-${end}/1000`)
    assert.deepEqual(new Uint8Array(await res.arrayBuffer()), bytes.slice(start, end + 1))
  })
}

test('other requests', async () => {
  const whole = await get()
  assert.equal(whole.status, 200)
  assert.deepEqual(new Uint8Array(await whole.arrayBuffer()), bytes)
  assert.equal((await get('bytes=1000-')).status, 416)
  assert.equal((await get('bytes=0-1', 'missing.mp4')).status, 404)
  const head = await get(null, 'a.mp4', 'HEAD')
  assert.equal(head.headers.get('Content-Length'), '1000')
})
