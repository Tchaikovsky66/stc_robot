import { $, app, el, send, sendCmd, sv } from './common.ts';

export function renderFlow(body: HTMLElement) {
  body.replaceChildren();
  const box = el('div', { 'data-flow': '1' });
  const force = el('button', { 'data-testid': 'force-incoming', class: 'big' }, '强制来料');
  force.addEventListener('click', () => send({ kind: 'forceIncoming' }));
  box.append(force, el('p', { class: 'hint' }, '固件在等待位等右检测，按几何照不到取料位转子时用它继续：右检测强制为有效，直到 X 轴下一次移动（或 10 s 时限）后回到自动。'));
  const g = el('div', { class: 'grid2' });
  const btn = (label: string, op: Record<string, unknown>, id: string) => {
    const b = el('button', { 'data-testid': id }, label);
    b.addEventListener('click', () => send(op));
    g.append(b);
  };
  btn('放一个转子', { kind: 'feed' }, 'feed');
  btn('取走成品', { kind: 'takeFinished' }, 'take');
  const num = (label: string, id: string, value: number) => {
    const f = el('label', { class: 'field' });
    const i = el('input', { type: 'number', min: '0', 'aria-label': label, 'data-testid': id }) as HTMLInputElement;
    i.value = String(value);
    f.append(el('span', {}, label), i);
    g.append(f);
    return i;
  };
  const interval = num('放料间隔 ms', 'feed-interval', 10000);
  const delay = num('取走延时 ms', 'take-delay', 5000);
  const toggle = (label: string, id: string, op: () => Record<string, unknown>) => {
    const b = el('button', { 'data-testid': id }, label);
    b.addEventListener('click', () => send(op()));
    g.append(b);
  };
  toggle('开始定时放料', 'feeder-on', () => ({ kind: 'setFeeder', intervalMs: Number(interval.value) }));
  toggle('自动取走', 'takeaway-on', () => ({ kind: 'setTakeAway', delayMs: Number(delay.value) }));
  toggle('停止定时放料', 'feeder-off', () => ({ kind: 'setFeeder', intervalMs: null }));
  toggle('改为手动取走', 'takeaway-off', () => ({ kind: 'setTakeAway', delayMs: null }));
  box.append(g, el('div', { 'data-testid': 'flow-status', class: 'hint' }), el('h4', {}, '预置场景（独立验收传感器）'));
  const pg = el('div', { class: 'grid2' });
  for (const [name, label] of [['empty', '全空'], ['pickupLoaded', '取料位有转子'], ['finishOccupied', '成品位有转子'], ['pickupAndFinish', '两处都有']]) {
    const b = el('button', { 'data-preset': name }, label);
    b.addEventListener('click', () => send({ kind: 'preset', name }));
    pg.append(b);
  }
  box.append(pg);
  body.append(box);
}


export function updateFlow(body: HTMLElement) {
  if (!app.world) return;
  const f = app.world.flow;
  body.querySelector('[data-testid=flow-status]')!.textContent =
    `定时放料：${f.feederIntervalMs === null ? '关' : f.feederIntervalMs + ' ms'}；成品取走：${f.takeAwayDelayMs === null ? '手动' : f.takeAwayDelayMs + ' ms 后'}；转子 ${app.world.rotors.length} 个`;
}
