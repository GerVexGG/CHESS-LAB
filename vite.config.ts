import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwind()],
  clearScreen: false,
  server: { host: '127.0.0.1', port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/.downloads/**', '**/release/**'] } },
  build: {
    assetsInlineLimit: 0,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'charts', test: /node_modules[\\/](recharts|d3-[^\\/]+)/ },
            { name: 'chessboard', test: /node_modules[\\/](react-chessboard|@dnd-kit|chess\.js)/ },
            { name: 'motion', test: /node_modules[\\/](framer-motion|motion-dom|motion-utils)/ },
            { name: 'engine-verification', test: /src[\\/]core[\\/](?:engine|personality)-baseline\.json$/ },
            { name: 'calibration-data', test: /src[\\/]core[\\/]calibration-openings\.json$/ },
            { name: 'coach', test: /src[\\/]core[\\/](?:chess-facts|coach-answer|coach-run|coach-tools|smart-coach)\.ts$/ },
          ],
        },
      },
    },
  },
})
