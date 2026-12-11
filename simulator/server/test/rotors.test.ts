import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type Simulation } from '../src/core/simulation.ts';
import { defaultLayout, validateLayout, withDefaults, type Layout } from '../src/core/layout.ts';
import { outputBit, type OutputName } from '../src/core/io.ts';

const level = (sim: Simulation, n: OutputName) => (sim.outputs() >> outputBit(n)) & 1;
const rotorsAt = (sim: Simulation, station: string) =>
  sim.world().rotors.filter((r) => r.place.kind === 'station' && r.place.station === station);

/** 手动把爪放到 X 轴 mm 处并扫过去，返回某检测输出为 0 的步数（按 1 步一步走） */
function scanSteps(sim: Simulation, out: OutputName, axisY: 'y1' | 'y2', fromMm: number, toMm: number, yMm = 47) {
  sim.apply({ t: 0, kind: 'manualMove', axis: axisY, mm: yMm });
  const spm = sim.layout().axes.x.stepsPerMm;
  const from = Math.round(fromMm * spm);
  const to = Math.round(toMm * spm);
  let n = 0;
  for (let s = from; s !== to; s += Math.sign(to - from)) {
    sim.apply({ t: 0, kind: 'axisSteps', axis: 'x', steps: s });
    if (level(sim, out) === 0) n++;
  }
  return n;
}

function withRotor(station: 'pickup' | 'finish', tweak?: (l: Layout) => void) {
  const l = defaultLayout();
  tweak?.(l);
  const sim = createSimulation(l);
  sim.apply({ t: 0, kind: 'preset', name: station === 'pickup' ? 'pickupLoaded' : 'finishOccupied' });
  return sim;
}

test('右检测：已知尺寸转子（150mm）扫过时有效步数 = 150mm × 20 步/mm = 3000', () => {
  const sim = withRotor('pickup');
  assert.equal(scanSteps(sim, 'rightDetect', 'y1', 200, -60), 3000);
});

test('右检测：激光在爪右侧 30mm，等待位（X=180，Y1 在顶部）照不到取料位转子', () => {
  const sim = withRotor('pickup');
  sim.apply({ t: 0, kind: 'manualMove', axis: 'x', mm: 180 });
  assert.equal(level(sim, 'rightDetect'), 1);
});

test('右检测：爪下降到贴近转子（距离低于量程下限）时检测不到', () => {
  const sim = withRotor('pickup');
  sim.apply({ t: 0, kind: 'manualMove', axis: 'y1', mm: 100 }); // 低于转子顶面
  sim.apply({ t: 0, kind: 'manualMove', axis: 'x', mm: 0 });
  assert.equal(level(sim, 'rightDetect'), 1);
});

test('激光偏移与量程可配置：偏移改成 50mm 后有效步数不变但起点右移 20mm', () => {
  const sim = withRotor('pickup', (l) => { l.laser.offsetRight = 50; });
  sim.apply({ t: 0, kind: 'manualMove', axis: 'y1', mm: 47 });
  sim.apply({ t: 0, kind: 'manualMove', axis: 'x', mm: 124 }); // 激光在 74，仍在转子 [-75,75) 内
  assert.equal(level(sim, 'rightDetect'), 0);
  sim.apply({ t: 0, kind: 'manualMove', axis: 'x', mm: 126 }); // 激光在 76，越过端面
  assert.equal(level(sim, 'rightDetect'), 1);
  const narrow = withRotor('pickup', (l) => { l.laser.rangeMax = 10; });
  narrow.apply({ t: 0, kind: 'manualMove', axis: 'y1', mm: 47 });
  narrow.apply({ t: 0, kind: 'manualMove', axis: 'x', mm: 30 });
  assert.equal(level(narrow, 'rightDetect'), 1);
});

test('左检测按对称方式推算：Y2 爪左侧激光扫过成品位转子，同样 3000 步', () => {
  const sim = withRotor('finish');
  // Y2 世界位置 = X + 320，激光在其左侧 30mm（世界 X 更大）。成品位转子中心 1080
  assert.equal(scanSteps(sim, 'leftDetect', 'y2', 600, 900), 3000);
});

test('成品位传感器随转子存在回送 0，取走后回到 1', () => {
  const sim = createSimulation(defaultLayout());
  assert.equal(level(sim, 'finishSensor'), 1);
  sim.apply({ t: 0, kind: 'preset', name: 'finishOccupied' });
  assert.equal(level(sim, 'finishSensor'), 0);
  sim.apply({ t: 1, kind: 'takeFinished' });
  assert.equal(level(sim, 'finishSensor'), 1);
});

test('传感器可强制 ON / OFF / 自动，覆盖几何结果', () => {
  const sim = withRotor('finish');
  sim.apply({ t: 0, kind: 'forceSensor', sensor: 'finishSensor', mode: 'off' });
  assert.equal(level(sim, 'finishSensor'), 1);
  sim.apply({ t: 0, kind: 'forceSensor', sensor: 'finishSensor', mode: 'auto' });
  assert.equal(level(sim, 'finishSensor'), 0);
  sim.apply({ t: 0, kind: 'takeFinished' });
  sim.apply({ t: 0, kind: 'forceSensor', sensor: 'finishSensor', mode: 'on' });
  assert.equal(level(sim, 'finishSensor'), 0);
});

