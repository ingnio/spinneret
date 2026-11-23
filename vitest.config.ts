import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Tests of the app's own screens and logic. The sidecar has its own suite,
// run from the sidecar folder.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
