// 服务端的录制与回放模式（经 WebSocket 观察）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../src/server.ts';
import { parseRecording, createRecorder } from '../src/recording.ts';
import { defaultLayout } from '../src/core/layout.ts';
import { encode } from '../src/core/protocol.ts';
import { SAFE_OUTPUTS } from '../src/core/io.ts';
import type { RawPort } from '../src/bridge-link.ts';

interface S {
  type: string; error?: string;
  world: { axes: { y1: { steps: number }; x: { mm: number } }; forced: { rightDetect: string } };
  serverT: number;
  session: { mode: string; recording: { active: boolean; file: string | null }; replay: null | { positionMs: number; durationMs: number; playing: boolean; speed: number }; recordings: string[] };
}

async function connect(port: number) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const msgs: S[] = [];
  const waiters: Array<() => void> = [];
  ws.onmessage = (e) => { msgs.push(JSON.parse(String(e.data))); waiters.splice(0).forEach((w) => w()); };
  await new Promise((r) => (ws.onopen = r));
  const next = async (pred: (m: S) => boolean) => {
    for (;;) {
      const m = msgs.find(pred);
      if (m) return m;
      await new Promise<void>((r) => waiters.push(r));
    }
  };
  const send = (o: unknown) => ws.send(JSON.stringify(o));
  return { ws, next, send, msgs };
}

function fixture(dir: string, name = 'f.jsonl') {
  const rec = createRecorder(defaultLayout());
  rec.append({ t: 0, kind: 'link', up: true });
  for (let i = 1; i <= 50; i++) rec.append({ t: i * 10, kind: 'upstream', bytes: encode({ type: 'snapshot', tUs: i * 10_000, x: 0, y1: i * 20, y2: 0, inputs: 0b1100, outputs: SAFE_OUTPUTS }) });
  const file = join(dir, name);
  writeFileSync(file, rec.text());
  return file;
}

test('回放模式启动：会话为 replay，拖动进度得到对应状态，操作被拒绝', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-'));
  const srv = await startServer({ port: 0, host: '127.0.0.1', dataDir: dir, staticDir: dir, now: () => 0, replayFile: fixture(dir) });
  const c = await connect(srv.port);
  const first = await c.next((m) => m.type === 'state');
  assert.equal(first.session.mode, 'replay');
  assert.equal(first.session.replay!.durationMs, 500);
  assert.equal(first.session.replay!.playing, false);
  c.send({ type: 'replay', cmd: 'seek', ms: 250 });
  const m = await c.next((m) => m.type === 'state' && m.session.replay?.positionMs === 250);
  assert.equal(m.world.axes.y1.steps, 25 * 20);
  assert.equal(m.serverT, 250); // 回放时数据新鲜度按回放时间计
  c.send({ type: 'op', op: { kind: 'manualMove', axis: 'x', mm: 100 } });
  const e = await c.next((m) => m.type === 'error');
  assert.match(String(e.error), /回放/);
  await srv.close();
});

test('回放按墙钟推进，倍速与暂停生效', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-'));
  let clock = 0;
  const srv = await startServer({ port: 0, host: '127.0.0.1', dataDir: dir, staticDir: dir, now: () => clock, replayFile: fixture(dir), replayTickMs: 5 });
  const c = await connect(srv.port);
  await c.next((m) => m.type === 'state');
  c.send({ type: 'replay', cmd: 'speed', speed: 2 });
  c.send({ type: 'replay', cmd: 'play' });
  await c.next((m) => m.type === 'state' && m.session.replay?.playing === true && m.session.replay.speed === 2);
  clock = 100;
  await c.next((m) => m.type === 'state' && m.session.replay?.positionMs === 200);
  c.send({ type: 'replay', cmd: 'pause' });
  await c.next((m) => m.type === 'state' && m.session.replay?.playing === false);
  clock = 400;
  await new Promise((r) => setTimeout(r, 30));
  const last = [...c.msgs].reverse().find((m) => m.type === 'state')!;
  assert.equal(last.session.replay!.positionMs, 200);
  await srv.close();
});

