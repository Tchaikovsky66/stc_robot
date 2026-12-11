// e2e 夹具：带假桥接板的服务端。假板子上电后推 2 秒快照，然后停止（用来验证数据新鲜度告警）。
import { startServer } from '../server/src/server.ts';
import { encode } from '../server/src/core/protocol.ts';
import { SAFE_OUTPUTS } from '../server/src/core/io.ts';
import type { RawPort } from '../server/src/bridge-link.ts';

const srv = await startServer({
  port: 8098, host: '127.0.0.1', dataDir: '/tmp/sim-e2e-bridge-data', staticDir: new URL('../web/public', import.meta.url).pathname,
  now: () => Date.now(),
  bridge: {
    heartbeatMs: 100,
    open: async () => {
      const p: RawPort = { onData: () => {}, onClose: () => {}, write: () => {}, close: () => clearInterval(tick) };
      const t0 = Date.now();
      // 启动信号的 20ms 低脉冲
      setTimeout(() => p.onData(encode({ type: 'edge', tUs: 300_000, inputs: 0b0101, changed: 0b1000 })), 300);
      setTimeout(() => p.onData(encode({ type: 'edge', tUs: 320_000, inputs: 0b1101, changed: 0b1000 })), 320);
      const tick = setInterval(() => {
        if (Date.now() - t0 > 2000) return;
        p.onData(encode({ type: 'snapshot', tUs: (Date.now() - t0) * 1000, x: -400, y1: 2000, y2: 0, inputs: 0b1101, outputs: SAFE_OUTPUTS }));
      }, 20);
      return p;
    },
  },
});
console.log('fake bridge server on', srv.port);
