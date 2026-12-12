import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { accountingApi } from './server/api.ts';

// Bound to 127.0.0.1 only: the page serves your bank data, so nothing else on the network should reach it.
export default defineConfig({
  plugins: [react(), accountingApi()],
  server: { host: '127.0.0.1', port: 5180, strictPort: true },
  preview: { host: '127.0.0.1', port: 5181, strictPort: true },
});
