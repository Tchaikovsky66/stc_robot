import { $, app, el, send, sendCmd, sv } from './common.ts';

// ---------- 虚拟加工设备 ----------
export const MACHINE_STATE: Record<string, string> = { idle: '空闲（原位）', processing: '加工中', done: '完成（原位）', fault: '异常', estop: '急停（原位）' };
export function renderMachine(body: HTMLElement) {
  body.replaceChildren();
  const box = el('div', { 'data-machine': '1' });
  box.append(el('div', { class: 'machine-state', 'data-testid': 'machine-state' }), el('div', { 'data-testid': 'machine-remaining' }), el('div', { 'data-testid': 'machine-rotor' }));
  const g = el('div', { class: 'grid2' });
  const inject = el('button', { 'data-testid': 'machine-inject' }, '注入异常');
  inject.addEventListener('click', () => send({ kind: 'injectFault' }));
  const clear = el('button', { 'data-testid': 'machine-clear' }, '清除异常');
  clear.addEventListener('click', () => send({ kind: 'clearFault' }));
  g.append(inject, clear);
  box.append(g, el('p', { class: 'hint' }, '单片机发 20ms 低脉冲（P2.4 启动、P2.3 急停）驱动设备。加工时长、有无转子/异常的有效电平在“现场布局”里设置；信号强制在 IO 标签页。'));
  body.append(box);
}
export function updateMachine(body: HTMLElement) {
  if (!app.world) return;
  const m = app.world.machine;
  const q = (id: string) => body.querySelector(`[data-testid=${id}]`) as HTMLElement | null;
  q('machine-state')!.textContent = MACHINE_STATE[m.state] ?? m.state;
  q('machine-remaining')!.textContent = m.state === 'processing'
    ? `剩余 ${(m.remainingMs / 1000).toFixed(1)} s / 共 ${(m.processMs / 1000).toFixed(1)} s`
    : `加工时长 ${(m.processMs / 1000).toFixed(1)} s`;
  q('machine-rotor')!.textContent = `设备内${m.hasRotor ? '有' : '没有'}转子；${m.home ? '在原位' : '不在原位'}`;
}

