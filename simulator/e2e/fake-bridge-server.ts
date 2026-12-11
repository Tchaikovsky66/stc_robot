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
      // 屏幕 TXD：页面切换到 21，当前脉冲数 150，当前X位置 -10
      const scr = Uint8Array.from([0x5a, 0xa5, 0x04, 0x80, 0x03, 0x00, 21, 0x5a, 0xa5, 0x05, 0x82, 0x00, 0x0b, 0x00, 150, 0x5a, 0xa5, 0x05, 0x82, 0x00, 0x24, 0xff, 0xf6]);
      setTimeout(() => p.onData(encode({ type: 'screen', tUs: 400_000, data: scr })), 400);
      const tick = setInterval(() => {
        if (Date.now() - t0 > 2000) return;
        p.onData(encode({ type: 'snapshot', tUs: (Date.now() - t0) * 1000, x: -400, y1: 2000, y2: 0, inputs: 0b1101, outputs: SAFE_OUTPUTS }));
      }, 20);
      return p;
    },
  },
});
console.log('fake bridge server on', srv.port);
