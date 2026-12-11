import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:8099' },
  webServer: {
    command: 'rm -rf /tmp/sim-e2e-data && PORT=8099 HOST=127.0.0.1 DATA_DIR=/tmp/sim-e2e-data node server/src/main.ts',
    url: 'http://127.0.0.1:8099',
    reuseExistingServer: false,
  },
});
