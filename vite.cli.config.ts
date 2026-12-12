/**
 * Build of the command-line tool: one self-contained ES module, dist/cablediagram.mjs, hosted
 * next to the app so agents can `curl` it and run it with Node (18 or later). Runs after the
 * app build, so it must not empty dist/.
 */
import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    ssr: 'src/cli/bin.ts',
    outDir: 'dist',
    emptyOutDir: false,
    target: 'node18',
    minify: false,
    copyPublicDir: false,
    rollupOptions: {
      output: { entryFileNames: 'cablediagram.mjs', format: 'es', banner: '#!/usr/bin/env node', codeSplitting: false },
    },
  },
  ssr: { noExternal: true, target: 'node' },
});
