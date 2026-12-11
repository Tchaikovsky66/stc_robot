// Seam 1：模拟核心。输入是合成的上行字节流，断言回送输出与世界状态。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type Simulation } from '../src/core/simulation.ts';
import { defaultLayout, type Layout } from '../src/core/layout.ts';
import { encode } from '../src/core/protocol.ts';
import { MACHINE_OUTPUT_MASK, OUTPUTS, SAFE_OUTPUTS, type OutputName } from '../src/core/io.ts';

const bit = (n: OutputName) => OUTPUTS.findIndex((o) => o.name === n);
const level = (sim: Simulation, n: OutputName) => (sim.outputs() >> bit(n)) & 1;
// 限位类信号的触发列表；加工设备握手三路由虚拟加工设备另行驱动（空闲时 0），不在这里统计
const active = (sim: Simulation) => OUTPUTS.filter((o, i) => ((MACHINE_OUTPUT_MASK >> i) & 1) === 0 && ((sim.outputs() >> i) & 1) === 0).map((o) => o.name);

/** 一路合成的上行流：时间 t 与桥接板 µs 同步推进 10ms 一帧 */
function feeder(sim: Simulation, start = { x: 0, y1: 0, y2: 0 }) {
  const pos = { ...start };
  let t = 0;
  let inputs = 0b1100; // 握手信号空闲 = 1
  const snap = () => {
    t += 10;
    sim.apply({ t, kind: 'upstream', bytes: encode({ type: 'snapshot', tUs: t * 1000, ...pos, inputs, outputs: sim.outputs() }) });
  };
  return {
    snap,
    /** 某轴按步数移动，每 10ms 的一帧走 chunk 步 */
    move(axis: 'x' | 'y1' | 'y2', steps: number, chunk = 20, each?: () => void) {
      const dir = Math.sign(steps);
      for (let left = Math.abs(steps); left > 0; ) {
        const d = Math.min(chunk, left);
        pos[axis] += dir * d;
        left -= d;
        snap();
        each?.();
      }
    },
    pos,
  };
}

test('上电无数据：四路限位等回送输出全部处于未触发（1）', () => {
  const sim = createSimulation(defaultLayout());
  assert.equal(sim.outputs(), SAFE_OUTPUTS & ~MACHINE_OUTPUT_MASK); // 虚拟加工设备空闲且无转子：握手三路为 0
});

test('快照更新三轴有符号累计步数，并按布局换算 mm（含桥接板上电位置）', () => {
  const layout = defaultLayout();
  layout.startMm = { x: 200, y1: 100, y2: 50 };
  const sim = createSimulation(layout);
  sim.apply({ t: 10, kind: 'upstream', bytes: encode({ type: 'snapshot', tUs: 10_000, x: -400, y1: 2000, y2: 0, inputs: 0b1100, outputs: SAFE_OUTPUTS }) });
  const w = sim.world();
  assert.deepEqual([w.axes.x.steps, w.axes.y1.steps, w.axes.y2.steps], [-400, 2000, 0]);
  assert.deepEqual([w.axes.x.mm, w.axes.y1.mm, w.axes.y2.mm], [180, 200, 50]);
});

test('桥接状态：收到快照后连接、数据时间戳；链路断开后标记断开', () => {
  const sim = createSimulation(defaultLayout());
  assert.equal(sim.world().bridge.link, false);
  assert.equal(sim.world().bridge.lastSnapshotT, null);
  sim.apply({ t: 5, kind: 'link', up: true });
  assert.equal(sim.world().bridge.link, true);
  feeder(sim).snap();
  assert.equal(sim.world().bridge.lastSnapshotT, 10);
  sim.apply({ t: 50, kind: 'link', up: false });
  assert.equal(sim.world().bridge.link, false);
  assert.equal(sim.world().bridge.lastSnapshotT, 10); // 数据新鲜度由网页据此自行计算
});

test('IO 面板数据：带引脚名与中文含义，输入电平来自快照，输出电平来自回送', () => {
  const sim = createSimulation(defaultLayout());
  const f = feeder(sim);
  f.snap();
  const io = sim.world().io;
  const claw = io.find((e) => e.name === 'clawRight')!;
  assert.deepEqual([claw.pin, claw.label, claw.dir, claw.level], ['P4.4', '右吸爪（1=抓取）', 'in', 0]);
  const lim = io.find((e) => e.name === 'xRightLimit')!;
  assert.deepEqual([lim.pin, lim.dir, lim.level], ['P1.3', 'out', 1]);
});

test('归零：Y1/Y2/X 依次触发限位并以 0 回送，退让 10mm 后释放，且归零期间从不误触其他限位', () => {
  const layout = defaultLayout();
  layout.startMm = { x: 200, y1: 100, y2: 100 };
  const sim = createSimulation(layout);
  const f = feeder(sim);
  const stray = (allowed: OutputName) => assert.deepEqual(active(sim).filter((n) => n !== allowed), [], `${allowed} 之外有信号触发`);

  // Y1 向上到零位限位（默认 -10mm，即 110mm = 2200 步）：到达前 1，到达（步数 -2200）即 0
  f.move('y1', -2180, 20, () => { assert.equal(level(sim, 'y1Limit'), 1); stray('y1Limit'); });
  f.move('y1', -20);
  assert.equal(level(sim, 'y1Limit'), 0);
  stray('y1Limit');
  // 固件回退 10mm（200 步）后限位释放，Y2 归零不会被 Y1 限位打断
  f.move('y1', 180, 20);
  f.move('y1', 20);
  assert.equal(level(sim, 'y1Limit'), 1);
  assert.deepEqual(active(sim), []);

  f.move('y2', -2200, 20);
  assert.deepEqual(active(sim), ['y2Limit']);
  f.move('y2', 200, 20);
  assert.deepEqual(active(sim), []);

  // X 向右（步数减小）200 -> -40mm = -4800 步触发右限位
  f.move('x', -4780, 20, () => assert.deepEqual(active(sim), []));
  f.move('x', -20);
  assert.deepEqual(active(sim), ['xRightLimit']);
  f.move('x', 200, 20);
  assert.deepEqual(active(sim), []);
});

