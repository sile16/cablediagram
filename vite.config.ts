/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative base so the static build can be hosted under any path.
  base: './',
  // The 3D view (three.js) is a lazily loaded chunk of ~840 kB (~220 kB gzip); the main bundle stays small.
  build: { chunkSizeWarningLimit: 900 },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
