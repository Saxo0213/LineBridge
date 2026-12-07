import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // node:sqlite 是 Electron 內建的 Node 模組，不打包。
        external: ['node:sqlite'],
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        // sandbox 的 preload 只能是 CommonJS。
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    plugins: [react()],
  },
});
