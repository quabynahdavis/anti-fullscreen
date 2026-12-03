import { defineConfig } from 'vite';

// The build script invokes Vite programmatically and overrides the output
// directory per browser. Keeping the config here makes `vite` usable directly
// for popup-only development as well.
export default defineConfig({
  root: 'src/popup',
  base: './',
  build: {
    outDir: '../../dist/dev/popup',
    emptyOutDir: true,
    target: ['chrome111', 'firefox128'],
  },
});
