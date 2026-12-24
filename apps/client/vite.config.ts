import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [vue()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/')) {
            if (id.includes('/vue/') || id.includes('/@vue/') || id.includes('/vue-router/') || id.includes('/pinia/')) {
              return 'vendor-vue';
            }
            if (id.includes('/tone/') || id.includes('/smplr/') || id.includes('/standardized-audio-context/')) {
              return 'vendor-audio';
            }
            if (id.includes('/@tonejs/midi/') || id.includes('/midi-file/')) {
              return 'vendor-midi';
            }
            if (id.includes('/ant-design-vue/') || id.includes('/@ant-design/icons-vue/') || id.includes('/@ant-design/icons-svg/')) {
              return 'vendor-antd';
            }
          }
          return undefined;
        },
      },
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    },
  },
});
