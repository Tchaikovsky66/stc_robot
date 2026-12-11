// PROTOTYPE（用完即弃）：加工设备（转子外圆精车机）在正视图里的三种画法。
// 问题：加工设备应该画成什么样？三种变体在现有正视图上用 ?variant=A|B|C 切换（底部浮动条或 ←/→）。
// 选定后把胜出的画法在 scene.ts 里重新正式实现，删除本文件和切换条；完整变体留在 prototype/machine-lathe 分支。
import type { Layout } from '../../server/src/core/layout.ts';
import type { MachineWorld } from '../../server/src/core/simulation.ts';
import { projectX, projectY } from './geometry.ts';
import { sv } from './common.ts';

export interface MachineDrawing { root: SVGGElement; update(m: MachineWorld): void }
type Draw = (L: Layout, floorY: number) => MachineDrawing;

/** 转子在加工位时的中心线（SVG 坐标，1 单位 = 1mm） */
function axis(L: Layout) {
  const cx = projectX(L, L.stations.process);
  const half = L.rotor.length / 2;
  const r = L.rotor.diameter / 2;
  const cy = projectY(L.drops.process) + r;
  return { cx, cy, half, r };
}
const clamped = (m: MachineWorld) => m.state === 'processing';
const progress = (m: MachineWorld) => (m.state === 'processing' && m.processMs > 0 ? 1 - m.remainingMs / m.processMs : 0);
const g = (attrs: Record<string, string | number> = {}) => sv('g', attrs) as SVGGElement;
const STYLE = `
  .pm-move { transition: transform .35s ease; }
  .pm-spin line { animation: pm-spin .25s linear infinite; }
  @keyframes pm-spin { from { transform: translateY(0) } to { transform: translateY(18px) } }
  .pm-blink { animation: pm-blink .8s steps(2) infinite; }
  @keyframes pm-blink { 50% { opacity: .25 } }
`;

