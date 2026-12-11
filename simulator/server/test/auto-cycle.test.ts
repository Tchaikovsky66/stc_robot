// 未改动固件的一整轮自动循环（Seam 1）：合成固件字节流 + 模拟核心闭环。
// 序列取自固件源码与 stc_robot-notes/auto-cycle.md：归零 -> 等来料 -> 端面检测 -> 右爪搬到加工位 -> 加工握手
// -> 左爪取成品放到成品位 -> 下游机械手取走。验证 IO 时序、转子流转、零事故。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, type Simulation } from '../src/core/simulation.ts';
import { defaultLayout, type Layout } from '../src/core/layout.ts';
import { outputBit, type OutputName } from '../src/core/io.ts';
import { createFirmware, Stall, type SyntheticFirmware } from './support/synthetic-firmware.ts';

type Where = string;
/** 转子位置的简写：station:pickup / claw:right … */
const where = (sim: Simulation, id: number): Where => {
  const r = sim.world().rotors.find((x) => x.id === id);
  if (!r) return 'gone';
  return r.place.kind === 'station' ? r.place.station : `${r.place.claw}Claw`;
};

/** 跑 n 圈；等待来料超过 1 s 时由“操作员”点一次强制来料（返回强制次数）。记录每个转子经过的位置 */
function runCycles(layout: Layout, n: number, setup?: (sim: Simulation) => void, operator = true, onStage?: (page: number, fw: SyntheticFirmware) => void) {
  const sim = createSimulation(layout);
  const trail = new Map<number, Where[]>();
  const track = () => {
    for (const r of sim.world().rotors) {
      const w = where(sim, r.id);
      const t = trail.get(r.id) ?? [];
      if (t[t.length - 1] !== w) t.push(w);
      trail.set(r.id, t);
    }
    // 被取走的转子
    for (const [id, t] of trail) if (where(sim, id) === 'gone' && t[t.length - 1] !== 'taken') t.push('taken');
  };
  let forced = 0;
  const forcedAt: number[] = [];
  const atForce: { rightDetect: number; handshake: number[] }[] = [];
  const fw = createFirmware(sim, {
    onInput: track,
    onStage,
    onWaitIncoming(elapsed, f) {
      if (operator && elapsed >= 1000 && forcedAt[forcedAt.length - 1] !== f.cycle) {
        forcedAt.push(f.cycle);
        f.apply({ kind: 'forceIncoming' });
        const lv = (n: OutputName) => (sim.outputs() >> outputBit(n)) & 1;
        atForce.push({ rightDetect: lv('rightDetect'), handshake: [lv('machineHasRotor'), lv('machineFault'), lv('machineHome')] });
        forced++;
      }
    },
  });
  setup?.(sim);
  sim.apply({ t: 0, kind: 'setTakeAway', delayMs: 800 });
  fw.startup();
  const branches: string[] = [];
  let stalled: Stall | null = null;
  try {
    for (let i = 0; i < n; i++) {
      branches.push(fw.runCycle());
      if (i === 0) fw.apply({ kind: 'feed' }); // 上游机械手又放了第二个转子
    }
  } catch (e) {
    if (!(e instanceof Stall)) throw e;
    stalled = e;
  }
  return { sim, fw, trail, branches, forced, forcedAt, atForce, stalled };
}
const names = (fw: SyntheticFirmware) => fw.pinWrites.map((w) => `${w.pin}=${w.level}`);

