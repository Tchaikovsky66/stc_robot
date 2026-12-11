// 模拟核心（Seam 1）：纯逻辑，不依赖串口、网络、系统时钟。时间只来自输入里的 t（毫秒）。
import { type AxisName, type Layout, validateLayout } from './layout.ts';
import { createDecoder, type BridgeMessage } from './protocol.ts';
import { createMotionTracker, type MotionView } from './motion.ts';
import { INPUTS, OUTPUTS, SAFE_OUTPUTS, outputBit, type InputName } from './io.ts';

export type ClawName = 'right' | 'left';
export type SensorName = 'rightDetect' | 'leftDetect' | 'finishSensor';
export type ForceMode = 'auto' | 'on' | 'off';

export type SimInput = { t: number } & (
  | { kind: 'manualMove'; axis: AxisName; mm: number }
  | { kind: 'axisSteps'; axis: AxisName; steps: number }
  | { kind: 'setClaw'; claw: ClawName; grip: boolean }
  | { kind: 'forceSensor'; sensor: SensorName; mode: ForceMode }
  | { kind: 'setLayout'; layout: Layout }
  | { kind: 'upstream'; bytes: Uint8Array } // 桥接板上行字节流（可任意切分）
  | { kind: 'link'; up: boolean } // 串口链路状态（由传输层报告）
);

export interface AxisState { steps: number; mm: number }

export interface EdgeRecord { tUs: number; name: InputName; level: 0 | 1 }
export interface IoEntry { name: string; pin: string; label: string; dir: 'in' | 'out'; level: 0 | 1 | null }
export interface BridgeState {
  link: boolean;
  lastSnapshotT: number | null; // 最近一帧快照到达时的核心时间 ms
  snapshots: number;
  crcErrors: number;
  droppedBytes: number;
  screenBytes: number;
  edges: EdgeRecord[]; // 最近的输入边沿（微秒时间戳，已展开 32 位回绕）
}

const EDGE_LOG = 50;

export interface WorldState {
  t: number;
  axes: Record<AxisName, AxisState>;
  claws: Record<ClawName, boolean>;
  forced: Record<SensorName, ForceMode>;
  bridge: BridgeState;
  io: IoEntry[];
  motion: MotionView;
}

export interface Simulation {
  apply(input: SimInput): void;
  /** 回送输出电平位图（位定义见 io.ts；0 有效，1 未触发） */
  outputs(): number;
  world(): WorldState;
  layout(): Layout;
}

export function createSimulation(initial: Layout): Simulation {
  let layout = structuredClone(initial);
  let t = 0;
  const steps: Record<AxisName, number> = { x: 0, y1: 0, y2: 0 };
  const claws: Record<ClawName, boolean> = { right: false, left: false };
  const forced: Record<SensorName, ForceMode> = { rightDetect: 'auto', leftDetect: 'auto', finishSensor: 'auto' };

  const mmOf = (axis: AxisName) => layout.startMm[axis] + steps[axis] / layout.axes[axis].stepsPerMm;
  const stepsOf = (axis: AxisName, mm: number) => Math.round((mm - layout.startMm[axis]) * layout.axes[axis].stepsPerMm);
  const clampSteps = (axis: AxisName, s: number) => {
    const c = layout.axes[axis];
    return Math.min(Math.max(s, stepsOf(axis, c.minMm)), stepsOf(axis, c.maxMm));
  };

  const motion = createMotionTracker({ stepsPerMm: (a) => layout.axes[a].stepsPerMm });
  const decoder = createDecoder();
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

  const onMessage = (m: BridgeMessage) => {
    switch (m.type) {
      case 'snapshot':
        steps.x = m.x; steps.y1 = m.y1; steps.y2 = m.y2;
        inputs = m.inputs;
        motion.push(unwrapUs(m.tUs) / 1000, { x: m.x, y1: m.y1, y2: m.y2 });
        bridge.snapshots++;
        bridge.lastSnapshotT = t;
        break;
      case 'edge': {
        const us = unwrapUs(m.tUs);
        inputs = m.inputs;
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
        break;
      case 'setOutputs':
        break; // 下行消息，上行流里不应出现
    }
  };

  const EPS = 1e-9;
  const forceBit = (name: SensorName): 0 | 1 | undefined => (forced[name] === 'on' ? 0 : forced[name] === 'off' ? 1 : undefined);

  /** 按布局与世界状态计算 12 路回送输出；0 有效 */
  const computeOutputs = (): number => {
    let out = SAFE_OUTPUTS;
    const clear = (name: (typeof OUTPUTS)[number]['name']) => { out &= ~(1 << outputBit(name)); };
    // 没收到过桥接板快照时位置未知，限位保持未触发（安全默认）
    if (bridge.snapshots > 0) {
      if (mmOf('x') <= layout.limits.xRight + EPS) clear('xRightLimit');
      if (mmOf('x') >= layout.limits.xLeft - EPS) clear('xLeftLimit');
      if (mmOf('y1') <= EPS) clear('y1Limit');
      if (mmOf('y2') <= EPS) clear('y2Limit');
    }
    for (const s of ['rightDetect', 'leftDetect', 'finishSensor'] as const) {
      if (forceBit(s) === 0) clear(s); // 目前无转子几何，自动模式恒为未触发
    }
    return out;
  };

  return {
    apply(input) {
      if (input.t < t) throw new Error(`时间不能倒退：${input.t} < ${t}`);
      t = input.t;
      switch (input.kind) {
        case 'manualMove':
          steps[input.axis] = clampSteps(input.axis, stepsOf(input.axis, input.mm));
          break;
        case 'axisSteps':
          steps[input.axis] = input.steps;
          break;
        case 'setClaw':
          claws[input.claw] = input.grip;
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
          decoder.reset();
          break;
        case 'setLayout': {
          const errs = validateLayout(input.layout);
          if (errs.length) throw new Error(`现场布局不合法：${errs.join('；')}`);
          layout = structuredClone(input.layout);
          for (const a of ['x', 'y1', 'y2'] as const) steps[a] = clampSteps(a, steps[a]);
          break;
        }
      }
    },
    outputs: computeOutputs,
    world() {
      const axis = (a: AxisName): AxisState => ({ steps: steps[a], mm: mmOf(a) });
      const out = computeOutputs();
      const io: IoEntry[] = [
        ...INPUTS.map((e, i): IoEntry => ({ ...e, dir: 'in', level: inputs === null ? null : (((inputs >> i) & 1) as 0 | 1) })),
        ...OUTPUTS.map((e, i): IoEntry => ({ ...e, dir: 'out', level: ((out >> i) & 1) as 0 | 1 })),
      ];
      return {
        t, axes: { x: axis('x'), y1: axis('y1'), y2: axis('y2') }, claws: { ...claws }, forced: { ...forced },
        bridge: { ...bridge, edges: bridge.edges.map((e) => ({ ...e })) }, io, motion: motion.view(),
      };
    },
    layout: () => structuredClone(layout),
  };
}