// ---------- A：写实外壳 ----------
// 钣金机壳 + 顶部滑门（加工时关、原位时开，龙门爪从上方伸进来）+ 透明观察窗，
// 窗内主轴箱/卡盘在一侧、尾座顶尖在另一侧顶住转子，刀架在下方沿转子走刀；左上三色灯塔。
const drawA: Draw = (L, floorY) => {
  const { cx, cy, half, r } = axis(L);
  const W = 460, top = cy - 250, bottom = floorY + 110;
  const root = g({ 'data-testid': 'machine-proto', 'data-variant': 'A' });
  root.append(sv('style', {}, STYLE));
  const steel = '#c9d0d9', edge = '#6b7686', dark = '#2a3038';
  // 床身与机脚
  root.append(
    sv('rect', { x: cx - W / 2 + 10, y: bottom - 14, width: 40, height: 14, fill: edge }),
    sv('rect', { x: cx + W / 2 - 50, y: bottom - 14, width: 40, height: 14, fill: edge }),
    sv('rect', { x: cx - W / 2, y: top, width: W, height: bottom - 14 - top, rx: 10, fill: steel, stroke: edge, 'stroke-width': 3 }),
  );
  // 顶部开口（龙门爪进出）与滑门
  root.append(sv('rect', { x: cx - 110, y: top - 3, width: 220, height: 10, fill: dark }));
  // 对开滑门：加工时合拢盖住开口，原位时向两侧滑开
  const doorL = sv('rect', { x: cx - 112, y: top - 10, width: 112, height: 14, rx: 3, fill: '#9aa5b4', stroke: edge, 'stroke-width': 2, class: 'pm-move' });
  const doorR = sv('rect', { x: cx, y: top - 10, width: 112, height: 14, rx: 3, fill: '#9aa5b4', stroke: edge, 'stroke-width': 2, class: 'pm-move' });
  root.append(doorL, doorR);
  // 观察窗（加工区）
  const winTop = cy - 165, winBot = cy + 95;
  root.append(sv('rect', { x: cx - 200, y: winTop, width: 400, height: winBot - winTop, rx: 8, fill: dark, stroke: edge, 'stroke-width': 3 }));
  // 主轴箱 + 卡盘（SVG 左侧）
  root.append(sv('rect', { x: cx - 196, y: cy - 70, width: 70, height: 140, fill: '#8a96a6' }));
  const chuck = g();
  chuck.append(sv('rect', { x: cx - half - 52, y: cy - 48, width: 40, height: 96, rx: 4, fill: '#b8c2cf' }));
  const spin = g({ class: '' });
  for (let i = -3; i <= 2; i++) spin.append(sv('line', { x1: cx - half - 50, x2: cx - half - 14, y1: cy + i * 18, y2: cy + i * 18, stroke: '#7a8594', 'stroke-width': 3 }));
  const clip = sv('clipPath', { id: 'pm-chuck-clip' });
  clip.append(sv('rect', { x: cx - half - 52, y: cy - 48, width: 40, height: 96 }));
  root.append(clip);
  spin.setAttribute('clip-path', 'url(#pm-chuck-clip)');
  chuck.append(spin);
  const jawU = sv('rect', { x: cx - half - 14, y: cy - r - 10, width: 22, height: 10, fill: '#e0e5eb', class: 'pm-move' });
  const jawD = sv('rect', { x: cx - half - 14, y: cy + r, width: 22, height: 10, fill: '#e0e5eb', class: 'pm-move' });
  chuck.append(jawU, jawD);
  root.append(chuck);
  // 尾座 + 顶尖（SVG 右侧）
  root.append(sv('rect', { x: cx + 120, y: cy - 50, width: 76, height: 120, fill: '#8a96a6' }));
  const quill = g({ class: 'pm-move' });
  quill.append(
    sv('rect', { x: cx + half + 18, y: cy - 14, width: 120 - half - 18 + 6, height: 28, fill: '#b8c2cf' }),
    sv('path', { d: `M${cx + half + 18} ${cy - 14} L${cx + half} ${cy} L${cx + half + 18} ${cy + 14} Z`, fill: '#e0e5eb' }),
  );
  root.append(quill);
  // 刀架（转子下方，沿转子走刀）
  const tool = g({ class: 'pm-move' });
  tool.append(
    sv('rect', { x: -30, y: r + 30, width: 60, height: 34, fill: '#8a96a6' }),
    sv('path', { d: `M-8 ${r + 30} L0 ${r + 4} L8 ${r + 30} Z`, fill: '#f0c419' }),
  );
  root.append(tool);
  // 导轨
  root.append(sv('rect', { x: cx - 190, y: cy + r + 64, width: 380, height: 8, fill: '#5b6573' }));
  // 灯塔
  const lamps = (['#d62828', '#f0c419', '#2e9e44'] as const).map((c, i) => sv('circle', { cx: cx - W / 2 + 30, cy: top - 70 + i * 24, r: 10, fill: c, opacity: 0.2 }));
  root.append(sv('rect', { x: cx - W / 2 + 18, y: top - 84, width: 24, height: 76, rx: 4, fill: '#3a4048' }), sv('rect', { x: cx - W / 2 + 27, y: top - 10, width: 6, height: 12, fill: edge }), ...lamps);
  // 操作面板
  root.append(
    sv('rect', { x: cx - 100, y: top + 26, width: 200, height: 46, rx: 6, fill: '#4a5361' }),
    sv('text', { x: cx, y: top + 58, 'text-anchor': 'middle', 'font-size': 26, fill: '#e8eaed' }, '外圆精车机'),
  );
  return {
    root,
    update(m) {
      const on = clamped(m);
      doorL.setAttribute('transform', on ? '' : 'translate(-112 0)');
      doorR.setAttribute('transform', on ? '' : 'translate(112 0)');
      spin.setAttribute('class', on ? 'pm-spin' : '');
      jawU.setAttribute('transform', on ? '' : 'translate(0 -14)');
      jawD.setAttribute('transform', on ? '' : 'translate(0 14)');
      quill.setAttribute('transform', on ? '' : 'translate(34 0)');
      // 刀尖：加工中从尾座端走到卡盘端；原位时退到右下
      const tx = on ? cx + half - progress(m) * 2 * half : cx + 160;
      tool.setAttribute('transform', `translate(${tx} ${cy + (on ? 0 : 26)})`);
      const lit = m.state === 'fault' || m.state === 'estop' ? 0 : m.state === 'processing' ? 2 : 1;
      lamps.forEach((l, i) => { l.setAttribute('opacity', i === lit ? '1' : '0.2'); l.setAttribute('class', i === lit && lit === 0 ? 'pm-blink' : ''); });
    },
  };
};

