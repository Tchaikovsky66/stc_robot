// 转子世界模型：每个转子"在哪里"。位置只有两种：在某个工位上，或被某个爪抓着。
// 纯数据与几何，不含事故/握手逻辑；爪抓放逻辑（#7）通过 attachToClaw / placeAtStation 操作它。
import type { AxisName, Layout } from './layout.ts';

export type ClawName = 'right' | 'left';
export type StationName = 'pickup' | 'process' | 'finish';
export type RotorPlace = { kind: 'station'; station: StationName } | { kind: 'claw'; claw: ClawName };

export interface RotorState {
  id: number;
  place: RotorPlace;
  /** 到达当前位置的核心时间 ms */
  since: number;
  /** 转子中心世界 X（mm，向左为正） */
  x: number;
  /** 转子顶面深度（mm，Y 向下为正，0 为顶部） */
  topY: number;
}

export interface RotorStore {
  list(): { id: number; place: RotorPlace; since: number }[];
  /** 工位已有转子时返回 null */
  add(station: StationName, t: number): number | null;
  occupant(station: StationName): number | null;
  attachToClaw(id: number, claw: ClawName, t: number): void;
  placeAtStation(id: number, station: StationName, t: number): boolean;
  remove(id: number): void;
  clear(): void;
  /** 整体恢复（录制起点补录用）：id 之后继续递增 */
  load(list: { id: number; place: RotorPlace; since: number }[]): void;
}

export function createRotorStore(): RotorStore {
  let nextId = 1;
  let rotors: { id: number; place: RotorPlace; since: number }[] = [];
  const occupant = (station: StationName) =>
    rotors.find((r) => r.place.kind === 'station' && r.place.station === station)?.id ?? null;
  const find = (id: number) => {
    const r = rotors.find((x) => x.id === id);
    if (!r) throw new Error(`没有转子 ${id}`);
    return r;
  };
  return {
    list: () => rotors.map((r) => ({ ...r, place: { ...r.place } })),
    add(station, t) {
      if (occupant(station) !== null) return null;
      const id = nextId++;
      rotors.push({ id, place: { kind: 'station', station }, since: t });
      return id;
    },
    occupant,
    attachToClaw(id, claw, t) { const r = find(id); r.place = { kind: 'claw', claw }; r.since = t; },
    placeAtStation(id, station, t) {
      const r = find(id);
      const o = occupant(station);
      if (o !== null && o !== id) return false;
      r.place = { kind: 'station', station }; r.since = t;
      return true;
    },
    remove(id) { rotors = rotors.filter((r) => r.id !== id); },
    clear() { rotors = []; },
    load(list) {
      rotors = list.map((r) => ({ ...r, place: { ...r.place } }));
      nextId = rotors.reduce((m, r) => Math.max(m, r.id), 0) + 1;
    },
  };
}

/** 爪的世界 X：右爪随 Y1（= X），左爪随 Y2（= X + 间距） */
export function clawWorldX(layout: Layout, claw: ClawName, xMm: number): number {
  return claw === 'right' ? xMm : xMm + layout.y1y2Spacing;
}

export const clawAxis = (claw: ClawName): AxisName => (claw === 'right' ? 'y1' : 'y2');

export function rotorGeometry(
  layout: Layout, r: { place: RotorPlace }, mm: Record<AxisName, number>,
): { x: number; topY: number } {
  if (r.place.kind === 'claw') {
    return { x: clawWorldX(layout, r.place.claw, mm.x), topY: mm[clawAxis(r.place.claw)] };
  }
  const s = r.place.station;
  return { x: layout.stations[s], topY: s === 'process' ? layout.drops.process : layout.drops.end };
}

/**
 * 激光（装在爪上、朝下）在给定光斑世界 X 和爪高度处的读数：转子顶面距离；照不到则 null。
 * 光斑是以 spotX 为中心、直径 laser.spotDiameter（缺省 0 = 点）的一段：与转子端面范围相交就算照到。
 * 距离 = 转子顶面深度 - 爪深度 + 安装高度；仅工位上的转子参与（被爪抓着的不算），加工设备内的看不到。
 * 右检测与左检测共用这一个函数，只是光斑位置镜像。
 */
export function laserReading(
  layout: Layout, rotors: RotorState[], spotX: number, clawY: number,
): number | null {
  const half = layout.rotor.length / 2;
  const EPS = 1e-6;
  const rad = (layout.laser.spotDiameter ?? 0) / 2;
  for (const r of rotors) {
    if (r.place.kind !== 'station' || r.place.station === 'process') continue;
    const d = spotX - r.x;
    if (d + rad >= -half - EPS && d - rad < half - EPS) {
      const dist = r.topY - clawY + layout.laser.mountAbove;
      return dist >= layout.laser.rangeMin - EPS && dist <= layout.laser.rangeMax + EPS ? dist : null;
    }
  }
  return null;
}
