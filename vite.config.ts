import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The FastAPI backend (backend/server.py) runs on port 8787.
const backend = { target: 'http://127.0.0.1:8787', changeOrigin: true };

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/voice/': backend, '/agent/': backend, '/api/': backend },
  },
});
