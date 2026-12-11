import type { Layout } from '../../server/src/core/layout.ts';
import { app, el, send } from './common.ts';

/** 现场布局里一个数值字段：类型化的读写，不用字符串路径 */
interface Field { label: string; get: (l: Layout) => number; set: (l: Layout, v: number) => void }
const f = (label: string, get: Field['get'], set: Field['set']): Field => ({ label, get, set });

const FIELDS: Field[] = [
  f('横梁长度 mm', (l) => l.beamLength, (l, v) => { l.beamLength = v; }),
  f('Y1-Y2 间距 mm', (l) => l.y1y2Spacing, (l, v) => { l.y1y2Spacing = v; }),
  f('取料位 mm', (l) => l.stations.pickup, (l, v) => { l.stations.pickup = v; }),
  f('加工位 mm', (l) => l.stations.process, (l, v) => { l.stations.process = v; }),
  f('成品位 mm', (l) => l.stations.finish, (l, v) => { l.stations.finish = v; }),
  f('等待位 X mm', (l) => l.waitX, (l, v) => { l.waitX = v; }),
  f('X 右限位 mm', (l) => l.limits.xRight, (l, v) => { l.limits.xRight = v; }),
  f('X 左限位 mm', (l) => l.limits.xLeft, (l, v) => { l.limits.xLeft = v; }),
  f('Y 零位限位 mm', (l) => l.limits.yTop ?? 0, (l, v) => { l.limits.yTop = v; }),
  f('防撞位置 X mm', (l) => l.antiCollisionX, (l, v) => { l.antiCollisionX = v; }),
  f('爪对中容差 mm', (l) => l.clawTolerance.align, (l, v) => { l.clawTolerance.align = v; }),
  f('爪高度容差 mm', (l) => l.clawTolerance.depth, (l, v) => { l.clawTolerance.depth = v; }),
  f('端面检测高度带 mm', (l) => l.scanClearance ?? 5, (l, v) => { l.scanClearance = v; }),
  f('两端下降 mm', (l) => l.drops.end, (l, v) => { l.drops.end = v; }),
  f('加工位下降 mm', (l) => l.drops.process, (l, v) => { l.drops.process = v; }),
  f('转子直径 mm', (l) => l.rotor.diameter, (l, v) => { l.rotor.diameter = v; }),
  f('转子长度 mm', (l) => l.rotor.length, (l, v) => { l.rotor.length = v; }),
  f('激光偏移 mm', (l) => l.laser.offsetRight, (l, v) => { l.laser.offsetRight = v; }),
  f('量程下限 mm', (l) => l.laser.rangeMin, (l, v) => { l.laser.rangeMin = v; }),
  f('量程上限 mm', (l) => l.laser.rangeMax, (l, v) => { l.laser.rangeMax = v; }),
  f('激光高出爪尖 mm', (l) => l.laser.mountAbove, (l, v) => { l.laser.mountAbove = v; }),
  f('光斑直径 mm（0 = 点）', (l) => l.laser.spotDiameter ?? 0, (l, v) => { l.laser.spotDiameter = v; }),
  f('X 步数/mm', (l) => l.axes.x.stepsPerMm, (l, v) => { l.axes.x.stepsPerMm = v; }),
  f('X 最小行程 mm', (l) => l.axes.x.minMm, (l, v) => { l.axes.x.minMm = v; }),
  f('X 最大行程 mm', (l) => l.axes.x.maxMm, (l, v) => { l.axes.x.maxMm = v; }),
  f('Y1 步数/mm', (l) => l.axes.y1.stepsPerMm, (l, v) => { l.axes.y1.stepsPerMm = v; }),
  f('Y1 最小行程 mm', (l) => l.axes.y1.minMm, (l, v) => { l.axes.y1.minMm = v; }),
  f('Y1 最大行程 mm', (l) => l.axes.y1.maxMm, (l, v) => { l.axes.y1.maxMm = v; }),
  f('X 上电位置 mm', (l) => l.startMm.x, (l, v) => { l.startMm.x = v; }),
  f('Y1 上电位置 mm', (l) => l.startMm.y1, (l, v) => { l.startMm.y1 = v; }),
  f('Y2 上电位置 mm', (l) => l.startMm.y2, (l, v) => { l.startMm.y2 = v; }),
  f('加工时长 ms', (l) => l.machine.processMs, (l, v) => { l.machine.processMs = v; }),
  f('有无转子有效电平（固件原生 1）', (l) => l.machine.hasRotorActiveLevel, (l, v) => { l.machine.hasRotorActiveLevel = v === 0 ? 0 : 1; }),
  f('异常有效电平（固件原生 1）', (l) => l.machine.faultActiveLevel, (l, v) => { l.machine.faultActiveLevel = v === 0 ? 0 : 1; }),
  f('Y2 步数/mm', (l) => l.axes.y2.stepsPerMm, (l, v) => { l.axes.y2.stepsPerMm = v; }),
  f('Y2 最小行程 mm', (l) => l.axes.y2.minMm, (l, v) => { l.axes.y2.minMm = v; }),
  f('Y2 最大行程 mm', (l) => l.axes.y2.maxMm, (l, v) => { l.axes.y2.maxMm = v; }),
];

export function renderLayoutForm(body: HTMLElement) {
  body.replaceChildren();
  const layout = app.layout;
  if (!layout) return;
  const box = el('div', { 'data-layout': '1' });
  const g = el('div', { class: 'grid2' });
  const inputs: [Field, HTMLInputElement][] = FIELDS.map((fd) => {
    const label = el('label', { class: 'field' });
    const inp = el('input', { type: 'number', step: 'any', 'aria-label': fd.label }) as HTMLInputElement;
    inp.value = String(fd.get(layout));
    label.append(el('span', {}, fd.label), inp);
    g.append(label);
    return [fd, inp];
  });
  const msg = el('div', { class: 'err', role: 'alert', 'data-testid': 'layout-msg' });
  const save = el('button', {}, '保存布局');
  save.addEventListener('click', () => {
    const next = structuredClone(layout);
    for (const [fd, inp] of inputs) fd.set(next, Number(inp.value));
    msg.textContent = '';
    send({ kind: 'setLayout', layout: next });
  });
  box.append(g, el('p', { class: 'hint' }, '现场布局独立于固件参数，保存在服务端，所有设备共享。'), save, msg);
  body.append(box);
}
