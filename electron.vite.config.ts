import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // node:sqlite 是 Electron 內建的 Node 模組，不打包。
        external: ['node:sqlite'],
        // T3.4：stdio bridge 是獨立的 js（LINEJS scripts/build.mjs 另外 bundle 成 dist/mcp-stdio-bridge.js），由 client 用 node 執行。
        // 輸出成 .mjs：打包後放在 app.asar.unpacked，那裡沒有 package.json 的 "type": "module"。
        input: {
          index: 'src/main/index.ts',
          'mcp-stdio-bridge': 'src/mcp-stdio-bridge/index.ts',
        },
        output: {
          entryFileNames: (chunk) => (chunk.name === 'mcp-stdio-bridge' ? '[name].mjs' : '[name].js'),
        },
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
