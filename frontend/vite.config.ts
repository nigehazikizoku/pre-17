import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: true,
    port: 5173,
    allowedHosts: true,
    fs: {
      // backend/client/src/* および backend/shared/types.ts を安全に参照できるように許可
      allow: ['..'],
    },
    proxy: {
      // WebSocket を中継サーバーへプロキシ（スマホテスト時も1つのURL/トンネルで完結）
      '/ws': {
        target: 'ws://127.0.0.1:8080',
        ws: true,
        changeOrigin: false,
        xfwd: true,
      },
      '/health': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: false,
      },
    },
  },
});
