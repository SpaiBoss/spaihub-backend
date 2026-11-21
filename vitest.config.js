import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.js'],
    environment: 'node',
    // Deterministic values: mikrotikScripts.js reads these at import time.
    env: {
      API_BASE_URL: 'https://api.spaihub.test',
      FRONTEND_URL: 'https://portal.spaihub.test',
      HOTSPOT_DOWNLOAD_SPEED_MB_PER_SEC: '3',
      NODE_ENV: 'test',
    },
  },
});
