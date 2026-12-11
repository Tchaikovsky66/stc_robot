// 正视图投影：世界坐标（mm，X 向左为正、Y 向下为正）→ SVG 坐标（1 单位 = 1 mm，按 CAD 比例）。
import type { Layout } from '../../server/src/core/layout.ts';

export const BEAM_Y = 60;
export const FLOOR_PAD = 60;
/** 地线在 Y 最大行程下方多少 mm */
export const FLOOR_GAP = 40;
/** 加工设备机身伸到地线以下多少 mm（转子在加工位时正好落在地线上） */
export const MACHINE_BELOW_FLOOR = 100;

export function floorY(layout: Layout): number {
  return projectY(layout.axes.y1.maxMm) + FLOOR_GAP;
}
export const RIGHT_MARGIN = 100;

export function projectX(layout: Layout, worldX: number): number {
  return layout.beamLength - RIGHT_MARGIN - worldX;
}

export function projectY(y: number): number {
  return BEAM_Y + y;
}

export function defaultViewBox(layout: Layout): [number, number, number, number] {
  const h = floorY(layout) + MACHINE_BELOW_FLOOR + FLOOR_PAD;
  return [-40, 0, layout.beamLength + 80, h];
}
