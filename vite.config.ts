import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' so the production build loads from file:// inside Electron.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { host: '127.0.0.1', port: 5173 },
});
