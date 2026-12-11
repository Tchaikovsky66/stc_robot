// 虚拟加工设备（#8）：握手、状态机、异常、急停，以及与强制来料、IO 强制、网页急停的配合。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, FORCE_INCOMING_MAX_MS, type Simulation } from '../src/core/simulation.ts';
import { defaultLayout, validateLayout, withDefaults, type Layout } from '../src/core/layout.ts';
import { encode } from '../src/core/protocol.ts';
import { inputBit, outputBit, type InputName, type OutputName } from '../src/core/io.ts';

const level = (sim: Simulation, n: OutputName) => (sim.outputs() >> outputBit(n)) & 1;
const hand = (sim: Simulation) => (['machineHasRotor', 'machineFault', 'machineHome'] as const).map((n) => level(sim, n));
const IDLE = 0b1100; // 握手信号空闲 = 1，爪释放

/** 模拟单片机发一个 20ms 低脉冲：t 时拉低，t+20 拉高（桥接板边沿事件） */
function pulse(sim: Simulation, name: InputName, t: number) {
  const bit = 1 << inputBit(name);
  sim.apply({ t, kind: 'upstream', bytes: encode({ type: 'edge', tUs: t * 1000, inputs: IDLE & ~bit, changed: bit }) });
  sim.apply({ t: t + 20, kind: 'upstream', bytes: encode({ type: 'edge', tUs: (t + 20) * 1000, inputs: IDLE, changed: bit }) });
}
const withMachine = (tweak?: (l: Layout) => void) => {
  const l = defaultLayout();
  tweak?.(l);
  return createSimulation(l);
};
const m = (sim: Simulation) => sim.world().machine;

test('空闲且无转子：原位 0（有效），握手三路按固件极性读出 [有无转子 0, 异常 0, 原位 0]', () => {
  const sim = withMachine();
  assert.equal(m(sim).state, 'idle');
  assert.deepEqual(hand(sim), [0, 0, 0]);
});

test('收到启动低脉冲后加工：原位变 1（离开原位），网页状态与剩余时间递减，到时完成并回原位', () => {
  const sim = withMachine((l) => { l.machine.processMs = 3000; });
  pulse(sim, 'machineStart', 1000);
  assert.equal(m(sim).state, 'processing');
  assert.equal(level(sim, 'machineHome'), 1);
  sim.apply({ t: 2020, kind: 'tick' });
  assert.equal(m(sim).remainingMs, 3000 - (2020 - 1000));
  sim.apply({ t: 3999, kind: 'tick' });
  assert.equal(m(sim).state, 'processing');
  sim.apply({ t: 4000, kind: 'tick' });
  assert.equal(m(sim).state, 'done');
  assert.equal(m(sim).remainingMs, 0);
  assert.equal(level(sim, 'machineHome'), 0);
});

test('加工时长可配置，改布局不影响正在进行的加工', () => {
  const sim = withMachine((l) => { l.machine.processMs = 1000; });
  pulse(sim, 'machineStart', 0);
  const l = sim.layout(); l.machine.processMs = 9000;
  sim.apply({ t: 100, kind: 'setLayout', layout: l });
  sim.apply({ t: 1000, kind: 'tick' });
  assert.equal(m(sim).state, 'done');
});

test('加工中再来启动脉冲被忽略（不重新计时）', () => {
  const sim = withMachine((l) => { l.machine.processMs = 3000; });
  pulse(sim, 'machineStart', 0);
  pulse(sim, 'machineStart', 1000);
  sim.apply({ t: 3000, kind: 'tick' });
  assert.equal(m(sim).state, 'done');
});

test('加工位转子出现/消失，有无转子信号随之变化，世界状态也报告', () => {
  const sim = withMachine();
  sim.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' });
  const id = sim.world().rotors[0]!.id;
  assert.equal(sim.placeRotorAtStation(id, 'process'), true);
  assert.equal(level(sim, 'machineHasRotor'), 1);
  assert.equal(m(sim).hasRotor, true);
  sim.apply({ t: 1, kind: 'preset', name: 'empty' });
  assert.equal(level(sim, 'machineHasRotor'), 0);
  assert.equal(m(sim).hasRotor, false);
});

test('极性是布局选项：有无转子改成低有效后电平取反（规格里的全 0 有效规则）', () => {
  const sim = withMachine((l) => { l.machine.hasRotorActiveLevel = 0; });
  assert.equal(level(sim, 'machineHasRotor'), 1);
  sim.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' });
  sim.placeRotorAtStation(sim.world().rotors[0]!.id, 'process');
  assert.equal(level(sim, 'machineHasRotor'), 0);
});

