import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation } from '../src/core/simulation.ts';
import { defaultLayout } from '../src/core/layout.ts';

test('手动移动 X 到 100mm：显示 2000 步和 100mm（默认 20 步/mm）', () => {
  const sim = createSimulation(defaultLayout());
  sim.apply({ t: 0, kind: 'manualMove', axis: 'x', mm: 100 });
  const { axes } = sim.world();
  assert.equal(axes.x.steps, 2000);
  assert.equal(axes.x.mm, 100);
});

test('手动移动超出行程时被限制在行程内', () => {
  const sim = createSimulation(defaultLayout());
  sim.apply({ t: 0, kind: 'manualMove', axis: 'y1', mm: 9999 });
  assert.equal(sim.world().axes.y1.mm, 400);
  sim.apply({ t: 1, kind: 'manualMove', axis: 'x', mm: -500 });
  assert.equal(sim.world().axes.x.mm, -40);
});

test('每个轴的步数/mm 可单独配置，换算跟着变', () => {
  const layout = defaultLayout();
  layout.axes.y2.stepsPerMm = 40;
  const sim = createSimulation(layout);
  sim.apply({ t: 0, kind: 'manualMove', axis: 'y2', mm: 10 });
  sim.apply({ t: 0, kind: 'manualMove', axis: 'y1', mm: 10 });
  assert.equal(sim.world().axes.y2.steps, 400);
  assert.equal(sim.world().axes.y1.steps, 200);
});

test('默认现场布局取规格尺寸，且不受后续修改影响', () => {
  const l = defaultLayout();
  assert.equal(l.beamLength, 1285);
  assert.equal(l.y1y2Spacing, 320);
  assert.equal(l.stations.pickup, 0);
  assert.equal(l.stations.process, 500);
  assert.equal(l.stations.finish - l.y1y2Spacing, 760); // Y2 对准成品位时 X=760
  assert.equal(l.waitX, 180);
  assert.deepEqual(l.drops, { end: 50, process: 400 });
  assert.deepEqual(l.rotor, { diameter: 40, length: 150 });
  assert.deepEqual(l.laser, { offsetRight: 30, rangeMin: 20, rangeMax: 100, mountAbove: 30, spotDiameter: 0 });
  const sim = createSimulation(l);
  l.rotor.length = 1;
  assert.equal(sim.layout().rotor.length, 150);
});

test('保存现场布局后核心采用新布局；非法布局被拒绝且不改变状态', () => {
  const sim = createSimulation(defaultLayout());
  const next = defaultLayout();
  next.rotor = { diameter: 50, length: 200 };
  sim.apply({ t: 0, kind: 'setLayout', layout: next });
  assert.deepEqual(sim.layout().rotor, { diameter: 50, length: 200 });
  const bad = defaultLayout();
  bad.axes.x.stepsPerMm = 0;
  assert.throws(() => sim.apply({ t: 1, kind: 'setLayout', layout: bad }), /stepsPerMm/);
  assert.equal(sim.layout().axes.x.stepsPerMm, 20);
});

test('爪与传感器强制状态可操作', () => {
  const sim = createSimulation(defaultLayout());
  sim.apply({ t: 0, kind: 'setClaw', claw: 'right', grip: true });
  sim.apply({ t: 1, kind: 'forceSensor', sensor: 'rightDetect', mode: 'on' });
  const w = sim.world();
  assert.deepEqual(w.claws, { right: true, left: false });
  assert.equal(w.forced.rightDetect, 'on');
  assert.equal(w.forced.leftDetect, 'auto');
});

test('确定性：同一输入序列两次运行结果完全一致，时间不能倒退', () => {
  const run = () => {
    const s = createSimulation(defaultLayout());
    s.apply({ t: 5, kind: 'manualMove', axis: 'x', mm: 12.5 });
    s.apply({ t: 9, kind: 'axisSteps', axis: 'y1', steps: 321 });
    return s.world();
  };
  assert.deepEqual(run(), run());
  const s = createSimulation(defaultLayout());
  s.apply({ t: 5, kind: 'manualMove', axis: 'x', mm: 1 });
  assert.throws(() => s.apply({ t: 4, kind: 'manualMove', axis: 'x', mm: 1 }), /倒退/);
});
