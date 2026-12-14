// @ts-check
import { defineConfig } from 'astro/config';

import tailwindcss from '@tailwindcss/vite';

// Dev-server API. Set API_TARGET=http://localhost:8000 to use a local backend.
const API_TARGET = process.env.API_TARGET ?? 'https://tke-zeta-mu.onrender.com';

// https://astro.build/config
export default defineConfig({
  vite: {
    plugins: [tailwindcss()],
    server: {
      proxy: {
        '/api': { target: API_TARGET, changeOrigin: true },
      },
    },
  },
});