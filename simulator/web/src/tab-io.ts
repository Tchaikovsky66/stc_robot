import { OUTPUTS, type OutputName } from '../../server/src/core/io.ts';
import type { ClawName, ForceMode } from '../../server/src/core/simulation.ts';
import { app, el, send } from './common.ts';

const CLAWS: [ClawName, string][] = [['right', '右爪'], ['left', '左爪']];
/** 12 路回送信号都可强制：标签取自 io.ts，三路握手信号补充 ON 的含义 */
const ON_HINT: Partial<Record<OutputName, string>> = {
  machineHasRotor: '（ON = 有转子）', machineFault: '（ON = 异常）', machineHome: '（ON = 在原位）',
};
const SENSORS: [OutputName, string][] = OUTPUTS.map((o) => [o.name, `${o.pin} ${o.label}${ON_HINT[o.name] ?? ''}`]);
const MODES: [ForceMode, string][] = [['auto', '自动'], ['on', '强制 ON'], ['off', '强制 OFF']];

/** IO 标签页：爪按钮、12 路强制、电平列表、输入边沿 */
export function renderIo(body: HTMLElement, rebuild: boolean) {
  if (rebuild || !body.querySelector('[data-io]')) {
    body.replaceChildren();
    const box = el('div', { 'data-io': '1' });
    const g = el('div', { class: 'grid2' });
    for (const [c, label] of CLAWS) {
      const b = el('button', { 'data-claw': c, 'aria-pressed': 'false' }, label);
      b.addEventListener('click', () => app.world && send({ kind: 'setClaw', claw: c, grip: !app.world.claws[c] }));
      g.append(b);
    }
    box.append(g, el('h4', {}, '回送信号（强制：ON = 信号有效，OFF = 无效）'));
    for (const [s, label] of SENSORS) {
      const row = el('div', { class: 'card' });
      row.append(el('div', {}, label));
      const r = el('div', { class: 'row' });
      for (const [m, mlabel] of MODES) {
        const b = el('button', { 'data-sensor': s, 'data-mode': m }, mlabel);
        b.addEventListener('click', () => send({ kind: 'forceSensor', sensor: s, mode: m }));
        r.append(b);
      }
      row.append(r);
      box.append(row);
    }
    box.append(el('h4', {}, 'IO 电平（灯亮 = 信号有效；有效电平按各信号极性，默认除有无转子/异常外 0 有效）'), el('div', { 'data-testid': 'io-list' }), el('h4', {}, '最近输入边沿（微秒时间戳；握手脉冲应相差约 20000 µs）'), el('div', { 'data-testid': 'edge-list' }));
    body.append(box);
  }
  if (!app.world) return;
  updateIoList(body.querySelector('[data-testid=io-list]')!);
  updateEdgeList(body.querySelector('[data-testid=edge-list]')!);
  for (const [c, label] of CLAWS) {
    const b = body.querySelector(`[data-claw=${c}]`)!;
    b.setAttribute('aria-pressed', String(app.world.claws[c]));
    b.classList.toggle('on', app.world.claws[c]);
    b.textContent = `${label}：${app.world.claws[c] ? '抓取' : '释放'}`;
    b.setAttribute('aria-label', label);
  }
  for (const b of body.querySelectorAll('[data-sensor]')) {
    const on = app.world.forced[(b as HTMLElement).dataset.sensor as OutputName] === (b as HTMLElement).dataset.mode;
    b.classList.toggle('on', on);
  }
}

function updateIoList(host: Element) {
  if (!app.world) return;
  if (host.children.length !== app.world.io.length) {
    host.replaceChildren(...app.world.io.map((e) => {
      const row = el('div', { class: 'io-row', 'data-io-name': e.name });
      const text = el('span', { class: 'io-text' });
      text.append(el('span', {}, `${e.label}`), el('small', { class: 'hint' }, `${e.dir === 'in' ? '单片机输出' : '回送'} · 有效电平 ${e.activeLevel}`));
      row.append(el('span', { class: 'led' }), el('span', { class: 'io-pin' }, e.pin), text, el('span', { class: 'io-state' }), el('span', { class: 'io-lvl' }));
      return row;
    }));
  }
  app.world.io.forEach((e, i) => {
    const row = host.children[i]!;
    // 灯亮 = 信号有效（按该信号自己的极性），不是“电平为 1”
    row.querySelector('.led')!.className = `led ${e.active === null ? '' : e.active ? 'active' : 'inactive'}`;
    row.querySelector('.io-state')!.textContent = e.active === null ? '—' : e.active ? '有效' : '无效';
    row.querySelector('.io-lvl')!.textContent = e.level === null ? '—' : String(e.level);
    row.setAttribute('data-level', e.level === null ? '' : String(e.level));
    row.setAttribute('data-active', e.active === null ? '' : String(e.active));
  });
}

function updateEdgeList(host: Element) {
  if (!app.world) return;
  const es = app.world.bridge.edges.slice(-10).reverse();
  const lines = es.map((e, i) => {
    const prev = app.world!.bridge.edges[app.world!.bridge.edges.length - 1 - i - 1];
    const dt = prev ? `  +${e.tUs - prev.tUs} µs` : '';
    return `${e.tUs} µs  ${e.name} → ${e.level}${dt}`;
  });
  host.textContent = lines.join('\n') || '（尚无边沿）';
  (host as HTMLElement).style.whiteSpace = 'pre-wrap';
  (host as HTMLElement).style.fontFamily = 'ui-monospace, monospace';
  (host as HTMLElement).style.fontSize = '.8rem';
}

