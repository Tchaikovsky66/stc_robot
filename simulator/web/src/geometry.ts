// 正视图投影：世界坐标（mm，X 向左为正、Y 向下为正）→ SVG 坐标（1 单位 = 1 mm，按 CAD 比例）。
import type { Layout } from '../../server/src/core/layout.ts';

export const BEAM_Y = 60;
export const FLOOR_PAD = 60;
export const RIGHT_MARGIN = 100;

export function projectX(layout: Layout, worldX: number): number {
  return layout.beamLength - RIGHT_MARGIN - worldX;
}

export function projectY(y: number): number {
  return BEAM_Y + y;
}

export function defaultViewBox(layout: Layout): [number, number, number, number] {
  const h = BEAM_Y + layout.axes.y1.maxMm + FLOOR_PAD + 40;
  return [-40, 0, layout.beamLength + 80, h];
}
