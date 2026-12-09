import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 5173,
    fs: {
      // backend/shared/types.ts を安全に参照できるように許可
      allow: ['..'],
    },
  },
});
