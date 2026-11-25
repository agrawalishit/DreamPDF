import { defaultClientConditions, defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Fixed port so Tauri's devUrl can find the dev server.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // Lets OCR use several threads, as Tauri's headers do in the app (tauri.windows.conf.json).
    headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' },
    watch: { ignored: ['**/src-tauri/**'] },
  },
  worker: { format: 'es' },
  // The OCR engine's own files come from public/ocr: without this Vite packs a second copy.
  resolve: { conditions: ['onnxruntime-web-use-extern-wasm', ...defaultClientConditions] },
  // Found only inside the OCR worker, which would reload the page the first time in dev.
  optimizeDeps: { include: ['onnxruntime-web/wasm'] },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: 'es2022',
    sourcemap: false,
    // Loaded from disk by the desktop app, so bundle size barely matters (pdf.js is ~1 MB).
    chunkSizeWarningLimit: 2000,
  },
});
