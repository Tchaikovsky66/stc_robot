// 模拟核心（Seam 1）：纯逻辑，不依赖串口、网络、系统时钟。时间只来自输入里的 t（毫秒）。
import { type AxisName, type Layout, validateLayout, withDefaults } from './layout.ts';
import { createDecoder, type BridgeMessage } from './protocol.ts';
import { createRotorStore, laserReading, rotorGeometry, clawWorldX, type ClawName, type RotorPlace, type RotorState, type StationName } from './rotors.ts';
import { createMotionTracker, type MotionView } from './motion.ts';
import { createMachine, type MachineView } from './machine.ts';
import { createScreenListener, type ScreenState } from './screen.ts';
import { INPUTS, OUTPUTS, SAFE_OUTPUTS, inputBit, outputActiveLevel, outputBit, safeOutputs, type InputName, type OutputName } from './io.ts';

export type { ClawName, RotorState, StationName } from './rotors.ts';
export type Preset = 'empty' | 'pickupLoaded' | 'finishOccupied' | 'pickupAndFinish';
/**
 * 强制来料：把右检测强制为有效（0），让固件在“等待来料”继续往下走。保持到 X 轴下一次开始移动
 * （固件进入端面检测后右检测归还给几何），或超过这个时限（X 一直不动时兜底），先到者为准。
 */
export const FORCE_INCOMING_MAX_MS = 10000;
/** 可强制 ON/OFF/自动 的信号：全部 12 路回送输出（四个限位、检测、成品位、握手、急停输入、防撞传感器） */
export type SensorName = OutputName;
const SENSOR_NAMES: SensorName[] = OUTPUTS.map((o) => o.name);
export type ForceMode = 'auto' | 'on' | 'off';

export type SimInput = { t: number } & (
  | { kind: 'manualMove'; axis: AxisName; mm: number }
  | { kind: 'axisSteps'; axis: AxisName; steps: number }
  | { kind: 'setClaw'; claw: ClawName; grip: boolean }
  | { kind: 'forceSensor'; sensor: SensorName; mode: ForceMode }
  | { kind: 'setLayout'; layout: Layout }
  | { kind: 'upstream'; bytes: Uint8Array } // 桥接板上行字节流（可任意切分）
  | { kind: 'link'; up: boolean } // 串口链路状态（由传输层报告）
  | { kind: 'tick' } // 仅推进时间（定时放料、延时取走）
  | { kind: 'feed' } // 上游机械手往取料位放一个转子
  | { kind: 'setFeeder'; intervalMs: number | null } // 定时放料；null 关闭
  | { kind: 'takeFinished' } // 下游机械手立即取走成品位转子
  | { kind: 'setTakeAway'; delayMs: number | null } // 成品位有转子后延时取走；null 关闭
  | { kind: 'injectFault' } // 虚拟加工设备：注入异常
  | { kind: 'clearFault' }
  | { kind: 'setEstop'; pressed: boolean } // 网页急停：true = 拉低单片机急停输入（锁定，直到再次松开）
  | { kind: 'setMachine'; machine: MachineView } // 整体恢复加工设备状态（录制起点补录）
  | { kind: 'forceIncoming' } // 等待来料时强制继续
  | { kind: 'setRotors'; rotors: { id: number; place: RotorPlace; since: number }[] } // 整体恢复转子（录制起点补录）
  | { kind: 'preset'; name: Preset } // 预置场景，用于独立验收传感器
);

export interface AxisState { steps: number; mm: number }

export interface EdgeRecord { tUs: number; name: InputName; level: 0 | 1 }
/** activeLevel：该信号“有效”时的电平；active：当前是否有效（电平未知时 null） */
export interface IoEntry { name: string; pin: string; label: string; dir: 'in' | 'out'; level: 0 | 1 | null; activeLevel: 0 | 1; active: boolean | null }
export interface BridgeState {
  link: boolean;
  lastSnapshotT: number | null; // 最近一帧快照到达时的核心时间 ms
  snapshots: number;
  crcErrors: number;
  droppedBytes: number;
  screenBytes: number;
  edges: EdgeRecord[]; // 最近的输入边沿（微秒时间戳，已展开 32 位回绕）
}