test('默认极性让未改固件的 运行1 判断正确：满机 = P2.0=1 且 P2.1=0；空机 = P2.0=0', () => {
  const sim = withMachine();
  sim.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' });
  sim.placeRotorAtStation(sim.world().rotors[0]!.id, 'process');
  // position.c:576 `加工设备有无工件 && !加工设备异常`
  assert.equal(level(sim, 'machineHasRotor') === 1 && level(sim, 'machineFault') === 0, true);
  sim.apply({ t: 1, kind: 'preset', name: 'empty' });
  assert.equal(level(sim, 'machineHasRotor') === 1 && level(sim, 'machineFault') === 0, false);
});

test('急停：加工中收到急停脉冲立即中止并回原位，转子留在设备内，之后不会自行完成', () => {
  const sim = withMachine((l) => { l.machine.processMs = 3000; });
  sim.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' });
  sim.placeRotorAtStation(sim.world().rotors[0]!.id, 'process');
  pulse(sim, 'machineStart', 100);
  sim.apply({ t: 500, kind: 'tick' });
  pulse(sim, 'machineEstop', 600);
  assert.equal(m(sim).state, 'estop');
  assert.equal(m(sim).remainingMs, 0);
  assert.equal(level(sim, 'machineHome'), 0);
  assert.equal(level(sim, 'machineHasRotor'), 1);
  assert.equal(m(sim).hasRotor, true);
  sim.apply({ t: 9000, kind: 'tick' });
  assert.equal(m(sim).state, 'estop');
  // 急停之后还能再次启动
  pulse(sim, 'machineStart', 9100);
  assert.equal(m(sim).state, 'processing');
});

test('注入异常：加工中注入则卡在加工途中（不在原位、不再计时），异常信号有效；清除后回原位空闲', () => {
  const sim = withMachine((l) => { l.machine.processMs = 3000; });
  pulse(sim, 'machineStart', 0);
  sim.apply({ t: 1000, kind: 'injectFault' });
  assert.equal(m(sim).state, 'fault');
  assert.equal(level(sim, 'machineFault'), 1); // 原生极性：异常 = 1
  assert.equal(level(sim, 'machineHome'), 1);
  sim.apply({ t: 9000, kind: 'tick' });
  assert.equal(m(sim).state, 'fault');
  pulse(sim, 'machineStart', 9100); // 异常中不接受启动
  assert.equal(m(sim).state, 'fault');
  sim.apply({ t: 9300, kind: 'clearFault' });
  assert.equal(m(sim).state, 'idle');
  assert.deepEqual(hand(sim), [0, 0, 0]);
});

test('空闲时注入异常：仍在原位；急停脉冲同样清除异常', () => {
  const sim = withMachine();
  sim.apply({ t: 0, kind: 'injectFault' });
  assert.deepEqual(hand(sim), [0, 1, 0]);
  pulse(sim, 'machineEstop', 100);
  assert.equal(m(sim).state, 'estop');
  assert.equal(level(sim, 'machineFault'), 0);
});

test('强制来料：把右检测强制为有效（0），握手三路仍是设备真实状态，不触发固件后门', () => {
  const sim = withMachine((l) => { l.machine.processMs = 5000; });
  sim.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' });
  sim.placeRotorAtStation(sim.world().rotors[0]!.id, 'process');
  pulse(sim, 'machineStart', 100); // 加工中：有转子 1、异常 0、原位 1
  assert.equal(level(sim, 'rightDetect'), 1); // 激光照不到
  sim.apply({ t: 1000, kind: 'forceIncoming' });
  assert.equal(level(sim, 'rightDetect'), 0);
  assert.deepEqual(hand(sim), [1, 0, 1]);
  assert.notEqual(sim.world().flow.forceIncomingUntil, null);
  assert.equal(m(sim).state, 'processing'); // 只改右检测，不改设备状态
});

const forceCase = () => {
  const sim = withMachine();
  sim.apply({ t: 0, kind: 'axisSteps', axis: 'x', steps: 3600 }); // 等待位 180 mm
  sim.apply({ t: 10, kind: 'forceIncoming' });
  return sim;
};

test('强制来料保持到 X 轴下一次开始移动，然后回到自动', () => {
  const sim = forceCase();
  sim.apply({ t: 5000, kind: 'tick' }); // 时间流逝但 X 没动：仍保持
  assert.equal(level(sim, 'rightDetect'), 0);
  sim.apply({ t: 5010, kind: 'axisSteps', axis: 'y1', steps: 940 }); // 只有 Y1 动：仍保持
  assert.equal(level(sim, 'rightDetect'), 0);
  sim.apply({ t: 5020, kind: 'axisSteps', axis: 'x', steps: 3598 }); // X 开始动
  assert.equal(level(sim, 'rightDetect'), 1);
  assert.equal(sim.world().flow.forceIncomingUntil, null);
});

