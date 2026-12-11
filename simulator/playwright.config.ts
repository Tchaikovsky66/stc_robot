import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:8099' },
  webServer: [
    {
      command: 'rm -rf /tmp/sim-e2e-data && PORT=8099 HOST=127.0.0.1 DATA_DIR=/tmp/sim-e2e-data node server/src/main.ts',
      url: 'http://127.0.0.1:8099',
      reuseExistingServer: false,
    },
    {
      command: 'rm -rf /tmp/sim-e2e-replay-data && PORT=8097 HOST=127.0.0.1 DATA_DIR=/tmp/sim-e2e-replay-data REPLAY_FILE=fixtures/replay-sample.jsonl node server/src/main.ts',
      url: 'http://127.0.0.1:8097',
      reuseExistingServer: false,
    },
    {
      command: 'rm -rf /tmp/sim-e2e-bridge-data && node e2e/fake-bridge-server.ts',
      url: 'http://127.0.0.1:8098',
      reuseExistingServer: false,
    },
  ],
});
