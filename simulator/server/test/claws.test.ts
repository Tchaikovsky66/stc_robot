// Seam 1：爪搬运转子与机械事故。只通过 apply / world 观察行为。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type Simulation } from '../src/core/simulation.ts';
import { defaultLayout } from '../src/core/layout.ts';
import { encode } from '../src/core/protocol.ts';
import { SAFE_OUTPUTS } from '../src/core/io.ts';

let T = 0;
const at = (sim: Simulation, axis: 'x' | 'y1' | 'y2', mm: number) => sim.apply({ t: T, kind: 'manualMove', axis, mm });
const claw = (sim: Simulation, c: 'right' | 'left', grip: boolean) => sim.apply({ t: T, kind: 'setClaw', claw: c, grip });
const fresh = (preset?: 'pickupLoaded' | 'finishOccupied' | 'pickupAndFinish') => {
  T = 0;
  const sim = createSimulation(defaultLayout());
  if (preset) sim.apply({ t: 0, kind: 'preset', name: preset });
  return sim;
};
const kinds = (sim: Simulation) => sim.world().accidents.map((a) => a.kind);
const rotorPlaces = (sim: Simulation) => sim.world().rotors.map((r) => JSON.stringify(r.place));

test('合法搬运：右爪在取料位抓起、搬到加工位放下，转子位置跟着更新且无事故', () => {
  const sim = fresh('pickupLoaded');
  at(sim, 'x', 0); at(sim, 'y1', 50);
  claw(sim, 'right', true);
  assert.deepEqual(rotorPlaces(sim), ['{"kind":"claw","claw":"right"}']);
  at(sim, 'y1', 0); at(sim, 'x', 500); at(sim, 'y1', 400);
  assert.equal(sim.world().rotors[0].x, 500); // 转子随爪移动
  claw(sim, 'right', false);
  assert.deepEqual(rotorPlaces(sim), ['{"kind":"station","station":"process"}']);
  assert.deepEqual(kinds(sim), []);
});

test('合法搬运：左爪在成品位抓起、搬到加工位放下', () => {
  const sim = fresh('finishOccupied');
  at(sim, 'x', 760); at(sim, 'y2', 50);
  claw(sim, 'left', true);
  assert.deepEqual(rotorPlaces(sim), ['{"kind":"claw","claw":"left"}']);
  at(sim, 'y2', 0); at(sim, 'x', 180); at(sim, 'y2', 400);
  claw(sim, 'left', false);
  assert.deepEqual(rotorPlaces(sim), ['{"kind":"station","station":"process"}']);
  assert.deepEqual(kinds(sim), []);
});

test('桥接板的爪输入（P4.4/P4.2，1=抓取）同样驱动爪状态与抓放', () => {
  const sim = fresh('pickupLoaded');
  at(sim, 'x', 0); at(sim, 'y1', 50);
  const snap = (inputs: number) => {
    T += 10;
    sim.apply({ t: T, kind: 'upstream', bytes: encode({ type: 'snapshot', tUs: T * 1000, x: 0, y1: 1000, y2: 0, inputs, outputs: SAFE_OUTPUTS }) });
  };
  snap(0b1100);
  assert.equal(sim.world().claws.right, false);
  snap(0b1101);
  assert.equal(sim.world().claws.right, true);
  assert.deepEqual(rotorPlaces(sim), ['{"kind":"claw","claw":"right"}']);
  snap(0b1110);
  assert.equal(sim.world().claws.right, false);
  assert.equal(sim.world().claws.left, true);
});

test('空夹：爪在没有转子的地方抓取（水平偏离转子、或高度不在工位上）', () => {
  const sim = fresh('pickupLoaded');
  at(sim, 'x', 300); at(sim, 'y1', 50);
  claw(sim, 'right', true);
  assert.deepEqual(kinds(sim), ['emptyGrip']);
  assert.deepEqual(sim.world().accidents[0].world, { x: 300, y: 50 });
  assert.deepEqual(rotorPlaces(sim), ['{"kind":"station","station":"pickup"}']);

  const air = fresh('pickupLoaded');
  at(air, 'x', 0); at(air, 'y1', 0); // 位置对准但没下降
  claw(air, 'right', true);
  assert.deepEqual(kinds(air), ['emptyGrip']);
});

