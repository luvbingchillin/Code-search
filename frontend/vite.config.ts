/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import wasm from 'vite-plugin-wasm';
import { nemoirPrecompilePlugin } from './vite-plugin-nemoir';

// https://vite.dev/config/
export default defineConfig({
  plugins: [nemoirPrecompilePlugin(), react(), tailwindcss(), wasm()],
  worker: {
    format: 'es',
    plugins: () => [wasm()],
  },
  server: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  optimizeDeps: {
    exclude: ['@nemoir/compiler-wasm'],
  },
  build: {
    target: 'esnext',
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          if (id.includes('@mlc-ai/web-llm')) {
            return 'web-llm';
          }
          if (id.includes('three')) {
            return 'three-strata';
          }
          if (id.includes('@nemoir/web-ui') || id.includes('@nemoir/web-runtime')) {
            return 'nemoir-runtime';
          }
          if (id.includes('prismjs')) {
            return 'prism-highlighter';
          }
          if (id.includes('@phosphor-icons/react')) {
            return 'phosphor-icons';
          }
          if (id.includes('node_modules')) {
            return 'vendor';
          }
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    testTimeout: 15000,
    server: {
      deps: {
        inline: ['@nemoir/web-runtime', '@nemoir/web-ui'],
      },
    },
    exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**', '**/.{idea,git,cache,output,temp}/**'],
  },
});

