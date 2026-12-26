import { api } from './crm.js'

// /api/* is the bookings database (crm.js). The rest of this file plays the videos on Cloudflare. It refuses files over 25 MiB and always sends whole files, but iPhones ask for parts.
// So vite.config.js cuts every video into pieces when Cloudflare builds the site, and this joins the ones a browser asks for.
// Only /api/* and /video/* come through here (see wrangler.jsonc).
export default {
  async fetch(request, env) {
    const { pathname, origin } = new URL(request.url)
    if (pathname.startsWith('/api/')) return api(request, env)
    const get = (path) => env.ASSETS.fetch(new URL(path, origin))
    const { piece, sizes } = await (await get('/video/index.json')).json()
    const size = sizes[pathname]
    if (!size) return new Response('Not found', { status: 404 })

    const headers = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=86400' }
    const [range, from, to] = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('Range')) ?? []
    const partial = range && (from || to)
    const start = !partial ? 0 : from ? Number(from) : Math.max(0, size - Number(to))
    const end = partial && from && to ? Math.min(Number(to), size - 1) : size - 1
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    if (partial) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
    const status = partial ? 206 : 200
    if (request.method === 'HEAD') return new Response(null, { status, headers: { ...headers, 'Content-Length': String(end - start + 1) } })

    const { readable, writable } = new FixedLengthStream(end - start + 1) // also sets Content-Length
    const send = async () => {
      for (let i = Math.floor(start / piece); i * piece <= end; i++) {
        const file = await get(`${pathname}.${i}`)
        if (!file.ok) throw new Error(`Missing ${pathname}.${i}`)
        const a = Math.max(0, start - i * piece)
        const b = Math.min(piece, end + 1 - i * piece)
        if (a === 0 && b === Math.min(piece, size - i * piece)) {
          await file.body.pipeTo(writable, { preventClose: true })
        } else {
          const writer = writable.getWriter()
          await writer.write(new Uint8Array(await file.arrayBuffer(), a, b - a))
          writer.releaseLock()
        }
      }
      await writable.close()
    }
    send().catch((e) => writable.abort(e).catch(() => {})) // usually the visitor paused, skipped or left
    return new Response(readable, { status, headers })
  },
}