test('手动放料：取料位放一个转子；取料位已有转子时不再放并记录事件', () => {
  const sim = createSimulation(defaultLayout());
  sim.apply({ t: 5, kind: 'feed' });
  assert.equal(rotorsAt(sim, 'pickup').length, 1);
  sim.apply({ t: 6, kind: 'feed' });
  assert.equal(rotorsAt(sim, 'pickup').length, 1);
  assert.match(sim.world().events.at(-1)!.text, /取料位已有转子/);
});

test('定时放料：按间隔往取料位放；被爪取走后下一个周期继续放', () => {
  const sim = createSimulation(defaultLayout());
  sim.apply({ t: 0, kind: 'setFeeder', intervalMs: 1000 });
  sim.apply({ t: 999, kind: 'tick' });
  assert.equal(sim.world().rotors.length, 0);
  sim.apply({ t: 1000, kind: 'tick' });
  assert.equal(rotorsAt(sim, 'pickup').length, 1);
  sim.apply({ t: 2000, kind: 'tick' }); // 仍被占用，不叠放
  assert.equal(sim.world().rotors.length, 1);
  sim.apply({ t: 2000, kind: 'setFeeder', intervalMs: null });
  sim.apply({ t: 9000, kind: 'tick' });
  assert.equal(sim.world().rotors.length, 1);
});

test('成品位有转子时按延时取走；手动取走立即生效；关闭延时后不再自动取走', () => {
  const sim = createSimulation(defaultLayout());
  sim.apply({ t: 0, kind: 'setTakeAway', delayMs: 3000 });
  sim.apply({ t: 100, kind: 'preset', name: 'finishOccupied' });
  sim.apply({ t: 3099, kind: 'tick' });
  assert.equal(rotorsAt(sim, 'finish').length, 1);
  sim.apply({ t: 3100, kind: 'tick' });
  assert.equal(rotorsAt(sim, 'finish').length, 0);
  sim.apply({ t: 4000, kind: 'setTakeAway', delayMs: null });
  sim.apply({ t: 4000, kind: 'preset', name: 'finishOccupied' });
  sim.apply({ t: 99999, kind: 'tick' });
  assert.equal(rotorsAt(sim, 'finish').length, 1);
});

test('上下游机械手动作时间写入世界状态，供网页做动画', () => {
  const sim = createSimulation(defaultLayout());
  sim.apply({ t: 10, kind: 'feed' });
  assert.equal(sim.world().flow.upstreamAt, 10);
  sim.apply({ t: 20, kind: 'preset', name: 'finishOccupied' });
  sim.apply({ t: 30, kind: 'takeFinished' });
  assert.equal(sim.world().flow.downstreamAt, 30);
});

// 强制来料与虚拟加工设备共存的用例见 machine.test.ts

test('转子世界模型：挂在爪上的转子跟随爪位置，且不被激光当成地面转子检测', () => {
  const sim = createSimulation(defaultLayout());
  sim.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' });
  const id = sim.world().rotors[0]!.id;
  sim.attachRotorToClaw(id, 'right');
  sim.apply({ t: 0, kind: 'manualMove', axis: 'x', mm: 300 });
  sim.apply({ t: 0, kind: 'manualMove', axis: 'y1', mm: 60 });
  const r = sim.world().rotors[0]!;
  assert.deepEqual(r.place, { kind: 'claw', claw: 'right' });
  assert.equal(r.x, 300);
  assert.equal(r.topY, 60);
  assert.equal(level(sim, 'finishSensor'), 1);
  sim.apply({ t: 0, kind: 'manualMove', axis: 'x', mm: 0 });
  sim.apply({ t: 0, kind: 'manualMove', axis: 'y1', mm: 47 });
  assert.equal(level(sim, 'rightDetect'), 1); // 自己拿着的转子不算
  sim.placeRotorAtStation(id, 'finish');
  assert.equal(level(sim, 'finishSensor'), 0);
});

// ---- 左检测对称性（#10 故事 15）：与右检测同一套几何，镜像在爪的另一侧 ----
test('左检测与右检测对称：同样的转子，镜像位置得到同样的有效步数', () => {
  const l = defaultLayout();
  // 右爪激光光斑 = X - 30；左爪激光光斑 = X + 320 + 30。把两个光斑扫过同一个转子（中心 c）的同一段，步数应该一样
  const right = withRotor('finish');
  const left = withRotor('finish');
  const c = l.stations.finish;
  const r = scanSteps(right, 'rightDetect', 'y1', c - 300 + 30, c + 300 + 30, 47);
  const lf = scanSteps(left, 'leftDetect', 'y2', c - 300 - 350, c + 300 - 350, 47);
  assert.equal(r, 3000);
  assert.equal(lf, 3000);
});

