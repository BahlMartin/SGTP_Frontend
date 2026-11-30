import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import {
  opencvCspSafePlugin,
  vercelPreviewCspPlugin
} from './vite-plugins/cspSafeOcrPlugin.js'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), opencvCspSafePlugin(), vercelPreviewCspPlugin()],
  resolve: {
    alias: [
      {
        find: /^onnxruntime-web$/,
        replacement: 'onnxruntime-web/wasm'
      }
    ]
  },
  server: {
    proxy: {
      '/api': {
        target: process.env.VITE_BACKEND_URL || 'http://127.0.0.1:8000/app',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/api/, '')
      }

    }
  }
})