test('空夹：加工设备里没有转子时在加工位抓取', () => {
  const sim = fresh();
  at(sim, 'x', 180); at(sim, 'y2', 400);
  claw(sim, 'left', true);
  assert.deepEqual(kinds(sim), ['emptyGrip']);
});

test('抓偏：偏差超过容差但转子仍在爪范围内时抓起，并报告抓偏', () => {
  const sim = fresh('pickupLoaded');
  at(sim, 'x', 30); at(sim, 'y1', 50);
  claw(sim, 'right', true);
  assert.deepEqual(kinds(sim), ['misaligned']);
  assert.deepEqual(rotorPlaces(sim), ['{"kind":"claw","claw":"right"}']);
  const ok = fresh('pickupLoaded');
  at(ok, 'x', 8); at(ok, 'y1', 50); // 容差内
  claw(ok, 'right', true);
  assert.deepEqual(kinds(ok), []);
});

test('偏差容差可在现场布局里调整', () => {
  const l = defaultLayout();
  l.clawTolerance.align = 40;
  const sim = createSimulation(l);
  sim.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' });
  at(sim, 'x', 30); at(sim, 'y1', 50);
  claw(sim, 'right', true);
  assert.deepEqual(kinds(sim), []);
});

test('掉料：爪在空中或不是合法放置点时释放转子，转子消失并报告', () => {
  const sim = fresh('pickupLoaded');
  at(sim, 'x', 0); at(sim, 'y1', 50); claw(sim, 'right', true);
  at(sim, 'y1', 0); at(sim, 'x', 300); // 空中
  claw(sim, 'right', false);
  assert.deepEqual(kinds(sim), ['dropped']);
  assert.equal(sim.world().rotors.length, 0);
  assert.deepEqual(sim.world().accidents[0].world, { x: 300, y: 0 });

  const lowButOff = fresh('pickupLoaded');
  at(lowButOff, 'x', 0); at(lowButOff, 'y1', 50); claw(lowButOff, 'right', true);
  at(lowButOff, 'y1', 0); at(lowButOff, 'x', 480); at(lowButOff, 'y1', 400); // 偏离加工位 20mm
  claw(lowButOff, 'right', false);
  assert.deepEqual(kinds(lowButOff), ['dropped']);
});

test('爪空手释放（开机初始化放爪）不算事故', () => {
  const sim = fresh();
  claw(sim, 'right', true); // 空夹会报
  const n = kinds(sim).length;
  claw(sim, 'right', false);
  assert.equal(kinds(sim).length, n);
});

test('重复放料：往已有转子的成品位再放一个，报告事故且不叠放', () => {
  const sim = fresh('pickupAndFinish');
  at(sim, 'x', 0); at(sim, 'y1', 50); claw(sim, 'right', true);
  at(sim, 'y1', 0); at(sim, 'x', 1080); at(sim, 'y1', 50);
  claw(sim, 'right', false);
  assert.deepEqual(kinds(sim), ['doublePlace']);
  assert.deepEqual(rotorPlaces(sim), ['{"kind":"station","station":"finish"}']);
});

test('每次事故都写入带时间戳的日志', () => {
  const sim = fresh('pickupLoaded');
  T = 1234;
  at(sim, 'x', 300); at(sim, 'y1', 50); claw(sim, 'right', true);
  assert.equal(sim.world().accidents[0].t, 1234);
  const e = sim.world().events.find((x) => x.text.includes('空夹'));
  assert.equal(e?.t, 1234);
});

const steps = (sim: Simulation, axis: 'x' | 'y1' | 'y2', n: number) => sim.apply({ t: T, kind: 'axisSteps', axis, steps: n });

test('撞机：X 移动时 Y1 或 Y2 不在顶部，只报告一次（持续移动不重复）', () => {
  const sim = fresh();
  at(sim, 'y2', 100);
  for (let i = 1; i <= 5; i++) { T += 10; steps(sim, 'x', i * 20); }
  assert.deepEqual(kinds(sim), ['collision']);
  assert.match(sim.world().accidents[0].text, /Y2/);
});

