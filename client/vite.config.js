import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/** Port the signaling server listens on during development. */
const SIGNALING_PORT = 3000

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Fail loudly on a port clash instead of drifting to 5174, where the
    // preview URL would silently point at the wrong server.
    strictPort: true,
    proxy: {
      // Same-origin signaling in dev: the client connects to its own origin,
      // and Vite forwards the WebSocket upgrade to the signaling server.
      '/socket.io': {
        target: `http://localhost:${SIGNALING_PORT}`,
        ws: true,
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: 'dist'
  }
})
