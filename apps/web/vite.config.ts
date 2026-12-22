import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8080',
      '/healthz': 'http://localhost:8080',
      '/readyz': 'http://localhost:8080',
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/,
            },
            {
              name: 'query-vendor',
              test: /[\\/]node_modules[\\/]@tanstack[\\/]/,
            },
            {
              name: 'i18n-vendor',
              test: /[\\/]node_modules[\\/](i18next|react-i18next)[\\/]/,
            },
            {
              name: 'xyflow-vendor',
              test: /[\\/]node_modules[\\/](@xyflow|d3-|zustand)[\\/]/,
            },
            {
              name: 'layout-export-vendor',
              test: /[\\/]node_modules[\\/](@dagrejs|html-to-image)[\\/]/,
            },
          ],
        },
      },
    },
  },
});