const CLAW_LABEL = { right: '右爪', left: '左爪' } as const;
const STATION_LABEL = { pickup: '取料位', process: '加工位', finish: '成品位' } as const;
const EDGE_LOG = 50;
const EVENT_LOG = 50;

export type AccidentKind =
  | 'collision' // X 移动时升降轴未回顶部
  | 'overTravel' // 轴超出行程
  | 'antiCollision' // X 越过防撞传感器
  | 'emptyGrip' // 空夹
  | 'dropped' // 掉料
  | 'doublePlace' // 重复放料
  | 'misaligned'; // 抓偏
/** 机械事故：world 为事故发生处的世界坐标（X 向左为正、Y 向下为正，mm），供正视图标红定位 */
export interface Accident { id: number; t: number; kind: AccidentKind; text: string; world: { x: number; y: number } }

/** 带时间戳的事件日志；kind=accident 表示机械事故（网页标红）。 */
export interface SimEvent { t: number; kind: 'info' | 'accident'; text: string }
export interface FlowState {
  upstreamAt: number | null; // 最近一次上游机械手放料的核心时间 ms
  downstreamAt: number | null; // 最近一次下游机械手取走
  feederIntervalMs: number | null;
  takeAwayDelayMs: number | null;
  forceIncomingUntil: number | null;
}

export interface MachineWorld extends MachineView {
  /** 加工设备里是否有转子（= 加工位工位上有转子） */
  hasRotor: boolean;
  processMs: number;
}

export interface WorldState {
  machine: MachineWorld;
  /** 网页急停是否按下（单片机急停输入被拉低） */
  estopPressed: boolean;
  rotors: RotorState[];
  accidents: Accident[];
  /** 虚拟防撞传感器状态（true = 已触发）；同时驱动回送输出 P3.7（固件暂不读） */
  antiCollision: boolean;
  events: SimEvent[];
  flow: FlowState;
  t: number;
  axes: Record<AxisName, AxisState>;
  claws: Record<ClawName, boolean>;
  forced: Record<SensorName, ForceMode>;
  bridge: BridgeState;
  screen: ScreenState;
  io: IoEntry[];
  motion: MotionView;
}

export interface Simulation {
  apply(input: SimInput): void;
  /** 回送输出电平位图（位定义见 io.ts；有效电平按信号，默认除有无转子/异常外 0 有效） */
  outputs(): number;
  /** 断线超时后桥接板各路回送输出要回到的电平（每路“未触发”），随布局极性变化 */
  safeOutputs(): number;
  world(): WorldState;
  layout(): Layout;
  /** 转子世界模型入口，供爪搬运逻辑使用 */
  attachRotorToClaw(id: number, claw: ClawName): void;
  placeRotorAtStation(id: number, station: StationName): boolean;
}

