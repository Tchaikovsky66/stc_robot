// 模拟核心（Seam 1）：纯逻辑，不依赖串口、网络、系统时钟。时间只来自输入里的 t（毫秒）。
import { type AxisName, type Layout, validateLayout } from './layout.ts';

export type ClawName = 'right' | 'left';
export type SensorName = 'rightDetect' | 'leftDetect' | 'finishSensor';
export type ForceMode = 'auto' | 'on' | 'off';

export type SimInput = { t: number } & (
  | { kind: 'manualMove'; axis: AxisName; mm: number }
  | { kind: 'axisSteps'; axis: AxisName; steps: number }
  | { kind: 'setClaw'; claw: ClawName; grip: boolean }
  | { kind: 'forceSensor'; sensor: SensorName; mode: ForceMode }
  | { kind: 'setLayout'; layout: Layout }
);

export interface AxisState { steps: number; mm: number }

export interface WorldState {
  t: number;
  axes: Record<AxisName, AxisState>;
  claws: Record<ClawName, boolean>;
  forced: Record<SensorName, ForceMode>;
}

export interface Simulation {
  apply(input: SimInput): void;
  world(): WorldState;
  layout(): Layout;
}

export function createSimulation(initial: Layout): Simulation {
  let layout = structuredClone(initial);
  let t = 0;
  const steps: Record<AxisName, number> = { x: 0, y1: 0, y2: 0 };
  const claws: Record<ClawName, boolean> = { right: false, left: false };
  const forced: Record<SensorName, ForceMode> = { rightDetect: 'auto', leftDetect: 'auto', finishSensor: 'auto' };

  const clampSteps = (axis: AxisName, s: number) => {
    const c = layout.axes[axis];
    return Math.min(Math.max(s, Math.round(c.minMm * c.stepsPerMm)), Math.round(c.maxMm * c.stepsPerMm));
  };

  return {
    apply(input) {
      if (input.t < t) throw new Error(`时间不能倒退：${input.t} < ${t}`);
      t = input.t;
      switch (input.kind) {
        case 'manualMove':
          steps[input.axis] = clampSteps(input.axis, Math.round(input.mm * layout.axes[input.axis].stepsPerMm));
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
        case 'setLayout': {
          const errs = validateLayout(input.layout);
          if (errs.length) throw new Error(`现场布局不合法：${errs.join('；')}`);
          layout = structuredClone(input.layout);
          for (const a of ['x', 'y1', 'y2'] as const) steps[a] = clampSteps(a, steps[a]);
          break;
        }
      }
    },
    world() {
      const axis = (a: AxisName): AxisState => ({ steps: steps[a], mm: steps[a] / layout.axes[a].stepsPerMm });
      return { t, axes: { x: axis('x'), y1: axis('y1'), y2: axis('y2') }, claws: { ...claws }, forced: { ...forced } };
    },
    layout: () => structuredClone(layout),
  };
}
