// 现场布局：独立于固件参数的几何与行程设置。单位 mm；X 向左为正、原点在取料位；Y 向下为正、0 在顶部。
export type AxisName = 'x' | 'y1' | 'y2';

export interface AxisConfig {
  stepsPerMm: number;
  minMm: number;
  maxMm: number;
}

export interface Layout {
  beamLength: number;
  y1y2Spacing: number; // Y2 在 Y1 左侧（世界 X 更大）的距离
  /** 世界 X 坐标（相对取料位，向左为正）上的工位 */
  stations: { pickup: number; process: number; finish: number };
  /** X 轴等待位（机械手 X 坐标，非世界坐标） */
  waitX: number;
  /**
   * 限位触发位置（mm）。xRight/xLeft 是 X 坐标；yTop 是 Y 零位传感器触发的深度（缺省 0，旧录制/存档沿用）。
   * 固件归零后会从触发位置退让 10mm（`电机复位`），并把退让后的位置定义为坐标 0：
   * X 右限位 = 取料位向右 30mm + 退让 10mm = -40；Y 零位 = 工作零位上方 10mm = -10（默认值）。
   */
  limits: { xRight: number; xLeft: number; yTop?: number };
  /** 虚拟防撞传感器：X 坐标 >= 该值时触发（位于左侧行程之外） */
  antiCollisionX: number;
  /** 爪抓放判定容差 mm：align 水平对中容差，depth 爪尖与工位高度的容差 */
  clawTolerance: { align: number; depth: number };
  /** 端面检测高度带 mm：爪尖在 [drops.end - scanClearance, drops.end]（转子顶面上方一点）时 X 移动不算撞机，固件端面检测（Y1 下到 47mm 再向右扫）靠它。缺省 5 */
  scanClearance?: number;
  drops: { end: number; process: number }; // 下降深度 mm
  rotor: { diameter: number; length: number };
  /**
   * offsetRight：激光在右爪右侧的偏移（左检测镜像到左爪左侧）；mountAbove：激光比爪尖高出多少 mm；
   * spotDiameter：光斑直径 mm（缺省 0 = 点），光斑边缘碰到转子端面就算照到
   */
  laser: { offsetRight: number; rangeMin: number; rangeMax: number; mountAbove: number; spotDiameter?: number };
  axes: Record<AxisName, AxisConfig>;
  /** 桥接板上电（步数清零）时各轴的实际位置 mm；步数 0 对应此位置 */
  startMm: Record<AxisName, number>;
  /**
   * 虚拟加工设备。processMs：一次加工时长。
   * hasRotorActiveLevel / faultActiveLevel：P2.0「有无转子」、P2.1「异常」在"有效"时的电平。
   * 默认 1 / 1 是固件原生极性（position.c:576 `加工设备有无工件 && !加工设备异常` 才走"设备里有转子"分支），
   * 与"回送信号一律 0 有效"的规格不一致；原位 P2.2 始终是 0 = 在原位。详见 simulator/docs/machine-handshake.md。
   */
  machine: { processMs: number; hasRotorActiveLevel: 0 | 1; faultActiveLevel: 0 | 1 };
}

export const defaultMachineConfig = (): Layout['machine'] => ({ processMs: 5000, hasRotorActiveLevel: 1, faultActiveLevel: 1 });

export function defaultLayout(): Layout {
  return {
    beamLength: 1285,
    y1y2Spacing: 320,
    stations: { pickup: 0, process: 500, finish: 760 + 320 },
    waitX: 180,
    limits: { xRight: -40, xLeft: 1100, yTop: -10 },
    antiCollisionX: 1120,
    clawTolerance: { align: 10, depth: 10 },
    scanClearance: 5,
    drops: { end: 50, process: 400 },
    rotor: { diameter: 40, length: 150 },
    laser: { offsetRight: 30, rangeMin: 20, rangeMax: 100, mountAbove: 30, spotDiameter: 0 },
    axes: {
      x: { stepsPerMm: 20, minMm: -40, maxMm: 1100 },
      y1: { stepsPerMm: 20, minMm: -10, maxMm: 400 },
      y2: { stepsPerMm: 20, minMm: -10, maxMm: 400 },
    },
    startMm: { x: 0, y1: 0, y2: 0 },
    machine: defaultMachineConfig(),
  };
}

