import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { networkInterfaces } from 'node:os';
import { startServer } from './server.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const port = Number(process.env.PORT ?? 8080);
const srv = await startServer({
  port,
  host: process.env.HOST ?? '0.0.0.0', // 监听局域网地址
  dataDir: process.env.DATA_DIR ?? join(root, 'data'),
  staticDir: join(root, 'web', 'public'),
  now: () => Date.now(),
  // REPLAY_FILE 例如 fixtures/replay-sample.jsonl：以回放模式启动（不连桥接板）
  replayFile: process.env.REPLAY_FILE,
  // BRIDGE_PORT 例如 /dev/cu.usbserial-0001；不设置则为手动模式
  bridge: process.env.BRIDGE_PORT
    ? { open: async () => (await import('./serial-port.ts')).openSerial(process.env.BRIDGE_PORT!, Number(process.env.BRIDGE_BAUD ?? 921600)) }
    : undefined,
});
console.log(`模拟器已启动：http://localhost:${srv.port}`);
for (const addrs of Object.values(networkInterfaces()))
  for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`局域网：http://${a.address}:${srv.port}`);