test('左检测能看到的工位：成品位能；取料位够不着（光斑最小也在取料位转子右侧外）；加工位在设备里谁都看不到', () => {
  const l = defaultLayout();
  const atPickup = withRotor('pickup');
  // 左光斑 = X + 350，X 最小 -40 -> 310，远在取料位转子 [-75,75) 之外
  assert.equal(scanSteps(atPickup, 'leftDetect', 'y2', l.axes.x.minMm, l.axes.x.maxMm, 47), 0);
  // 同一个取料位转子右检测能看到（X 行程下限 -40 只够扫到光斑 -70，所以不足 3000 步）：差别只来自行程，不是公式
  const seen = scanSteps(withRotor('pickup'), 'rightDetect', 'y1', 200, l.axes.x.minMm, 47);
  assert.ok(seen > 2800 && seen < 3000, String(seen));
  // 成品位转子：右检测只能在 X 行程末端看到一部分（光斑 = X - 30 <= 1070），左检测完整扫过
  const atFinish = withRotor('finish');
  assert.equal(scanSteps(atFinish, 'rightDetect', 'y1', 900, l.axes.x.maxMm, 47), 1300); // 光斑 1005..1070 = 65mm × 20 步/mm
  // 加工位转子（在设备里）两个检测都看不到
  const inMachine = createSimulation(l);
  inMachine.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' });
  inMachine.placeRotorAtStation(inMachine.world().rotors[0]!.id, 'process');
  assert.equal(scanSteps(inMachine, 'rightDetect', 'y1', 600, 300, 47), 0);
  assert.equal(scanSteps(inMachine, 'leftDetect', 'y2', 400, 100, 47), 0);
});

test('左检测量程、爪高度与右检测一致：Y2 贴近转子（低于量程下限）看不到，抬高超出量程上限也看不到', () => {
  const sim = withRotor('finish');
  sim.apply({ t: 0, kind: 'manualMove', axis: 'x', mm: sim.layout().stations.finish - 350 });
  sim.apply({ t: 0, kind: 'manualMove', axis: 'y2', mm: 47 });
  assert.equal(level(sim, 'leftDetect'), 0);
  sim.apply({ t: 0, kind: 'manualMove', axis: 'y2', mm: 100 });
  assert.equal(level(sim, 'leftDetect'), 1);
  sim.apply({ t: 0, kind: 'manualMove', axis: 'y2', mm: 0 }); // 距离 = 50 + 30 = 80 <= 100 仍在量程
  assert.equal(level(sim, 'leftDetect'), 0);
  const narrow = withRotor('finish', (l) => { l.laser.rangeMax = 60; });
  narrow.apply({ t: 0, kind: 'manualMove', axis: 'x', mm: narrow.layout().stations.finish - 350 });
  narrow.apply({ t: 0, kind: 'manualMove', axis: 'y2', mm: 0 });
  assert.equal(level(narrow, 'leftDetect'), 1);
});

// ---- 光斑大小（#10 故事 14）----
test('光斑直径默认 0（点）：默认布局有 laser.spotDiameter = 0', () => {
  assert.equal(defaultLayout().laser.spotDiameter, 0);
});

test('光斑有直径：光斑边缘碰到转子端面就算检测到，有效步数增加一个光斑直径', () => {
  const sim = withRotor('pickup', (l) => { l.laser.spotDiameter = 10; });
  assert.equal(scanSteps(sim, 'rightDetect', 'y1', 200, -60), (150 + 10) * 20);
});

test('光斑直径对左检测同样生效，且为 0 时与点光斑结果相同', () => {
  const wide = withRotor('finish', (l) => { l.laser.spotDiameter = 6; });
  assert.equal(scanSteps(wide, 'leftDetect', 'y2', 600, 900), (150 + 6) * 20);
  const point = withRotor('finish', (l) => { l.laser.spotDiameter = 0; });
  assert.equal(scanSteps(point, 'leftDetect', 'y2', 600, 900), 3000);
});

test('光斑直径会让等待位原本照不到的取料位转子被照到（光斑够大时）', () => {
  const small = withRotor('pickup');
  small.apply({ t: 0, kind: 'manualMove', axis: 'x', mm: 180 });
  assert.equal(level(small, 'rightDetect'), 1); // 光斑中心 150，转子边缘 75
  const huge = withRotor('pickup', (l) => { l.laser.spotDiameter = 160; });
  huge.apply({ t: 0, kind: 'manualMove', axis: 'x', mm: 180 });
  assert.equal(level(huge, 'rightDetect'), 0); // 光斑 [70,230] 盖到转子 [-75,75)
});

test('布局校验：光斑直径不能为负；旧布局缺这个字段时补 0', () => {
  const l = defaultLayout();
  l.laser.spotDiameter = -1;
  assert.match(validateLayout(l).join(), /spotDiameter/);
  const old = defaultLayout();
  delete (old.laser as { spotDiameter?: number }).spotDiameter;
  assert.equal(validateLayout(old).length, 0);
  assert.equal(withDefaults(old).laser.spotDiameter, 0);
});