/** 返回错误说明列表；空数组表示合法。 */
export function validateLayout(l: unknown): string[] {
  const errs: string[] = [];
  const num = (v: unknown, name: string, positive = false) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || (positive && v <= 0)) errs.push(`${name} 必须是${positive ? '正' : ''}数`);
  };
  if (typeof l !== 'object' || l === null) return ['布局必须是对象'];
  const o = l as Layout;
  num(o.beamLength, 'beamLength', true);
  num(o.y1y2Spacing, 'y1y2Spacing', true);
  num(o.waitX, 'waitX');
  for (const k of ['pickup', 'process', 'finish'] as const) num(o.stations?.[k], `stations.${k}`);
  num(o.limits?.xRight, 'limits.xRight');
  num(o.limits?.xLeft, 'limits.xLeft');
  // 旧录制与旧存档没有这几个字段，缺省时由 withDefaults 补齐
  if (o.antiCollisionX !== undefined) num(o.antiCollisionX, 'antiCollisionX');
  if (o.limits?.yTop !== undefined) num(o.limits.yTop, 'limits.yTop');
  if (o.scanClearance !== undefined) num(o.scanClearance, 'scanClearance', true);
  if (o.clawTolerance !== undefined) {
    num(o.clawTolerance.align, 'clawTolerance.align', true);
    num(o.clawTolerance.depth, 'clawTolerance.depth', true);
  }
  num(o.drops?.end, 'drops.end', true);
  num(o.drops?.process, 'drops.process', true);
  num(o.rotor?.diameter, 'rotor.diameter', true);
  num(o.rotor?.length, 'rotor.length', true);
  num(o.laser?.offsetRight, 'laser.offsetRight');
  num(o.laser?.rangeMin, 'laser.rangeMin');
  num(o.laser?.rangeMax, 'laser.rangeMax');
  num(o.laser?.mountAbove, 'laser.mountAbove');
  if (o.laser?.spotDiameter !== undefined && (typeof o.laser.spotDiameter !== 'number' || !Number.isFinite(o.laser.spotDiameter) || o.laser.spotDiameter < 0)) errs.push('laser.spotDiameter 必须是非负数');
  if (o.machine !== undefined) {
    num(o.machine.processMs, 'machine.processMs', true);
    for (const k of ['hasRotorActiveLevel', 'faultActiveLevel'] as const)
      if (o.machine[k] !== 0 && o.machine[k] !== 1) errs.push(`machine.${k} 必须是 0 或 1`);
  }
  for (const a of ['x', 'y1', 'y2'] as const) {
    num(o.axes?.[a]?.stepsPerMm, `axes.${a}.stepsPerMm`, true);
    num(o.axes?.[a]?.minMm, `axes.${a}.minMm`);
    num(o.axes?.[a]?.maxMm, `axes.${a}.maxMm`);
    num(o.startMm?.[a], `startMm.${a}`);
    if (o.axes?.[a] && o.axes[a].minMm >= o.axes[a].maxMm) errs.push(`axes.${a} 的最小行程必须小于最大行程`);
  }
  return errs;
}

/** 给旧版布局（录制文件、存档）补上后来新增的字段，返回新对象 */
export function withDefaults(l: Layout): Layout {
  const d = defaultLayout();
  const c = structuredClone(l);
  // 旧布局没有 yTop：沿用当时的行为（零位限位在 0）
  return { ...c, limits: { ...c.limits, yTop: l.limits?.yTop ?? 0 }, antiCollisionX: l.antiCollisionX ?? d.antiCollisionX, clawTolerance: l.clawTolerance ?? d.clawTolerance, scanClearance: l.scanClearance ?? d.scanClearance, laser: { ...c.laser, spotDiameter: l.laser?.spotDiameter ?? 0 }, machine: { ...d.machine, ...l.machine } };
}