test('强制来料有时限：X 一直不动也会在超时后释放', () => {
  const sim = forceCase();
  sim.apply({ t: 10 + FORCE_INCOMING_MAX_MS - 1, kind: 'tick' });
  assert.equal(level(sim, 'rightDetect'), 0);
  sim.apply({ t: 10 + FORCE_INCOMING_MAX_MS, kind: 'tick' });
  assert.equal(level(sim, 'rightDetect'), 1);
});

test('强制来料盖过右检测的 IO 强制 OFF；释放后回到 IO 强制状态', () => {
  const sim = withMachine();
  sim.apply({ t: 0, kind: 'forceSensor', sensor: 'rightDetect', mode: 'off' });
  sim.apply({ t: 1, kind: 'forceIncoming' });
  assert.equal(level(sim, 'rightDetect'), 0);
  sim.apply({ t: 2, kind: 'axisSteps', axis: 'x', steps: 2 });
  assert.equal(level(sim, 'rightDetect'), 1);
});

test('三路握手信号可在 IO 面板强制：ON = 有效，OFF = 无效，auto 恢复', () => {
  const sim = withMachine();
  sim.apply({ t: 0, kind: 'forceSensor', sensor: 'machineHome', mode: 'off' });
  assert.equal(level(sim, 'machineHome'), 1);
  sim.apply({ t: 0, kind: 'forceSensor', sensor: 'machineHasRotor', mode: 'on' }); // 有效极性按布局：原生 = 1
  assert.equal(level(sim, 'machineHasRotor'), 1);
  sim.apply({ t: 0, kind: 'forceSensor', sensor: 'machineFault', mode: 'on' });
  assert.equal(level(sim, 'machineFault'), 1);
  assert.equal(sim.world().forced.machineHome, 'off');
  sim.apply({ t: 0, kind: 'forceSensor', sensor: 'machineHome', mode: 'auto' });
  assert.equal(level(sim, 'machineHome'), 0);
  // 强制只改电平，不改设备状态
  assert.equal(m(sim).state, 'idle');
});

test('网页急停：按下拉低单片机急停输入（0 有效），再按松开', () => {
  const sim = withMachine();
  assert.equal(level(sim, 'estop'), 1);
  sim.apply({ t: 0, kind: 'setEstop', pressed: true });
  assert.equal(level(sim, 'estop'), 0);
  assert.equal(sim.world().estopPressed, true);
  assert.equal(sim.world().io.find((e) => e.name === 'estop')!.level, 0);
  sim.apply({ t: 1, kind: 'setEstop', pressed: false });
  assert.equal(level(sim, 'estop'), 1);
});

test('链路断开后脉冲检测从空闲重新开始；断线中不会误触发', () => {
  const sim = withMachine();
  sim.apply({ t: 0, kind: 'link', up: true });
  sim.apply({ t: 1, kind: 'upstream', bytes: encode({ type: 'edge', tUs: 1000, inputs: IDLE & ~(1 << 3), changed: 1 << 3 }) });
  assert.equal(m(sim).state, 'processing');
  sim.apply({ t: 2, kind: 'link', up: false });
  sim.apply({ t: 3, kind: 'link', up: true });
  sim.apply({ t: 4, kind: 'upstream', bytes: encode({ type: 'snapshot', tUs: 4000, x: 0, y1: 0, y2: 0, inputs: IDLE, outputs: 0 }) });
  assert.equal(m(sim).state, 'processing');
});

test('快照里的低电平也能触发（边沿事件丢了也不漏），同一低电平不重复触发', () => {
  const sim = withMachine((l) => { l.machine.processMs = 100; });
  const snap = (t: number, inputs: number) => sim.apply({ t, kind: 'upstream', bytes: encode({ type: 'snapshot', tUs: t * 1000, x: 0, y1: 0, y2: 0, inputs, outputs: 0 }) });
  snap(10, IDLE);
  snap(20, IDLE & ~(1 << 3));
  assert.equal(m(sim).state, 'processing');
  sim.apply({ t: 200, kind: 'tick' });
  assert.equal(m(sim).state, 'done');
  snap(210, IDLE & ~(1 << 3)); // 仍是低电平，不是新边沿
  assert.equal(m(sim).state, 'done');
});

