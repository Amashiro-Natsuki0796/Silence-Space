import { defineConfig } from 'vite';

/**
 * Vite configuration.
 *
 * The background artwork is a large JPEG that must ship byte-for-byte unchanged,
 * so it is imported with `?url` and emitted as-is (never re-encoded).
 */
export default defineConfig({
  base: './',
  server: {
    host: '192.168.0.89',
    port: 5173,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    sourcemap: true,
    rollupOptions: {
      output: {
        // Split Three.js out of the app chunk so the terminal/shell code can be
        // cached independently and the app chunk stays legible.
        manualChunks: {
          three: ['three'],
        },
      },
    },
    chunkSizeWarningLimit: 700,
  },
});