// ---------- B：机构线框 ----------
// 不画外壳，工程图风格：中心线、主轴/卡盘、尾座、刀尖的轮廓线和尺寸标注（Ø×L、加工位 X、下降深度），
// 方便核对爪、转子、卡盘是否对中；夹紧/松开、走刀同样有动作。
const drawB: Draw = (L, floorY) => {
  const { cx, cy, half, r } = axis(L);
  const root = g({ 'data-testid': 'machine-proto', 'data-variant': 'B', fill: 'none', stroke: 'currentColor', 'stroke-width': 2.5 });
  root.append(sv('style', {}, STYLE));
  const thin = { 'stroke-width': 1.5, opacity: 0.6 };
  // 中心线（点划线）
  root.append(
    sv('line', { x1: cx - 230, x2: cx + 230, y1: cy, y2: cy, 'stroke-dasharray': '24 6 4 6', ...thin }),
    sv('line', { x1: cx, x2: cx, y1: projectY(0), y2: floorY + 90, 'stroke-dasharray': '24 6 4 6', ...thin }),
  );
  // 床身
  root.append(sv('path', { d: `M${cx - 220} ${cy + 80} H${cx + 220} V${floorY + 80} H${cx - 220} Z` }));
  root.append(sv('path', { d: `M${cx - 220} ${cy + 80} L${cx - 200} ${floorY + 80} M${cx - 180} ${cy + 80} L${cx - 160} ${floorY + 80} M${cx + 160} ${cy + 80} L${cx + 180} ${floorY + 80} M${cx + 200} ${cy + 80} L${cx + 220} ${floorY + 80}`, ...thin }));
  // 主轴箱 + 卡盘
  root.append(sv('rect', { x: cx - 210, y: cy - 80, width: 80, height: 160 }));
  root.append(sv('rect', { x: cx - half - 50, y: cy - 46, width: 36, height: 92 }));
  const jaws = g({ class: 'pm-move' });
  const jawU = sv('path', { d: `M${cx - half - 14} ${cy - r - 12} h24 v12 h-24 Z`, class: 'pm-move' });
  const jawD = sv('path', { d: `M${cx - half - 14} ${cy + r} h24 v12 h-24 Z`, class: 'pm-move' });
  jaws.append(jawU, jawD);
  root.append(jaws);
  const rot = sv('path', { d: `M${cx - half - 32} ${cy - 30} a 30 30 0 1 1 0 60`, ...thin, class: 'pm-blink', visibility: 'hidden' });
  root.append(rot);
  // 尾座 + 顶尖
  root.append(sv('rect', { x: cx + 130, y: cy - 60, width: 80, height: 140 }));
  const quill = g({ class: 'pm-move' });
  quill.append(sv('path', { d: `M${cx + 130} ${cy - 14} H${cx + half + 18} L${cx + half} ${cy} L${cx + half + 18} ${cy + 14} H${cx + 130}` }));
  root.append(quill);
  // 刀尖
  const tool = g({ class: 'pm-move' });
  tool.append(sv('path', { d: `M-20 ${r + 60} V${r + 24} L0 ${r + 2} L20 ${r + 24} V${r + 60}` }));
  root.append(tool);
  // 尺寸标注
  const dim = { 'font-size': 22, fill: 'currentColor', stroke: 'none', 'text-anchor': 'middle' };
  const dy = cy - r - 40;
  root.append(
    sv('path', { d: `M${cx - half} ${dy - 10} v20 M${cx + half} ${dy - 10} v20 M${cx - half} ${dy} H${cx + half}`, ...thin }),
    sv('text', { x: cx, y: dy - 10, ...dim }, `转子 Ø${L.rotor.diameter} × ${L.rotor.length}`),
    sv('path', { d: `M${cx + 240} ${projectY(0)} V${cy - r} M${cx + 232} ${cy - r} h16`, ...thin }),
    sv('text', { x: cx + 250, y: (projectY(0) + cy) / 2, ...dim, 'text-anchor': 'start' }, `下降 ${L.drops.process}`),
    sv('text', { x: cx, y: floorY + 110, ...dim }, '外圆精车机（机构示意）'),
  );
  return {
    root,
    update(m) {
      const on = clamped(m);
      jawU.setAttribute('transform', on ? '' : 'translate(0 -14)');
      jawD.setAttribute('transform', on ? '' : 'translate(0 14)');
      quill.setAttribute('transform', on ? '' : 'translate(34 0)');
      rot.setAttribute('visibility', on ? 'visible' : 'hidden');
      const tx = on ? cx + half - progress(m) * 2 * half : cx + 150;
      tool.setAttribute('transform', `translate(${tx} ${cy + (on ? 0 : 30)})`);
      root.setAttribute('stroke', m.state === 'fault' || m.state === 'estop' ? '#d62828' : 'currentColor');
    },
  };
};