test('setMachine 恢复设备状态（录制起点补录），之后与从头运行等价', () => {
  const live = withMachine((l) => { l.machine.processMs = 3000; });
  pulse(live, 'machineStart', 100);
  live.apply({ t: 1000, kind: 'tick' });
  const copy = withMachine((l) => { l.machine.processMs = 3000; });
  copy.apply({ t: 1000, kind: 'setMachine', machine: live.world().machine });
  assert.equal(JSON.stringify(copy.world().machine), JSON.stringify(live.world().machine));
  live.apply({ t: 4200, kind: 'tick' });
  copy.apply({ t: 4200, kind: 'tick' });
  assert.equal(copy.world().machine.state, 'done');
});

test('旧布局（无 machine 字段）补默认值；极性与时长校验', () => {
  const old = defaultLayout() as Partial<Layout>;
  delete old.machine;
  assert.deepEqual(validateLayout(old), []);
  assert.deepEqual(withDefaults(old as Layout).machine, defaultLayout().machine);
  const bad = defaultLayout();
  bad.machine.hasRotorActiveLevel = 2 as 0;
  bad.machine.processMs = 0;
  assert.equal(validateLayout(bad).length, 2);
});

test('录制与回放：握手、异常、网页急停都是核心输入，同一录制重放结果完全相同', async () => {
  const { createRecorder, parseRecording } = await import('../src/recording.ts');
  const live = withMachine((l) => { l.machine.processMs = 2000; });
  const rec = createRecorder(live.layout());
  const feed = (i: Parameters<Simulation['apply']>[0]) => { live.apply(i); rec.append(i); };
  const edge = (t: number, inputs: number, changed: number) => feed({ t, kind: 'upstream', bytes: encode({ type: 'edge', tUs: t * 1000, inputs, changed }) });
  feed({ t: 0, kind: 'preset', name: 'pickupLoaded' });
  edge(100, IDLE & ~(1 << 3), 1 << 3); edge(120, IDLE, 1 << 3); // 启动脉冲
  feed({ t: 500, kind: 'tick' });
  feed({ t: 600, kind: 'injectFault' });
  feed({ t: 700, kind: 'setEstop', pressed: true });
  edge(800, IDLE & ~(1 << 2), 1 << 2); edge(820, IDLE, 1 << 2); // 急停脉冲
  feed({ t: 900, kind: 'clearFault' });
  const replay = createSimulation(live.layout());
  for (const i of parseRecording(rec.text()).inputs) replay.apply(i);
  assert.equal(JSON.stringify(replay.world()), JSON.stringify(live.world()));
  assert.equal(replay.outputs(), live.outputs());
  assert.equal(replay.world().machine.state, 'estop');
});

test('断线安全电平按信号逐位给出：默认极性下 P2.0/P2.1 未触发 = 0，P2.2 未触发（不在原位）= 1，其余 = 1', () => {
  const sim = withMachine();
  const safe = sim.safeOutputs();
  const bit = (n: OutputName) => (safe >> outputBit(n)) & 1;
  assert.deepEqual(['machineHasRotor', 'machineFault', 'machineHome'].map((n) => bit(n as OutputName)), [0, 0, 1]);
  assert.equal(safe, 0x0e7f);
  // 不是 0/0/0 后门：安全态下固件不会被“模拟下一步”放行
  assert.notDeepEqual([bit('machineHasRotor'), bit('machineFault'), bit('machineHome')], [0, 0, 0]);
});

test('安全电平跟随布局极性：有无转子、异常改成低有效后，未触发 = 1', () => {
  const sim = withMachine((l) => { l.machine.hasRotorActiveLevel = 0; l.machine.faultActiveLevel = 0; });
  assert.equal(sim.safeOutputs(), 0x0fff);
});

test('世界状态里每路 IO 带有效电平与是否有效，面板据此一致显示', () => {
  const sim = withMachine();
  const io = (n: string) => sim.world().io.find((e) => e.name === n)!;
  // 空闲空设备：P2.0 = 0（高有效 -> 无效），P2.2 = 0（低有效 -> 有效）
  assert.deepEqual([io('machineHasRotor').activeLevel, io('machineHasRotor').active], [1, false]);
  assert.deepEqual([io('machineHome').activeLevel, io('machineHome').active], [0, true]);
  assert.deepEqual([io('rightDetect').activeLevel, io('rightDetect').active], [0, false]);
  assert.deepEqual([io('clawRight').activeLevel, io('clawRight').active], [1, null]); // 尚未收到桥接板数据
});
