import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, type RunningServer } from '../src/server.ts';
import { defaultLayout } from '../src/core/layout.ts';

type Msg = { type: string; world: { axes: { x: { mm: number } } }; layout: { rotor: { length: number } }; error?: string };

async function connect(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const msgs: Msg[] = [];
  const waiters: Array<() => void> = [];
  ws.onmessage = (e) => { msgs.push(JSON.parse(String(e.data))); waiters.splice(0).forEach((w) => w()); };
  await new Promise((r) => (ws.onopen = r));
  const next = async (pred: (m: Msg) => boolean) => {
    for (;;) {
      const m = msgs.find(pred);
      if (m) return m;
      await new Promise<void>((r) => waiters.push(r));
    }
  };
  return { ws, next };
}

async function start(dir: string): Promise<RunningServer> {
  return startServer({ port: 0, host: '127.0.0.1', dataDir: dir, staticDir: dir, now: () => 0 });
}

test('两台设备共享状态：A 移动 X，B 能看到', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-'));
  const srv = await start(dir);
  const a = await connect(srv.port);
  const b = await connect(srv.port);
  await a.next((m) => m.type === 'state');
  await b.next((m) => m.type === 'state');
  a.ws.send(JSON.stringify({ type: 'op', op: { kind: 'manualMove', axis: 'x', mm: 250 } }));
  const seen = await b.next((m) => m.type === 'state' && m.world.axes.x.mm === 250);
  assert.equal(seen.world.axes.x.mm, 250);
  a.ws.close(); b.ws.close();
  await srv.close();
});

test('现场布局保存到服务端，重启后保留，且独立于世界状态', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-'));
  let srv = await start(dir);
  let c = await connect(srv.port);
  await c.next((m) => m.type === 'state');
  const layout = defaultLayout();
  layout.rotor.length = 180;
  c.ws.send(JSON.stringify({ type: 'op', op: { kind: 'setLayout', layout } }));
  await c.next((m) => m.type === 'state' && m.layout.rotor.length === 180);
  c.ws.close(); await srv.close();

  srv = await start(dir);
  c = await connect(srv.port);
  const m = await c.next((m) => m.type === 'state');
  assert.equal(m.layout.rotor.length, 180);
  c.ws.close(); await srv.close();
});

test('非法布局返回错误消息而不是崩溃', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-'));
  const srv = await start(dir);
  const c = await connect(srv.port);
  await c.next((m) => m.type === 'state');
  const bad = defaultLayout(); bad.rotor.length = -1;
  c.ws.send(JSON.stringify({ type: 'op', op: { kind: 'setLayout', layout: bad } }));
  const e = await c.next((m) => m.type === 'error');
  assert.match(String(e.error), /rotor\.length/);
  await srv.close();
});

// ---- 桥接板接入 ----
import { encode, createDecoder } from '../src/core/protocol.ts';
import { MACHINE_OUTPUT_MASK, OUTPUTS, SAFE_OUTPUTS } from '../src/core/io.ts';
import type { RawPort } from '../src/bridge-link.ts';

test('桥接板：上行快照推到网页，限位按布局回送到串口，掉线重连后恢复', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-'));
  const written: Uint8Array[] = [];
  const ports: Array<RawPort> = [];
  const t0 = Date.now();
  const srv = await startServer({
    port: 0, host: '127.0.0.1', dataDir: dir, staticDir: dir, now: () => Date.now() - t0,
    bridge: {
      retryMs: 5, heartbeatMs: 20,
      open: async () => {
        const p: RawPort = { onData: () => {}, onClose: () => {}, write: (b) => { written.push(b); }, close: () => {} };
        ports.push(p);
        return p;
      },
    },
  });
  type BMsg = Msg & { serverT: number; world: Msg['world'] & { bridge: { link: boolean; lastSnapshotT: number | null }; axes: { y1: { steps: number } } } };
  const c = await connect(srv.port);
  const next = c.next as unknown as (p: (m: BMsg) => boolean) => Promise<BMsg>;
  await next((m) => m.type === 'state' && m.world.bridge.link === true);

  const snap = (y1: number) => encode({ type: 'snapshot', tUs: 1000, x: 0, y1, y2: 0, inputs: 0b1100, outputs: SAFE_OUTPUTS });
  ports[0]!.onData(snap(500));
  const m = await next((m) => m.type === 'state' && m.world.axes.y1.steps === 500);
  assert.equal(typeof m.serverT, 'number');
  assert.notEqual(m.world.bridge.lastSnapshotT, null);

  // 回送：默认布局 startMm=0，y1=0 即在顶部 -> Y1 零位 0 有效
  ports[0]!.onData(snap(0));
  const lastOutputs = async (pred: (o: number) => boolean) => {
    for (let i = 0; i < 200; i++) {
      for (const f of createDecoder().push(Uint8Array.from(written.flatMap((w) => [...w])))) if (f.type === 'setOutputs' && pred(f.outputs)) return f.outputs;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('没有收到期望的回送帧');
  };
  const y1Bit = OUTPUTS.findIndex((o) => o.name === 'y1Limit');
  assert.equal(await lastOutputs((o) => ((o >> y1Bit) & 1) === 0), SAFE_OUTPUTS & ~MACHINE_OUTPUT_MASK & ~(1 << y1Bit) & ~(1 << OUTPUTS.findIndex((o) => o.name === 'y2Limit')));

  // 掉线：网页看到断开；重连后新数据继续更新
  ports[0]!.onClose();
  await next((m) => m.type === 'state' && m.world.bridge.link === false);
  await until2(() => ports.length === 2);
  ports[1]!.onData(snap(777));
  await next((m) => m.type === 'state' && m.world.bridge.link === true && m.world.axes.y1.steps === 777);
  await srv.close();
});

const until2 = async (cond: () => boolean) => { for (let i = 0; i < 400 && !cond(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(cond()); };