// ---------- C：状态优先 ----------
// 简化轮廓，整机按状态着色（空闲灰/加工蓝/完成绿/异常红/急停橙），机身正面是大字状态 + 剩余时间进度条，
// 顶上一个开/关的门标识，转子槽旁写有无转子；机构只保留一个托住转子的 V 形槽。
const STATE_COLOR: Record<string, string> = { idle: '#7a8594', processing: '#0b6bcb', done: '#2e9e44', fault: '#d62828', estop: '#e07b00' };
const STATE_TEXT: Record<string, string> = { idle: '空闲 · 原位', processing: '加工中', done: '加工完成', fault: '异常', estop: '急停' };
const drawC: Draw = (L, floorY) => {
  const { cx, cy, half, r } = axis(L);
  const W = 400, top = cy - 220, bottom = floorY + 100;
  const root = g({ 'data-testid': 'machine-proto', 'data-variant': 'C' });
  root.append(sv('style', {}, STYLE));
  const body = sv('rect', { x: cx - W / 2, y: top, width: W, height: bottom - top, rx: 28, 'stroke-width': 4, 'fill-opacity': 0.15 });
  const slot = sv('path', { d: `M${cx - half - 20} ${cy - r - 10} V${cy + r + 6} H${cx + half + 20} V${cy - r - 10}`, fill: 'none', 'stroke-width': 4 });
  const vee = sv('path', { d: `M${cx - 40} ${cy + r + 6} L${cx} ${cy + r - 8} L${cx + 40} ${cy + r + 6}`, fill: 'none', 'stroke-width': 4 });
  const door = sv('text', { x: cx, y: top - 14, 'text-anchor': 'middle', 'font-size': 26, fill: 'currentColor' });
  const big = sv('text', { x: cx, y: top + 70, 'text-anchor': 'middle', 'font-size': 44, 'font-weight': 700 });
  const sub = sv('text', { x: cx, y: top + 108, 'text-anchor': 'middle', 'font-size': 24, fill: 'currentColor' });
  const barBg = sv('rect', { x: cx - W / 2 + 30, y: bottom - 46, width: W - 60, height: 20, rx: 10, fill: 'currentColor', opacity: 0.15 });
  const bar = sv('rect', { x: cx - W / 2 + 30, y: bottom - 46, height: 20, rx: 10, width: 0 });
  const roof = sv('path', { d: `M${cx - 110} ${top} H${cx + 110}`, 'stroke-width': 10, 'stroke-linecap': 'round' });
  root.append(body, roof, slot, vee, door, big, sub, barBg, bar);
  return {
    root,
    update(m) {
      const c = STATE_COLOR[m.state] ?? '#7a8594';
      body.setAttribute('fill', c); body.setAttribute('stroke', c);
      for (const e of [slot, vee]) e.setAttribute('stroke', c);
      big.setAttribute('fill', c);
      big.textContent = STATE_TEXT[m.state] ?? m.state;
      big.setAttribute('class', m.state === 'fault' || m.state === 'estop' ? 'pm-blink' : '');
      sub.textContent = `${m.hasRotor ? '有转子' : '无转子'}${m.state === 'processing' ? ` · 剩余 ${(m.remainingMs / 1000).toFixed(1)}s` : ''}`;
      const on = clamped(m);
      roof.setAttribute('stroke', on ? c : 'transparent');
      door.textContent = on ? '舱门 关' : '舱门 开 ↓ 可上下料';
      bar.setAttribute('fill', c);
      bar.setAttribute('width', String((W - 60) * (m.state === 'done' ? 1 : progress(m))));
    },
  };
};

export const VARIANTS: Record<string, { name: string; draw: Draw }> = {
  A: { name: '写实外壳', draw: drawA },
  B: { name: '机构线框', draw: drawB },
  C: { name: '状态优先', draw: drawC },
};
export const currentVariant = () => {
  const v = new URLSearchParams(location.search).get('variant');
  return v && VARIANTS[v] ? v : null;
};

/** 底部浮动切换条：← 上一个 · 当前 · 下一个 →；只在 URL 带 ?variant= 时出现，不会进正式页面。 */
export function mountSwitcher(onChange: () => void) {
  if (!currentVariant()) return;
  const keys = Object.keys(VARIANTS);
  const bar = document.createElement('div');
  bar.setAttribute('style', 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:99;display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:999px;background:#111;color:#fff;box-shadow:0 6px 24px rgba(0,0,0,.35);font:600 15px system-ui');
  const btn = (t: string, d: number) => {
    const b = document.createElement('button');
    b.textContent = t;
    b.setAttribute('style', 'background:#333;color:#fff;border:0;border-radius:999px');
    b.addEventListener('click', () => go(d));
    return b;
  };
  const label = document.createElement('span');
  label.setAttribute('style', 'min-width:150px;text-align:center');
  const go = (d: number) => {
    const cur = currentVariant()!;
    const next = keys[(keys.indexOf(cur) + d + keys.length) % keys.length];
    const u = new URL(location.href);
    u.searchParams.set('variant', next);
    history.replaceState(null, '', u);
    render();
    onChange();
  };
  const render = () => { const v = currentVariant()!; label.textContent = `原型 ${v}（${VARIANTS[v].name}）`; };
  bar.append(btn('←', -1), label, btn('→', 1));
  document.body.append(bar);
  render();
  addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'ArrowLeft') go(-1);
    if (e.key === 'ArrowRight') go(1);
  });
}
