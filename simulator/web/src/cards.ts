import type { AxisName } from '../../server/src/core/layout.ts';
import { $, app, el, send, sendCmd, sv } from './common.ts';

// ---------- 轴卡片 ----------
const AXIS_LABEL: Record<AxisName, string> = { x: 'X 轴', y1: 'Y1', y2: 'Y2' };
const AXES: AxisName[] = ['x', 'y1', 'y2'];

export function buildCards() {
  const host = $('cards');
  for (const a of AXES) {
    const card = el('div', { class: 'card', 'data-testid': `card-${a}` });
    const h = el('h3');
    h.append(el('span', {}, AXIS_LABEL[a]));
    const vals = el('span');
    vals.append(el('span', { 'data-testid': 'steps' }), document.createTextNode(' / '), el('span', { 'data-testid': 'mm' }));
    h.append(vals);
    card.append(h);
    const row = el('div', { class: 'row' });
    for (const d of [-10, -1, 1, 10]) {
      const b = el('button', {}, `${d > 0 ? '+' : ''}${d}mm`);
      b.addEventListener('click', () => app.world && send({ kind: 'manualMove', axis: a, mm: app.world.axes[a].mm + d }));
      row.append(b);
    }
    card.append(row);
    const slider = el('input', { type: 'range', step: '1', 'aria-label': `${AXIS_LABEL[a]}位置` }) as HTMLInputElement;
    slider.dataset.axis = a;
    slider.addEventListener('input', () => send({ kind: 'manualMove', axis: a, mm: Number(slider.value) }));
    card.append(slider);
    host.append(card);
  }
}

export function updateCards() {
  if (!app.world || !app.layout) return;
  for (const a of AXES) {
    const card = document.querySelector(`[data-testid=card-${a}]`)!;
    card.querySelector('[data-testid=steps]')!.textContent = `${app.world.axes[a].steps} 步`;
    card.querySelector('[data-testid=mm]')!.textContent = `${app.world.axes[a].mm.toFixed(1)} mm`;
    const s = card.querySelector('input[type=range]') as HTMLInputElement;
    s.min = String(app.layout.axes[a].minMm);
    s.max = String(app.layout.axes[a].maxMm);
    s.value = String(app.world.axes[a].mm);
  }
}

