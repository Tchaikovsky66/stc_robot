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