test('实时运行可录制：上行字节与用户操作带服务端时间戳落盘，之后可载入回放得到一致状态', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-'));
  let clock = 1000;
  const ports: RawPort[] = [];
  const srv = await startServer({
    port: 0, host: '127.0.0.1', dataDir: dir, staticDir: dir, now: () => clock,
    bridge: { retryMs: 5, heartbeatMs: 1000, open: async () => { const p: RawPort = { onData: () => {}, onClose: () => {}, write: () => {}, close: () => {} }; ports.push(p); return p; } },
  });
  const c = await connect(srv.port);
  await c.next((m) => m.type === 'state' && m.session.mode === 'live');
  const snap = (y1: number) => encode({ type: 'snapshot', tUs: clock * 1000, x: 0, y1, y2: 0, inputs: 0b1100, outputs: SAFE_OUTPUTS });
  for (let i = 0; i < 200 && ports.length === 0; i++) await new Promise((r) => setTimeout(r, 5));
  ports[0]!.onData(snap(300)); // 录制开始前的状态
  await c.next((m) => m.type === 'state' && m.world.axes.y1.steps === 300);

  c.send({ type: 'record', cmd: 'start' });
  const started = await c.next((m) => m.type === 'state' && m.session.recording.active);
  assert.match(started.session.recording.file!, /\.jsonl$/);
  clock = 1100; ports[0]!.onData(snap(500));
  clock = 1200; c.send({ type: 'op', op: { kind: 'forceSensor', sensor: 'rightDetect', mode: 'on' } });
  await c.next((m) => m.type === 'state' && m.world.forced.rightDetect === 'on');
  clock = 1300; ports[0]!.onData(snap(700));
  await c.next((m) => m.type === 'state' && m.world.axes.y1.steps === 700);
  c.send({ type: 'record', cmd: 'stop' });
  const stopped = await c.next((m) => m.type === 'state' && !m.session.recording.active && m.session.recordings.length === 1);

  const files = readdirSync(join(dir, 'recordings'));
  assert.equal(files.length, 1);
  const rec = parseRecording(readFileSync(join(dir, 'recordings', files[0]!), 'utf8'));
  assert.deepEqual(rec.inputs.filter((i) => i.kind === 'upstream').map((i) => i.t), [100, 300]); // 相对录制开始
  assert.ok(rec.inputs.some((i) => i.kind === 'forceSensor' && i.t === 200));

  c.send({ type: 'replay', cmd: 'load', file: stopped.session.recordings[0] });
  await c.next((m) => m.type === 'state' && m.session.mode === 'replay');
  c.send({ type: 'replay', cmd: 'seek', ms: 300 });
  const end = await c.next((m) => m.type === 'state' && m.session.replay?.positionMs === 300);
  assert.equal(end.world.axes.y1.steps, 700);
  assert.equal(end.world.forced.rightDetect, 'on');
  c.send({ type: 'replay', cmd: 'seek', ms: 0 });
  const begin = await c.next((m) => m.type === 'state' && m.session.replay?.positionMs === 0);
  assert.equal(begin.world.axes.y1.steps, 300); // 录制开始时的状态被补录
  assert.equal(begin.world.forced.rightDetect, 'auto');
  c.send({ type: 'replay', cmd: 'exit' });
  await c.next((m) => m.type === 'state' && m.session.mode === 'live');
  await srv.close();
});

test('载入不存在或越界路径的录制文件返回错误', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sim-'));
  const srv = await startServer({ port: 0, host: '127.0.0.1', dataDir: dir, staticDir: dir, now: () => 0 });
  const c = await connect(srv.port);
  await c.next((m) => m.type === 'state');
  c.send({ type: 'replay', cmd: 'load', file: '../layout.json' });
  assert.match(String((await c.next((m) => m.type === 'error')).error), /录制/);
  await srv.close();
});