export function createSimulation(initial: Layout): Simulation {
  let layout = withDefaults(initial);
  let t = 0;
  const steps: Record<AxisName, number> = { x: 0, y1: 0, y2: 0 };
  const claws: Record<ClawName, boolean> = { right: false, left: false };
  const forced = Object.fromEntries(SENSOR_NAMES.map((n) => [n, 'auto'])) as Record<SensorName, ForceMode>;
  const machine = createMachine();
  let estopPressed = false;

  const mmOf = (axis: AxisName) => layout.startMm[axis] + steps[axis] / layout.axes[axis].stepsPerMm;
  const stepsOf = (axis: AxisName, mm: number) => Math.round((mm - layout.startMm[axis]) * layout.axes[axis].stepsPerMm);
  const clampSteps = (axis: AxisName, s: number) => {
    const c = layout.axes[axis];
    return Math.min(Math.max(s, stepsOf(axis, c.minMm)), stepsOf(axis, c.maxMm));
  };

  const rotorStore = createRotorStore();
  const events: SimEvent[] = [];
  const log = (text: string, kind: SimEvent['kind'] = 'info') => { events.push({ t, kind, text }); if (events.length > EVENT_LOG) events.shift(); };
  const accidents: Accident[] = [];
  let nextAccidentId = 1;
  const accident = (kind: AccidentKind, text: string, world: { x: number; y: number }) => {
    accidents.push({ id: nextAccidentId++, t, kind, text, world });
    if (accidents.length > EVENT_LOG) accidents.shift();
    log(`事故：${text}`, 'accident');
  };
  const clawPos = (c: ClawName) => {
    const mm = mmAll();
    return { x: clawWorldX(layout, c, mm.x), y: mm[c === 'right' ? 'y1' : 'y2'] };
  };
  const heldBy = (c: ClawName) => rotorStore.list().find((r) => r.place.kind === 'claw' && r.place.claw === c)?.id ?? null;
  const stationDepth = (s: StationName) => (s === 'process' ? layout.drops.process : layout.drops.end);
  /** 爪状态变化（手动或桥接板输入）；只在电平翻转时处理抓放 */
  const setClawState = (c: ClawName, grip: boolean) => {
    if (claws[c] === grip) return;
    claws[c] = grip;
    const p = clawPos(c);
    const tol = layout.clawTolerance;
    if (grip) {
      const near = rotorStates().find((r) => r.place.kind === 'station'
        && Math.abs(p.y - r.topY) <= tol.depth && Math.abs(p.x - r.x) <= layout.rotor.length / 2);
      if (!near) { accident('emptyGrip', `${CLAW_LABEL[c]}空夹：抓取处没有转子`, p); return; }
      rotorStore.attachToClaw(near.id, c, t);
      if (Math.abs(p.x - near.x) > tol.align) {
        accident('misaligned', `${CLAW_LABEL[c]}抓偏：偏离转子中心 ${Math.abs(p.x - near.x).toFixed(1)}mm（容差 ${tol.align}mm）`, p);
      }
    } else {
      const id = heldBy(c);
      if (id === null) return;
      const st = (['pickup', 'process', 'finish'] as const).find((s) =>
        Math.abs(p.x - layout.stations[s]) <= tol.align && Math.abs(p.y - stationDepth(s)) <= tol.depth);
      if (!st) {
        rotorStore.remove(id);
        accident('dropped', `${CLAW_LABEL[c]}掉料：在不是放置点的位置释放转子`, p);
      } else if (!rotorStore.placeAtStation(id, st, t)) {
        rotorStore.remove(id);
        accident('doublePlace', `${CLAW_LABEL[c]}重复放料：${STATION_LABEL[st]}已有转子`, p);
      }
    }
  };
  // 运动类事故：按"一次事故"去重，持续的同一状态不重复报告
  const overLatched: Record<AxisName, boolean> = { x: false, y1: false, y2: false };
  let antiLatched = false;
  let collisionLatched = false;
  let lastXMoveT = -Infinity;
  const COLLISION_GAP_MS = 100; // X 停止超过这个时间再动，算新的一次
  const AXIS_LABEL = { x: 'X', y1: 'Y1', y2: 'Y2' } as const;
  /** 轴位置变化之后检查撞机、超行程、防撞（任何来源：手动、桥接快照） */
  const checkMotion = (prevX: number) => {
    const mm = mmAll();
    const tip = Math.max(mm.y1, mm.y2);
    if (steps.x !== prevX) {
      flow.forceIncomingUntil = null; // 强制来料到 X 开始移动为止
      // 端面检测高度带（转子顶面上方一点）内允许 X 移动：固件检测时 Y1 就停在这个高度向右扫
      const end = layout.drops.end;
      const scanBand = (a: 'y1' | 'y2') => mm[a] >= end - (layout.scanClearance ?? 5) - EPS && mm[a] <= end + EPS;
      const lowered = (['y1', 'y2'] as const).filter((a) => mm[a] > EPS && !scanBand(a));
      if (lowered.length === 0) collisionLatched = false;
      else if (!collisionLatched || t - lastXMoveT >= COLLISION_GAP_MS) {
        accident('collision', `撞机：X 移动时 ${lowered.map((a) => AXIS_LABEL[a]).join('、')} 未回到顶部`, { x: mm.x, y: tip });
        collisionLatched = true;
      }
      lastXMoveT = t;
    }
    for (const a of ['x', 'y1', 'y2'] as const) {
      const c = layout.axes[a];
      const over = mm[a] < c.minMm - EPS || mm[a] > c.maxMm + EPS;
      if (over && !overLatched[a]) {
        accident('overTravel', `超行程：${AXIS_LABEL[a]} 到 ${mm[a].toFixed(1)}mm（行程 ${c.minMm}~${c.maxMm}mm）`, { x: mm.x, y: a === 'x' ? tip : mm[a] });
      }
      overLatched[a] = over;
    }
    const anti = mm.x >= layout.antiCollisionX - EPS;
    if (anti && !antiLatched) accident('antiCollision', `越过防撞传感器：X 到 ${mm.x.toFixed(1)}mm`, { x: mm.x, y: tip });
    antiLatched = anti;
  };
  const flow: FlowState = { upstreamAt: null, downstreamAt: null, feederIntervalMs: null, takeAwayDelayMs: null, forceIncomingUntil: null };
  let nextFeedAt: number | null = null;
  const mmAll = () => ({ x: mmOf('x'), y1: mmOf('y1'), y2: mmOf('y2') });
  const rotorStates = (): RotorState[] => {
    const mm = mmAll();
    return rotorStore.list().map((r) => ({ ...r, ...rotorGeometry(layout, r, mm) }));
  };
  const feed = () => {
    if (rotorStore.add('pickup', t) === null) { log('取料位已有转子，上游机械手放料被忽略'); return; }
    flow.upstreamAt = t;
    log('上游机械手放料：取料位出现一个转子');
  };
  const takeFinished = () => {
    const id = rotorStore.occupant('finish');
    if (id === null) return;
    rotorStore.remove(id);
    flow.downstreamAt = t;
    log('下游机械手取走成品位转子');
  };
  /** 推进时间驱动的上下游机械手动作 */
  const advance = () => {
    if (nextFeedAt !== null && flow.feederIntervalMs !== null && t >= nextFeedAt) {
      feed();
      nextFeedAt = t + flow.feederIntervalMs;
    }
    if (flow.takeAwayDelayMs !== null) {
      const id = rotorStore.occupant('finish');
      const r = rotorStore.list().find((x) => x.id === id);
      if (r && t >= r.since + flow.takeAwayDelayMs) takeFinished();
    }
    if (flow.forceIncomingUntil !== null && t >= flow.forceIncomingUntil) flow.forceIncomingUntil = null;
    machine.advance(t);
  };

  const motion = createMotionTracker({ stepsPerMm: (a) => layout.axes[a].stepsPerMm });
  const decoder = createDecoder();
  const screen = createScreenListener();
  const bridge: BridgeState = { link: false, lastSnapshotT: null, snapshots: 0, crcErrors: 0, droppedBytes: 0, screenBytes: 0, edges: [] };
  let inputs: number | null = null;
  let usLast: number | null = null;
  let usBase = 0;
  const unwrapUs = (us: number) => {
    if (usLast === null) { usLast = us; usBase = us; return us; }
    const delta = (us - usLast) | 0; // 带符号的 32 位差，处理回绕
    usBase += delta;
    usLast = us;
    return usBase;
  };

  // 桥接板的爪输入只在电平变化时驱动爪状态，这样网页上的手动操作不会被未变化的电平覆盖
  let lastBridgeBits = 0;
  const syncClaws = (bits: number) => {
    const changed = bits ^ lastBridgeBits;
    lastBridgeBits = bits;
    for (const [name, c] of [['clawRight', 'right'], ['clawLeft', 'left']] as const) {
      const i = inputBit(name);
      if ((changed >> i) & 1) setClawState(c, ((bits >> i) & 1) === 1);
    }
  };
  // 握手脉冲：单片机引脚空闲为 1，20ms 低脉冲；在 1 -> 0 的下降沿触发（边沿事件或快照里看到都算）
  const HANDSHAKE_IDLE = (1 << inputBit('machineEstop')) | (1 << inputBit('machineStart'));
  let lastHandshake = HANDSHAKE_IDLE;
  const syncHandshake = (bits: number) => {
    const fell = lastHandshake & ~bits & HANDSHAKE_IDLE;
    lastHandshake = bits & HANDSHAKE_IDLE;
    if (fell & (1 << inputBit('machineEstop'))) {
      machine.estop();
      log('加工设备收到急停：中止并回原位');
    }
    if (fell & (1 << inputBit('machineStart'))) {
      if (machine.start(t, layout.machine.processMs)) log(`加工设备收到启动：开始加工 ${layout.machine.processMs}ms`);
      else log('加工设备忽略启动信号：正在加工或处于异常');
    }
  };
  const onMessage = (m: BridgeMessage) => {
    switch (m.type) {
      case 'snapshot': {
        const prevX = steps.x;
        steps.x = m.x; steps.y1 = m.y1; steps.y2 = m.y2;
        inputs = m.inputs;
        syncClaws(m.inputs);
        syncHandshake(m.inputs);
        motion.push(unwrapUs(m.tUs) / 1000, { x: m.x, y1: m.y1, y2: m.y2 });
        bridge.snapshots++;
        bridge.lastSnapshotT = t;
        checkMotion(prevX);
        break;
      }
      case 'edge': {
        const us = unwrapUs(m.tUs);
        inputs = m.inputs;
        syncClaws(m.inputs);
        syncHandshake(m.inputs);
        INPUTS.forEach((inp, i) => {
          if ((m.changed >> i) & 1) {
            bridge.edges.push({ tUs: us, name: inp.name, level: ((m.inputs >> i) & 1) as 0 | 1 });
            if (bridge.edges.length > EDGE_LOG) bridge.edges.shift();
          }
        });
        break;
      }
      case 'screen':
        bridge.screenBytes += m.data.length;
        screen.push(m.data, t);
        break;
      case 'setOutputs':
        break; // 下行消息，上行流里不应出现
    }
  };

  const EPS = 1e-9;
  /** 信号"有效"时的电平：除加工设备有无转子/异常外一律 0 有效 */
  const activeLevel = (name: SensorName): 0 | 1 => outputActiveLevel(name, layout.machine);

  /** 按布局与世界状态计算 12 路回送输出 */
  const computeOutputs = (): number => {
    let out = SAFE_OUTPUTS;
    const set = (name: OutputName, level: 0 | 1) => { out = level ? out | (1 << outputBit(name)) : out & ~(1 << outputBit(name)); };
    const rotors = rotorStates();
    const mm = mmAll();
    const mv = machine.view();
    // 没收到过桥接板快照时位置未知，限位保持未触发（安全默认）
    const known = bridge.snapshots > 0;
    const yTop = layout.limits.yTop ?? 0;
    const auto: Record<SensorName, boolean> = {
      xRightLimit: known && mm.x <= layout.limits.xRight + EPS,
      xLeftLimit: known && mm.x >= layout.limits.xLeft - EPS,
      y1Limit: known && mm.y1 <= yTop + EPS,
      y2Limit: known && mm.y2 <= yTop + EPS,
      rightDetect: laserReading(layout, rotors, clawWorldX(layout, 'right', mm.x) - layout.laser.offsetRight, mm.y1) !== null,
      leftDetect: laserReading(layout, rotors, clawWorldX(layout, 'left', mm.x) + layout.laser.offsetRight, mm.y2) !== null,
      finishSensor: rotors.some((r) => r.place.kind === 'station' && r.place.station === 'finish'),
      machineHasRotor: rotors.some((r) => r.place.kind === 'station' && r.place.station === 'process'),
      machineFault: mv.state === 'fault',
      machineHome: mv.home,
      estop: estopPressed,
      antiCollision: mm.x >= layout.antiCollisionX - EPS,
    };
    for (const s of SENSOR_NAMES) {
      const f = forced[s];
      const isActive = f === 'on' || (f === 'auto' && auto[s]);
      set(s, isActive ? activeLevel(s) : ((1 - activeLevel(s)) as 0 | 1));
    }
    // 强制来料：右检测强制有效，盖过几何与 IO 强制；握手三路不受影响
    if (flow.forceIncomingUntil !== null) set('rightDetect', 0);
    return out;
  };

  return {
    apply(input) {
      if (input.t < t) throw new Error(`时间不能倒退：${input.t} < ${t}`);
      t = input.t;
      advance();
      switch (input.kind) {
        case 'tick':
          break;
        case 'feed':
          feed();
          break;
        case 'setFeeder':
          flow.feederIntervalMs = input.intervalMs;
          nextFeedAt = input.intervalMs === null ? null : t + input.intervalMs;
          break;
        case 'takeFinished':
          takeFinished();
          break;
        case 'setTakeAway':
          flow.takeAwayDelayMs = input.delayMs;
          break;
        case 'injectFault':
          machine.injectFault();
          log('加工设备：注入异常');
          break;
        case 'clearFault':
          machine.clearFault();
          log('加工设备：异常已清除');
          break;
        case 'setEstop':
          if (estopPressed !== input.pressed) log(input.pressed ? '网页急停：按下（单片机急停输入拉低）' : '网页急停：松开');
          estopPressed = input.pressed;
          break;
        case 'setMachine':
          machine.restore(input.machine, t);
          break;
        case 'forceIncoming':
          flow.forceIncomingUntil = t + FORCE_INCOMING_MAX_MS;
          log('强制来料');
          break;
        case 'setRotors':
          rotorStore.load(input.rotors);
          break;
        case 'preset':
          rotorStore.clear();
          if (input.name === 'pickupLoaded' || input.name === 'pickupAndFinish') rotorStore.add('pickup', t);
          if (input.name === 'finishOccupied' || input.name === 'pickupAndFinish') rotorStore.add('finish', t);
          log(`预置场景：${input.name}`);
          break;
        case 'manualMove': {
          const prevX = steps.x;
          steps[input.axis] = clampSteps(input.axis, stepsOf(input.axis, input.mm));
          checkMotion(prevX);
          break;
        }
        case 'axisSteps': {
          const prevX = steps.x;
          steps[input.axis] = input.steps;
          checkMotion(prevX);
          break;
        }
        case 'setClaw':
          setClawState(input.claw, input.grip);
          break;
        case 'forceSensor':
          forced[input.sensor] = input.mode;
          break;
        case 'upstream': {
          for (const m of decoder.push(input.bytes)) onMessage(m);
          const after = decoder.stats();
          bridge.crcErrors = after.crcErrors;
          bridge.droppedBytes = after.droppedBytes;
          break;
        }
        case 'link':
          bridge.link = input.up;
          lastHandshake = HANDSHAKE_IDLE;
          decoder.reset();
          break;
        case 'setLayout': {
          const errs = validateLayout(input.layout);
          if (errs.length) throw new Error(`现场布局不合法：${errs.join('；')}`);
          layout = withDefaults(input.layout);
          for (const a of ['x', 'y1', 'y2'] as const) steps[a] = clampSteps(a, steps[a]);
          break;
        }
      }
    },
    outputs: computeOutputs,
    safeOutputs: () => safeOutputs(layout.machine),
    world() {
      const axis = (a: AxisName): AxisState => ({ steps: steps[a], mm: mmOf(a) });
      const out = computeOutputs();
      const io: IoEntry[] = [
        ...INPUTS.map((e, i): IoEntry => {
          const level = inputs === null ? null : (((inputs >> i) & 1) as 0 | 1);
          return { name: e.name, pin: e.pin, label: e.label, dir: 'in', level, activeLevel: e.active, active: level === null ? null : level === e.active };
        }),
        ...OUTPUTS.map((e, i): IoEntry => {
          const level = ((out >> i) & 1) as 0 | 1;
          const activeLevel = outputActiveLevel(e.name, layout.machine);
          return { name: e.name, pin: e.pin, label: e.label, dir: 'out', level, activeLevel, active: level === activeLevel };
        }),
      ];
      const mv = machine.view();
      return {
        machine: { ...mv, hasRotor: rotorStates().some((r) => r.place.kind === 'station' && r.place.station === 'process'), processMs: layout.machine.processMs },
        estopPressed,
        rotors: rotorStates(), accidents: accidents.map((a) => ({ ...a, world: { ...a.world } })), antiCollision: mmOf('x') >= layout.antiCollisionX, events: events.map((e) => ({ ...e })), flow: { ...flow },
        t, axes: { x: axis('x'), y1: axis('y1'), y2: axis('y2') }, claws: { ...claws }, forced: { ...forced },
        bridge: { ...bridge, edges: bridge.edges.map((e) => ({ ...e })) }, screen: screen.state(), io, motion: motion.view(),
      };
    },
    layout: () => structuredClone(layout),
    attachRotorToClaw: (id, claw) => rotorStore.attachToClaw(id, claw, t),
    placeRotorAtStation: (id, station) => rotorStore.placeAtStation(id, station, t),
  };
}