test('X 左限位在 1100mm 处触发', () => {
  const layout = defaultLayout();
  layout.startMm.x = 1090;
  const sim = createSimulation(layout);
  const f = feeder(sim, { x: 0, y1: 0, y2: 0 });
  f.move('x', 100, 20, () => {});
  assert.deepEqual(active(sim).filter((n) => n === 'xLeftLimit'), []);
  f.move('x', 100, 20);
  assert.equal(level(sim, 'xLeftLimit'), 0);
});

test('强制传感器：强制 ON 回送 0，强制 OFF 回送 1，回到自动恢复', () => {
  const sim = createSimulation(defaultLayout());
  sim.apply({ t: 1, kind: 'forceSensor', sensor: 'rightDetect', mode: 'on' });
  assert.equal(level(sim, 'rightDetect'), 0);
  sim.apply({ t: 2, kind: 'forceSensor', sensor: 'rightDetect', mode: 'off' });
  assert.equal(level(sim, 'rightDetect'), 1);
  sim.apply({ t: 3, kind: 'forceSensor', sensor: 'finishSensor', mode: 'on' });
  assert.equal(level(sim, 'finishSensor'), 0);
  sim.apply({ t: 4, kind: 'forceSensor', sensor: 'finishSensor', mode: 'auto' });
  assert.equal(level(sim, 'finishSensor'), 1);
});

test('IO 边沿：20ms 握手低脉冲的两个边沿都保留，微秒时间戳可算出脉宽', () => {
  const sim = createSimulation(defaultLayout());
  const START = 1 << 3;
  sim.apply({ t: 100, kind: 'upstream', bytes: encode({ type: 'edge', tUs: 1_000_000, inputs: 0b0100, changed: START }) });
  sim.apply({ t: 120, kind: 'upstream', bytes: encode({ type: 'edge', tUs: 1_020_000, inputs: 0b1100, changed: START }) });
  const e = sim.world().bridge.edges.filter((x) => x.name === 'machineStart');
  assert.deepEqual(e.map((x) => x.level), [0, 1]);
  assert.equal(e[1]!.tUs - e[0]!.tUs, 20_000);
  assert.equal(sim.world().io.find((x) => x.name === 'machineStart')!.level, 1);
});

test('桥接板 µs 时间戳 32 位回绕后仍单调', () => {
  const sim = createSimulation(defaultLayout());
  const bit0 = 1;
  sim.apply({ t: 1, kind: 'upstream', bytes: encode({ type: 'edge', tUs: 4_294_967_000, inputs: 0, changed: bit0 }) });
  sim.apply({ t: 2, kind: 'upstream', bytes: encode({ type: 'edge', tUs: 704, inputs: bit0, changed: bit0 }) });
  const [a, b] = sim.world().bridge.edges;
  assert.equal(b!.tUs - a!.tUs, 1000);
});

test('字节流任意切分结果不变，损坏字节只计数、不影响后续数据', () => {
  const stream = Uint8Array.from([
    0x00, 0xa5, 0x13, // 垃圾
    ...encode({ type: 'snapshot', tUs: 1000, x: 10, y1: 20, y2: 30, inputs: 0b1100, outputs: SAFE_OUTPUTS }),
    ...Uint8Array.from(encode({ type: 'snapshot', tUs: 2000, x: 99, y1: 99, y2: 99, inputs: 0, outputs: 0 })).map((b, i) => (i === 6 ? b ^ 0xff : b)),
    ...encode({ type: 'snapshot', tUs: 3000, x: 11, y1: 21, y2: 31, inputs: 0b1100, outputs: SAFE_OUTPUTS }),
  ]);
  const whole = createSimulation(defaultLayout());
  whole.apply({ t: 10, kind: 'upstream', bytes: stream });
  const split = createSimulation(defaultLayout());
  for (let i = 0; i < stream.length; i += 7) split.apply({ t: 10, kind: 'upstream', bytes: stream.subarray(i, i + 7) });
  assert.deepEqual(split.world(), whole.world());
  assert.deepEqual(whole.world().axes.x.steps, 11);
  assert.equal(whole.world().bridge.crcErrors >= 1, true);
  assert.equal(whole.world().bridge.snapshots, 2);
});

test('屏幕旁听字节被计数（解析留给后续工单）', () => {
  const sim = createSimulation(defaultLayout());
  sim.apply({ t: 1, kind: 'upstream', bytes: encode({ type: 'screen', tUs: 5, data: Uint8Array.from([1, 2, 3]) }) });
  assert.equal(sim.world().bridge.screenBytes, 3);
});

test('链路断开后重连，半截帧不会污染新数据', () => {
  const sim = createSimulation(defaultLayout());
  const full = encode({ type: 'snapshot', tUs: 1000, x: 5, y1: 0, y2: 0, inputs: 0b1100, outputs: SAFE_OUTPUTS });
  sim.apply({ t: 1, kind: 'upstream', bytes: full.subarray(0, 10) });
  sim.apply({ t: 2, kind: 'link', up: false });
  sim.apply({ t: 3, kind: 'link', up: true });
  sim.apply({ t: 4, kind: 'upstream', bytes: full });
  assert.equal(sim.world().axes.x.steps, 5);
  assert.equal(sim.world().bridge.crcErrors, 0);
});
