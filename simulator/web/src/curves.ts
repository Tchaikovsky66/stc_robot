// "曲线"标签页：三轴实时速度、最近 20 段运动列表、选中一段的位置—时间与速度—时间曲线。
import type { MotionSegment, MotionView } from '../../server/src/core/motion.ts';

const NS = 'http://www.w3.org/2000/svg';
const AXIS_LABEL = { x: 'X 轴', y1: 'Y1', y2: 'Y2' } as const;
const SHAPE_LABEL = { trapezoid: '梯形', triangle: '三角形' } as const;
let selectedId: number | null = null; // null：跟随最新一段

const el = (tag: string, attrs: Record<string, string> = {}, text?: string) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
};

function chart(title: string, unit: string, seg: MotionSegment, pick: (p: MotionSegment['points'][number]) => number, testid: string): SVGSVGElement {
  const W = 320, H = 140, L = 44, B = 20, T = 8, R = 6;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'curve');
  svg.setAttribute('data-testid', testid);
  const tMax = Math.max(1, seg.durationMs);
  const vals = seg.points.map(pick);
  const lo = Math.min(0, ...vals), hi = Math.max(1e-6, ...vals);
  const px = (t: number) => L + ((W - L - R) * t) / tMax;
  const py = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const add = (tag: string, attrs: Record<string, string | number>, text?: string) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    if (text !== undefined) e.textContent = text;
    svg.append(e);
  };
  add('line', { x1: L, y1: H - B, x2: W - R, y2: H - B, stroke: 'currentColor', opacity: 0.4 });
  add('line', { x1: L, y1: T, x2: L, y2: H - B, stroke: 'currentColor', opacity: 0.4 });
  add('text', { x: 4, y: 12, 'font-size': 10, fill: 'currentColor' }, `${title} ${unit}`);
  add('text', { x: L - 3, y: T + 8, 'font-size': 9, 'text-anchor': 'end', fill: 'currentColor' }, hi.toFixed(0));
  add('text', { x: L - 3, y: H - B, 'font-size': 9, 'text-anchor': 'end', fill: 'currentColor' }, lo.toFixed(0));
  add('text', { x: W - R, y: H - 6, 'font-size': 9, 'text-anchor': 'end', fill: 'currentColor' }, `${(tMax / 1000).toFixed(2)} s`);
  add('polyline', { points: seg.points.map((p) => `${px(p.t).toFixed(1)},${py(pick(p)).toFixed(1)}`).join(' '), fill: 'none', stroke: '#2a7fff', 'stroke-width': 1.5 });
  return svg;
}

export function renderCurves(body: HTMLElement, motion: MotionView | undefined, rebuild: boolean) {
  if (rebuild || !body.querySelector('[data-curves]')) {
    body.replaceChildren();
    const box = el('div', { 'data-curves': '1' });
    box.append(
      el('h4', {}, '实时速度'), el('div', { class: 'row', 'data-testid': 'live-speed' }),
      el('h4', {}, '最近 20 段运动（点选查看曲线）'), el('div', { 'data-testid': 'seg-list' }),
      el('div', { 'data-testid': 'seg-detail' }),
    );
    body.append(box);
  }
  if (!motion) return;
  const live = body.querySelector('[data-testid=live-speed]')!;
  live.replaceChildren(...(['x', 'y1', 'y2'] as const).map((a) => el('div', { class: 'card', 'data-testid': `live-${a}` }, `${AXIS_LABEL[a]}：${motion.live[a].toFixed(1)} mm/s`)));

  const segs = motion.segments;
  const list = body.querySelector('[data-testid=seg-list]')!;
  const detail = body.querySelector('[data-testid=seg-detail]')!;
  if (segs.length === 0) {
    list.replaceChildren(el('p', { class: 'hint' }, '还没有运动记录'));
    detail.replaceChildren();
    return;
  }
  const sel = segs.find((s) => s.id === selectedId) ?? segs[segs.length - 1]!;
  list.replaceChildren(...[...segs].reverse().map((s) => {
    const b = el('button', { 'data-seg': String(s.id), 'aria-pressed': String(s.id === sel.id), class: s.id === sel.id ? 'on' : '' },
      `#${s.id} ${AXIS_LABEL[s.axis]} ${s.distanceMm >= 0 ? '+' : ''}${s.distanceMm.toFixed(1)} mm · ${SHAPE_LABEL[s.shape]}`);
    b.addEventListener('click', () => { selectedId = s.id === segs[segs.length - 1]!.id ? null : s.id; renderCurves(body, motion, false); });
    return b;
  }));
  const stat = (k: string, v: string, id: string) => el('div', { 'data-testid': id }, `${k}：${v}`);
  detail.replaceChildren(
    el('h4', {}, `第 ${sel.id} 段 · ${AXIS_LABEL[sel.axis]}`),
    stat('形状', SHAPE_LABEL[sel.shape], 'seg-shape'),
    stat('峰值速度', `${sel.peakSpeedMmS.toFixed(1)} mm/s`, 'seg-peak'),
    stat('加速时间', `${sel.accelMs} ms`, 'seg-accel'),
    stat('总步数', `${sel.totalSteps} 步`, 'seg-steps'),
    stat('总时间', `${sel.durationMs} ms`, 'seg-duration'),
    chart('位置', 'mm', sel, (p) => p.mm, 'chart-pos'),
    chart('速度', 'mm/s', sel, (p) => p.v, 'chart-vel'),
  );
}
