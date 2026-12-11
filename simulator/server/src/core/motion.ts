// 运动曲线（纯逻辑）：从桥接板快照里的累计步数切分"运动段"，统计峰值速度、加速时间、总步数，并判断梯形/三角形。
// 只看实际数出来的步数与时间，不重新实现固件的加减速算法。时间单位 ms，来自快照时间戳。
import type { AxisName } from './layout.ts';

export const MAX_SEGMENTS = 20;
export const IDLE_MS = 60; // 步数停止变化超过该时长，则一段运动结束
export const WINDOW_MS = 50; // 速度按该窗口内的位移估算（快照 10ms 一帧，步数量化噪声较大）
const PEAK_FRACTION = 0.95; // 达到峰值的 95% 视为"到了设定速度"
const PLATEAU_RATIO = 0.25; // 速度保持在峰值附近的时间占全段的比例达到该值才算梯形
const MAX_POINTS = 120;

export type SegmentShape = 'trapezoid' | 'triangle';
export interface CurvePoint { t: number; mm: number; v: number } // t：段内毫秒；mm：相对段起点位移；v：mm/s
export interface MotionSegment {
  id: number;
  axis: AxisName;
  startMs: number;
  durationMs: number;
  totalSteps: number;
  distanceMm: number; // 带方向
  peakSpeedMmS: number;
  accelMs: number;
  shape: SegmentShape;
  points: CurvePoint[];
}
export interface MotionView {
  live: Record<AxisName, number>; // mm/s，恒 >= 0
  segments: MotionSegment[]; // 最旧在前
}
export interface MotionTracker {
  push(tMs: number, steps: Record<AxisName, number>): void;
  view(): MotionView;
}

interface Pt { t: number; steps: number }
interface AxisTrack { last: Pt; recent: Pt[]; seg: Pt[] | null; lastChangeT: number }

const AXES: AxisName[] = ['x', 'y1', 'y2'];

export function createMotionTracker(cfg: { stepsPerMm: (axis: AxisName) => number }): MotionTracker {
  const tracks: Partial<Record<AxisName, AxisTrack>> = {};
  const segments: MotionSegment[] = [];
  let nextId = 0;

  const rate = (axis: AxisName, a: Pt, b: Pt) => (b.t > a.t ? (Math.abs(b.steps - a.steps) / cfg.stepsPerMm(axis) / (b.t - a.t)) * 1000 : 0);

  function finalize(axis: AxisName, raw: Pt[], endT: number) {
    const pts = raw.filter((p) => p.t <= endT);
    const spm = cfg.stepsPerMm(axis);
    const v: number[] = [];
    let j = 0;
    pts.forEach((p, i) => {
      while (pts[j]!.t < p.t - WINDOW_MS) j++;
      v.push(i > j ? rate(axis, pts[j]!, p) : 0);
    });
    const start = pts[0]!;
    const durationMs = pts[pts.length - 1]!.t - start.t;
    const peak = Math.max(...v);
    const near = v.map((x) => x >= PEAK_FRACTION * peak);
    const firstNear = near.indexOf(true);
    let plateau = 0;
    for (let i = 1; i < pts.length; i++) if (near[i] && near[i - 1]) plateau += pts[i]!.t - pts[i - 1]!.t;
    const delta = pts[pts.length - 1]!.steps - start.steps;
    const stride = Math.max(1, Math.ceil(pts.length / MAX_POINTS));
    const points: CurvePoint[] = [];
    pts.forEach((p, i) => {
      if (i % stride === 0 || i === pts.length - 1) points.push({ t: p.t - start.t, mm: (p.steps - start.steps) / spm, v: v[i]! });
    });
    segments.push({
      id: nextId++, axis, startMs: start.t, durationMs, totalSteps: Math.abs(delta), distanceMm: delta / spm,
      peakSpeedMmS: peak, accelMs: pts[firstNear]!.t - start.t,
      shape: plateau >= PLATEAU_RATIO * durationMs ? 'trapezoid' : 'triangle', points,
    });
    if (segments.length > MAX_SEGMENTS) segments.shift();
  }

  return {
    push(tMs, steps) {
      for (const axis of AXES) {
        const p: Pt = { t: tMs, steps: steps[axis] };
        const tr = tracks[axis];
        if (!tr) { tracks[axis] = { last: p, recent: [p], seg: null, lastChangeT: tMs }; continue; }
        tr.recent.push(p);
        while (tr.recent.length > 1 && tr.recent[0]!.t < tMs - WINDOW_MS) tr.recent.shift();
        if (p.steps !== tr.last.steps) {
          if (!tr.seg) tr.seg = [tr.last];
          tr.lastChangeT = tMs;
        }
        if (tr.seg) {
          tr.seg.push(p);
          if (tMs - tr.lastChangeT >= IDLE_MS) { finalize(axis, tr.seg, tr.lastChangeT); tr.seg = null; }
        }
        tr.last = p;
      }
    },
    view() {
      const live = { x: 0, y1: 0, y2: 0 };
      for (const axis of AXES) {
        const tr = tracks[axis];
        if (tr) live[axis] = rate(axis, tr.recent[0]!, tr.recent[tr.recent.length - 1]!);
      }
      return { live, segments: segments.map((s) => ({ ...s, points: s.points.map((q) => ({ ...q })) })) };
    },
  };
}
