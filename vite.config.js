import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  base: './', // relative paths, so the page works in a GitHub Pages subfolder and on its own domain
  plugins: [react()],
})
