// 正视图里的加工设备（外圆精车机）：状态优先的简化外形。
// 整机按状态着色，正面大字写状态、下方进度条显示加工进度，顶部写是否在原位可上下料；
// 机构只保留托住转子的 V 形槽。外形尺寸以加工位上转子的中心线为基准（1 单位 = 1mm）。
import type { Layout } from '../../server/src/core/layout.ts';
import type { MachineWorld } from '../../server/src/core/simulation.ts';
import { MACHINE_BELOW_FLOOR, projectX, projectY } from './geometry.ts';
import { sv } from './common.ts';
import { MACHINE_STATE } from './tab-machine.ts';

const STATE_COLOR: Record<MachineWorld['state'], string> = {
  idle: '#7a8594', processing: '#0b6bcb', done: '#2e9e44', fault: '#d62828', estop: '#e07b00',
};
const WIDTH = 400;
/** 机身顶部在转子顶面上方多少 mm */
const ABOVE_ROTOR = 200;

export interface MachineView { root: SVGGElement; update(m: MachineWorld): void }

/** 加工进度 0–1：加工中按剩余时间推算，完成为 1，其余为 0 */
export function machineProgress(m: MachineWorld): number {
  if (m.state === 'done') return 1;
  if (m.state !== 'processing' || m.processMs <= 0) return 0;
  return Math.min(1, Math.max(0, 1 - m.remainingMs / m.processMs));
}

export function drawMachine(L: Layout, floorY: number): MachineView {
  const cx = projectX(L, L.stations.process);
  const r = L.rotor.diameter / 2, half = L.rotor.length / 2;
  const rotorTop = projectY(L.drops.process);
  const top = rotorTop - ABOVE_ROTOR, bottom = floorY + MACHINE_BELOW_FLOOR, left = cx - WIDTH / 2;
  const barW = WIDTH - 60;

  const root = sv('g', { 'data-testid': 'machine', class: 'machine' }) as SVGGElement;
  const body = sv('rect', { x: left, y: top, width: WIDTH, height: bottom - top, rx: 28, 'stroke-width': 4, 'fill-opacity': 0.15 });
  const roof = sv('line', { x1: cx - 110, x2: cx + 110, y1: top, y2: top, 'stroke-width': 10, 'stroke-linecap': 'round' });
  const home = sv('text', { x: cx, y: top - 14, 'text-anchor': 'middle', 'font-size': 26, fill: 'currentColor', 'data-testid': 'machine-home' });
  const label = sv('text', { x: cx, y: top + 70, 'text-anchor': 'middle', 'font-size': 44, 'font-weight': 700, 'data-testid': 'machine-label' });
  const detail = sv('text', { x: cx, y: top + 108, 'text-anchor': 'middle', 'font-size': 24, fill: 'currentColor', 'data-testid': 'machine-detail' });
  const slot = sv('path', { d: `M${cx - half - 20} ${rotorTop - 10} V${rotorTop + 2 * r + 6} H${cx + half + 20} V${rotorTop - 10}`, fill: 'none', 'stroke-width': 4 });
  const vee = sv('path', { d: `M${cx - 40} ${rotorTop + 2 * r + 6} L${cx} ${rotorTop + 2 * r - 8} L${cx + 40} ${rotorTop + 2 * r + 6}`, fill: 'none', 'stroke-width': 4 });
  const barBg = sv('rect', { x: left + 30, y: bottom - 46, width: barW, height: 20, rx: 10, fill: 'currentColor', opacity: 0.15 });
  const bar = sv('rect', { x: left + 30, y: bottom - 46, width: 0, height: 20, rx: 10, 'data-testid': 'machine-progress' });
  root.append(body, roof, home, label, detail, slot, vee, barBg, bar);

  return {
    root,
    update(m) {
      const c = STATE_COLOR[m.state] ?? STATE_COLOR.idle;
      root.setAttribute('data-state', m.state);
      root.classList.toggle('machine-alarm', m.state === 'fault' || m.state === 'estop');
      body.setAttribute('fill', c);
      body.setAttribute('stroke', c);
      for (const e of [slot, vee]) e.setAttribute('stroke', c);
      roof.setAttribute('stroke', m.home ? 'transparent' : c);
      label.setAttribute('fill', c);
      label.textContent = MACHINE_STATE[m.state] ?? m.state;
      detail.textContent = `${m.hasRotor ? '有转子' : '无转子'}${m.state === 'processing' ? ` · 剩余 ${(m.remainingMs / 1000).toFixed(1)}s` : ''}`;
      home.textContent = m.home ? '原位 ↓ 可上下料' : '不在原位';
      const p = machineProgress(m);
      bar.setAttribute('fill', c);
      bar.setAttribute('width', String(barW * p));
      bar.setAttribute('data-progress', String(+p.toFixed(3)));
    },
  };
}
