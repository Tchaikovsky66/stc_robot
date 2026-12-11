import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMotionTracker, type MotionTracker } from '../src/core/motion.ts';
import { createSimulation } from '../src/core/simulation.ts';
import { defaultLayout } from '../src/core/layout.ts';
import { encode } from '../src/core/protocol.ts';
import { SAFE_OUTPUTS } from '../src/core/io.ts';

const SPM = 20; // 步/mm
const tracker = (): MotionTracker => createMotionTracker({ stepsPerMm: () => SPM });

/** 已知速度曲线：加速 accelMs 到 vmax（线性），匀速 cruiseMs，减速 accelMs；10ms 一帧 */
function profile(accelMs: number, cruiseMs: number, vmax: number): number[] {
  const total = 2 * accelMs + cruiseMs;
  const v = (ms: number) => (ms < accelMs ? (vmax * ms) / accelMs : ms <= accelMs + cruiseMs ? vmax : (vmax * (total - ms)) / accelMs);
  const out: number[] = [];
  let mm = 0;
  for (let ms = 0; ms <= total; ms += 10) {
    out.push(Math.round(mm * SPM));
    mm += (v(ms + 5) * 10) / 1000;
  }
  return out;
}

/** 静止 restMs，然后跑 profile（从 startSteps 起），然后静止 tailMs */
function feed(tr: MotionTracker, axis: 'x' | 'y1' | 'y2', t0: number, base: number, prof: number[], tailMs: number): number {
  let t = t0;
  const set = (s: number) => tr.push(t, { x: 0, y1: 0, y2: 0, [axis]: s });
  for (let i = 0; i < 20; i++, t += 10) set(base);
  for (const s of prof) { set(base + s); t += 10; }
  const last = base + prof[prof.length - 1]!;
  for (let i = 0; i < tailMs / 10; i++, t += 10) set(last);
  return t;
}

test('梯形：加速 300ms、匀速 400ms 的运动被切成一段，统计正确', () => {
  const tr = tracker();
  const prof = profile(300, 400, 100);
  feed(tr, 'x', 0, 0, prof, 200);
  const segs = tr.view().segments;
  assert.equal(segs.length, 1);
  const s = segs[0]!;
  assert.equal(s.axis, 'x');
  assert.equal(s.totalSteps, 1400); // 70mm * 20
  assert.ok(Math.abs(s.peakSpeedMmS - 100) < 5, `峰值 ${s.peakSpeedMmS}`);
  assert.ok(Math.abs(s.accelMs - 300) < 50, `加速时间 ${s.accelMs}`);
  assert.equal(s.shape, 'trapezoid');
});

test('三角形：加速后立刻减速，没有匀速段', () => {
  const tr = tracker();
  feed(tr, 'y1', 0, 0, profile(300, 0, 100), 200);
  const s = tr.view().segments[0]!;
  assert.equal(s.axis, 'y1');
  assert.equal(s.totalSteps, 600); // 30mm
  assert.equal(s.shape, 'triangle');
});

test('停顿超过间隔则切成两段，且曲线点覆盖整段（位置从 0 起、末端为总位移）', () => {
  const tr = tracker();
  const p = profile(200, 200, 50);
  let t = feed(tr, 'x', 0, 0, p, 300);
  feed(tr, 'x', t, p[p.length - 1]!, p, 200);
  const segs = tr.view().segments;
  assert.equal(segs.length, 2);
  const pts = segs[0]!.points;
  assert.equal(pts[0]!.mm, 0);
  assert.ok(Math.abs(pts[pts.length - 1]!.mm - p[p.length - 1]! / SPM) < 0.1);
  assert.ok(pts.every((q) => q.v >= 0));
});

test('反向运动的总步数与位移取绝对值', () => {
  const tr = tracker();
  feed(tr, 'x', 0, 5000, profile(200, 100, 50).map((s) => -s), 200);
  const s = tr.view().segments[0]!;
  assert.equal(s.totalSteps, Math.round(profile(200, 100, 50).at(-1)!));
});

test('只保留最近 20 段，最新的在最后', () => {
  const tr = tracker();
  let t = 0, base = 0;
  const p = profile(100, 100, 50);
  for (let i = 0; i < 25; i++) { t = feed(tr, 'y2', t, base, p, 200); base += p.at(-1)!; }
  const segs = tr.view().segments;
  assert.equal(segs.length, 20);
  assert.equal(segs[19]!.id - segs[0]!.id, 19);
  assert.equal(segs[19]!.id, 24);
});

test('实时速度：运动中接近匀速值，停止后回到 0', () => {
  const tr = tracker();
  const prof = profile(300, 400, 100);
  let t = 0;
  for (let i = 0; i < 20; i++, t += 10) tr.push(t, { x: 0, y1: 0, y2: 0 });
  let mid = 0;
  prof.forEach((s, i) => { tr.push(t, { x: s, y1: 0, y2: 0 }); if (i === 50) mid = tr.view().live.x; t += 10; });
  assert.ok(Math.abs(mid - 100) < 5, `中段速度 ${mid}`);
  for (let i = 0; i < 20; i++, t += 10) tr.push(t, { x: prof.at(-1)!, y1: 0, y2: 0 });
  assert.equal(tr.view().live.x, 0);
  assert.equal(tr.view().live.y1, 0);
});

test('模拟核心：桥接快照流驱动运动统计，world().motion 可见', () => {
  const sim = createSimulation(defaultLayout());
  const prof = profile(300, 400, 100);
  let t = 0;
  const snap = (steps: number) => {
    sim.apply({ t, kind: 'upstream', bytes: encode({ type: 'snapshot', tUs: t * 1000, x: steps, y1: 0, y2: 0, inputs: 0b1100, outputs: SAFE_OUTPUTS }) });
    t += 10;
  };
  for (let i = 0; i < 10; i++) snap(0);
  prof.forEach(snap);
  for (let i = 0; i < 20; i++) snap(prof.at(-1)!);
  const m = sim.world().motion;
  assert.equal(m.segments.length, 1);
  assert.equal(m.segments[0]!.shape, 'trapezoid');
  assert.equal(m.segments[0]!.totalSteps, 1400);
});