test('两圈自动循环：首圈走空设备分支，次圈换料；转子 取料位 -> 右爪 -> 加工位 -> 左爪 -> 成品位 -> 取走，零事故', () => {
  const { sim, fw, trail, branches } = runCycles(defaultLayout(), 2, (s) => s.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' }));
  fw.idle(2000); // 成品位转子被下游机械手延时取走
  assert.deepEqual(sim.world().accidents, [], sim.world().accidents.map((a) => a.text).join('；'));
  assert.deepEqual(branches, ['B', 'A']);
  assert.deepEqual(trail.get(1), ['pickup', 'rightClaw', 'process', 'leftClaw', 'finish', 'taken']);
  assert.deepEqual(trail.get(2), ['pickup', 'rightClaw', 'process']);
  // 两个转子，机床里还留着第二个正在加工
  assert.equal(sim.world().machine.hasRotor, true);
});

test('IO 时序：爪与握手脉冲的先后顺序与宽度', () => {
  const { fw } = runCycles(defaultLayout(), 2, (s) => s.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' }));
  assert.deepEqual(names(fw), [
    // 启动：`通知加工设备复位`（急停信号，20ms 低脉冲），两爪放开（引脚本来就是 0，固件仍会写）
    'machineEstop=0', 'machineEstop=1', 'clawRight=0', 'clawLeft=0',
    // 第 1 圈（加工设备空）：端面检测后右爪抓取、加工位放下、启动
    'clawRight=1', 'clawRight=0', 'machineStart=0', 'machineStart=1',
    // 第 2 圈（换料）：右爪抓取；左爪在加工位取成品；右爪放待加工转子；启动；左爪在成品位放下
    'clawRight=1', 'clawLeft=1', 'clawRight=0', 'machineStart=0', 'machineStart=1', 'clawLeft=0',
  ]);
  const at = (pin: string, level: number, nth = 0) => fw.pinWrites.filter((w) => w.pin === pin && w.level === level)[nth]!.t;
  // 握手脉冲宽度 20 ms
  assert.ok(Math.abs(at('machineStart', 1) - at('machineStart', 0) - 20) < 1);
  assert.ok(Math.abs(at('machineEstop', 1) - at('machineEstop', 0) - 20) < 1);
  // 抓取后固件等 500 ms 才动：右爪抓取 -> 下一次写引脚之间至少 500 ms
  const w = fw.pinWrites;
  for (let i = 0; i < w.length - 1; i++) {
    if (w[i]!.pin.startsWith('claw')) assert.ok(w[i + 1]!.t - w[i]!.t >= 500, `${w[i]!.pin} 后 500ms 内不应有动作`);
  }
});

test('归零与运行前复位后：X 到等待位、Y 在工作零位，坐标与布局一致（固件退让 10mm 后才算 0）', () => {
  const sim = createSimulation(defaultLayout());
  const fw = createFirmware(sim);
  fw.startup();
  const w = sim.world();
  assert.equal(w.axes.x.mm, defaultLayout().waitX);
  assert.equal(w.axes.y1.mm, 0);
  assert.equal(w.axes.y2.mm, 0);
  assert.deepEqual(w.accidents, []);
});

test('已知偏差：「等待加工完成」第二个出口在加工中就放行（有转子 && 原位置=1 && 无异常），第 2 圈不等加工完成', () => {
  let machine: { state: string; remainingMs: number } | null = null;
  const { sim } = runCycles(defaultLayout(), 2, (s) => s.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' }), true, (page, fw) => {
    if (page === 31) machine = fw.sim.world().machine; // 左爪下去取成品的那一刻
  });
  assert.equal(machine!.state, 'processing');
  assert.ok(machine!.remainingMs > 0);
  assert.deepEqual(sim.world().accidents, []); // 仿真里没有后果，真机上取走的是未加工完的转子
});

test('等待位激光照不到取料位：触发条件是 等待位X - 激光偏移 离取料位转子中心 >= 转子半长', () => {
  const l = defaultLayout();
  const spot = l.waitX - l.laser.offsetRight - l.stations.pickup;
  assert.ok(spot >= l.rotor.length / 2, `激光光斑 ${spot}mm 在转子半长 ${l.rotor.length / 2}mm 之外`); // 180-30-0=150 >= 75
  const sim = createSimulation(l);
  sim.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' });
  sim.apply({ t: 1, kind: 'manualMove', axis: 'x', mm: l.waitX });
  assert.equal((sim.outputs() >> outputBit('rightDetect')) & 1, 1, '右检测在等待位看不到取料位转子（1 = 未触发）');
  // 条件反过来：等待位离取料位足够近（光斑落入转子范围）就能看到
  sim.apply({ t: 2, kind: 'manualMove', axis: 'x', mm: l.laser.offsetRight + l.rotor.length / 2 - 5 });
  assert.equal((sim.outputs() >> outputBit('rightDetect')) & 1, 0);
});

test('等待来料卡住：加工设备有转子时后门不放行，右检测又照不到取料位，整个循环停在 20 页', () => {
  const r = runCycles(defaultLayout(), 2, (s) => s.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' }), false);
  assert.ok(r.stalled, '第 2 圈应该卡住');
  assert.equal(r.stalled!.stage, '等待来料');
  assert.deepEqual(r.branches, ['B']);
  assert.equal(r.fw.stages.at(-1)!.page, 20);
  assert.equal(where(r.sim, 2), 'pickup'); // 转子 2 就在取料位，只是激光够不着
  assert.deepEqual(r.sim.world().accidents, []);
});

test('强制来料后继续：右检测被强制有效（不靠 P2.x 后门），到 X 开始移动即释放，循环完整走完，每圈只需点一次', () => {
  const r = runCycles(defaultLayout(), 2, (s) => s.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' }));
  assert.equal(r.stalled, null);
  assert.deepEqual(r.forcedAt, [2]); // 第 1 圈由“空设备 0/0/0”自动放行，只有第 2 圈需要强制
  assert.equal(r.forced, 1);
  assert.deepEqual(r.atForce, [{ rightDetect: 0, handshake: [1, 0, 1] }]); // 右检测被强制；握手是设备真实状态（加工中），不是 0/0/0
  assert.deepEqual(r.branches, ['B', 'A']);
  assert.equal(r.sim.world().flow.forceIncomingUntil, null); // 端面检测开始移动 X 后已释放
  assert.deepEqual(r.sim.world().accidents, []);
});

test('首圈后门：空闲且空的加工设备输出 P2.0/P2.1/P2.2 = 0/0/0，等待来料不等右检测直接放行', () => {
  const sim = createSimulation(defaultLayout());
  const hs = () => ['machineHasRotor', 'machineFault', 'machineHome'].map((n) => (sim.outputs() >> outputBit(n as OutputName)) & 1);
  assert.deepEqual(hs(), [0, 0, 0]);
  // 取料位没有转子：固件一进 20 页就放行，端面检测什么也扫不到，右爪空夹
  const r = runCycles(defaultLayout(), 1);
  const p20 = r.fw.stages.find((s) => s.page === 20)!;
  const p21 = r.fw.stages.find((s) => s.page === 21)!;
  assert.ok(p21.t - p20.t < 100, `等待来料应立即放行，实际 ${p21.t - p20.t} ms`);
  assert.deepEqual(r.sim.world().accidents.map((a) => a.kind), ['emptyGrip']);
});
