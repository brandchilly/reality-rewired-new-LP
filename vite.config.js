import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const PIECE = 4 * 1024 * 1024

// Only in Cloudflare's own build (it sets WORKERS_CI): cut the videos into pieces that worker/index.js joins again.
const cutVideos = {
  name: 'cut-videos',
  apply: () => Boolean(process.env.WORKERS_CI),
  closeBundle() {
    const dir = 'dist/video/'
    const sizes = {}
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.mp4'))) {
      const file = readFileSync(dir + name)
      sizes[`/video/${name}`] = file.length
      for (let i = 0; i * PIECE < file.length; i++) writeFileSync(`${dir}${name}.${i}`, file.subarray(i * PIECE, (i + 1) * PIECE))
      rmSync(dir + name)
    }
    writeFileSync(`${dir}index.json`, JSON.stringify({ piece: PIECE, sizes }))
  },
}

// https://vite.dev/config/
export default defineConfig({
  base: './', // relative paths, so the page works in a GitHub Pages subfolder and on its own domain
  plugins: [react(), cutVideos],
  build: { rolldownOptions: { input: ['index.html', 'admin.html', 'thank-you.html'] } }, // the landing page, /admin and the page after booking
})