test('撞机：X 不动时升降轴下降是正常的；回到顶部后 X 移动不报事故', () => {
  const sim = fresh();
  at(sim, 'y1', 100); at(sim, 'y2', 100);
  assert.deepEqual(kinds(sim), []);
  at(sim, 'y1', 0); at(sim, 'y2', 0);
  steps(sim, 'x', 400);
  assert.deepEqual(kinds(sim), []);
});

test('撞机：端面检测高度带（转子顶面上方 5mm 内）X 可以移动，更深一点就算撞机', () => {
  const sim = fresh();
  at(sim, 'y1', 47); // 固件端面检测：Y1 下到 两端上下距离-3mm 再向右扫
  for (let i = 1; i <= 5; i++) { T += 10; steps(sim, 'x', i * 20); }
  assert.deepEqual(kinds(sim), []);
  at(sim, 'y1', 40);
  T += 10; steps(sim, 'x', 200);
  assert.deepEqual(kinds(sim), ['collision']);
});

test('撞机：停下之后再次带着下降轴移动，算新的一次事故', () => {
  const sim = fresh();
  at(sim, 'y1', 100);
  T = 10; steps(sim, 'x', 20);
  T = 500; steps(sim, 'x', 40);
  assert.deepEqual(kinds(sim), ['collision', 'collision']);
});

test('超行程：轴越过行程范围时报告，回到范围内再越界才再报', () => {
  const sim = fresh();
  steps(sim, 'y1', 400 * 20 + 20); // 400mm 行程外 1mm
  assert.deepEqual(kinds(sim), ['overTravel']);
  steps(sim, 'y1', 400 * 20 + 40);
  assert.deepEqual(kinds(sim), ['overTravel']);
  steps(sim, 'y1', 100);
  steps(sim, 'y1', -220); // 默认 Y 行程到 -10mm（零位限位），再往上 1mm 越界
  assert.deepEqual(kinds(sim), ['overTravel', 'overTravel']);
});

test('防撞传感器：X 越过防撞位置时状态触发并报告事故；回送输出位 P3.7 随之为 0（固件暂不读）', () => {
  const sim = fresh();
  steps(sim, 'x', 1110 * 20); // 越过左行程 1100，未到防撞 1120
  assert.equal(sim.world().antiCollision, false);
  assert.deepEqual(kinds(sim), ['overTravel']);
  steps(sim, 'x', 1125 * 20);
  assert.equal(sim.world().antiCollision, true);
  assert.deepEqual(kinds(sim), ['overTravel', 'antiCollision']);
  assert.equal(sim.world().io.find((e) => e.name === 'antiCollision')?.level, 0);
  steps(sim, 'x', 0);
  assert.equal(sim.world().antiCollision, false);
});

test('桥接板快照带来的越界同样识别（核心输入可回放）', () => {
  const sim = fresh();
  T = 10;
  sim.apply({ t: T, kind: 'upstream', bytes: encode({ type: 'snapshot', tUs: 10_000, x: 0, y1: 0, y2: -220, inputs: 0b1100, outputs: SAFE_OUTPUTS }) });
  assert.deepEqual(kinds(sim), ['overTravel']);
});

test('桥接板爪输入电平没变化时，不覆盖网页上的手动爪操作', () => {
  const sim = fresh();
  claw(sim, 'right', true);
  T += 10;
  sim.apply({ t: T, kind: 'upstream', bytes: encode({ type: 'snapshot', tUs: T * 1000, x: 0, y1: 0, y2: 0, inputs: 0b1100, outputs: SAFE_OUTPUTS }) });
  assert.equal(sim.world().claws.right, true);
});

test('事故同时写入事件日志并标为 accident，普通事件为 info', () => {
  const sim = createSimulation(defaultLayout());
  sim.apply({ t: 0, kind: 'feed' });
  sim.apply({ t: 10, kind: 'setClaw', claw: 'right', grip: true });
  const ev = sim.world().events;
  assert.equal(ev.find((e) => e.text.includes('上游机械手放料'))?.kind, 'info');
  assert.equal(ev.find((e) => e.text.includes('空夹'))?.kind, 'accident');
});
