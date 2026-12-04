/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  optimizeDeps: {
    include: [
      'react',
      'react-dom',
      'prismjs',
      'prismjs/components/prism-python',
      'three',
      'three/examples/jsm/controls/OrbitControls.js',
      '@phosphor-icons/react/dist/csr/AirplaneTilt',
      '@phosphor-icons/react/dist/csr/ArrowCounterClockwise',
      '@phosphor-icons/react/dist/csr/ArrowRight',
      '@phosphor-icons/react/dist/csr/ArrowSquareOut',
      '@phosphor-icons/react/dist/csr/Check',
      '@phosphor-icons/react/dist/csr/CheckCircle',
      '@phosphor-icons/react/dist/csr/Copy',
      '@phosphor-icons/react/dist/csr/Eye',
      '@phosphor-icons/react/dist/csr/EyeSlash',
      '@phosphor-icons/react/dist/csr/FileCode',
      '@phosphor-icons/react/dist/csr/GitBranch',
      '@phosphor-icons/react/dist/csr/List',
      '@phosphor-icons/react/dist/csr/Magnet',
      '@phosphor-icons/react/dist/csr/MagnifyingGlass',
      '@phosphor-icons/react/dist/csr/Scissors',
      '@phosphor-icons/react/dist/csr/ShieldCheck',
      '@phosphor-icons/react/dist/csr/Stack',
      '@phosphor-icons/react/dist/csr/TerminalWindow',
      '@phosphor-icons/react/dist/csr/WarningOctagon',
      '@phosphor-icons/react/dist/csr/WifiHigh',
      '@phosphor-icons/react/dist/csr/WifiSlash',
      '@phosphor-icons/react/dist/csr/X',
    ],
  },
  build: {
    target: 'esnext',
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          if (id.includes('node_modules/three')) {
            return 'three-strata';
          }
          if (id.includes('node_modules/@phosphor-icons')) {
            return 'phosphor-icons';
          }
          if (id.includes('node_modules/prismjs')) {
            return 'prism-highlighter';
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
  },
});
