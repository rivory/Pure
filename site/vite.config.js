import { defineConfig } from 'vite';
import bake from './plugins/bake.mjs';

// The site is published at https://rivory.github.io/Pure/, so every asset URL carries /Pure/.
export default defineConfig({
  base: '/Pure/',
  plugins: [bake()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 0, // fonts and the favicon stay files: the checks count them
    cssCodeSplit: false,
    sourcemap: false
  },
  preview: { host: '127.0.0.1', port: 4173 }
});
