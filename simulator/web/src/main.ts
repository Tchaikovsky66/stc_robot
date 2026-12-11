import type { Layout, AxisName } from '../../server/src/core/layout.ts';
import type { WorldState, ClawName, SensorName, ForceMode } from '../../server/src/core/simulation.ts';
import { renderCurves } from './curves.ts';
import { BEAM_Y, defaultViewBox, projectX, projectY } from './geometry.ts';

const NS = 'http://www.w3.org/2000/svg';
let world: WorldState | undefined;
let serverT = 0;
let layout: Layout | undefined;
interface Session {
  mode: 'live' | 'manual' | 'replay';
  recording: { active: boolean; file: string | null; count: number };
  replay: null | { positionMs: number; durationMs: number; playing: boolean; speed: number };
  recordings: string[];
}
let session: Session | undefined;
let seeking = false; // 正在拖动进度条时不被服务端推送覆盖
let ws: WebSocket;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const el = (tag: string, attrs: Record<string, string> = {}, text?: string) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
};
const sv = (tag: string, attrs: Record<string, string | number> = {}, text?: string) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
};

function send(op: Record<string, unknown>) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'op', op }));
}

function sendCmd(type: 'record' | 'replay', cmd: string, extra: Record<string, unknown> = {}) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type, cmd, ...extra }));
}

// ---------- 轴卡片 ----------
const AXIS_LABEL: Record<AxisName, string> = { x: 'X 轴', y1: 'Y1', y2: 'Y2' };
const AXES: AxisName[] = ['x', 'y1', 'y2'];

function buildCards() {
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
      b.addEventListener('click', () => world && send({ kind: 'manualMove', axis: a, mm: world.axes[a].mm + d }));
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

function updateCards() {
  if (!world || !layout) return;
  for (const a of AXES) {
    const card = document.querySelector(`[data-testid=card-${a}]`)!;
    card.querySelector('[data-testid=steps]')!.textContent = `${world.axes[a].steps} 步`;
    card.querySelector('[data-testid=mm]')!.textContent = `${world.axes[a].mm.toFixed(1)} mm`;
    const s = card.querySelector('input[type=range]') as HTMLInputElement;
    s.min = String(layout.axes[a].minMm);
    s.max = String(layout.axes[a].maxMm);
    s.value = String(world.axes[a].mm);
  }
}

// ---------- 正视图 ----------
const view = document.getElementById('view') as unknown as SVGSVGElement;
let vb: [number, number, number, number] = [0, 0, 1, 1];
let baseVb = vb;
let drawnLayout = '';
let accidentLayer: SVGGElement, antiText: SVGTextElement, machineText: SVGTextElement;
let rotorLayer: SVGGElement, upstreamIcon: SVGGElement, downstreamIcon: SVGGElement;
let gantry: SVGGElement, y1rod: SVGRectElement, y2rod: SVGRectElement, claw1: SVGRectElement, claw2: SVGRectElement;

const setVb = () => view.setAttribute('viewBox', vb.map((n) => +n.toFixed(2)).join(' '));

function drawScene() {
  if (!layout) return;
  const L = layout;
  view.replaceChildren();
  const floorY = projectY(L.axes.y1.maxMm) + 40;
  const fg = '#7a8594';
  view.append(
    sv('rect', { x: projectX(L, L.limits.xLeft) - 20, y: BEAM_Y - 24, width: L.beamLength, height: 24, fill: '#9aa5b4', 'data-testid': 'beam' }),
    sv('line', { x1: -40, x2: L.beamLength + 40, y1: floorY, y2: floorY, stroke: fg, 'stroke-width': 3 }),
  );
  const stations: [string, number, string][] = [
    ['取料位', L.stations.pickup, '0'],
    ['加工位', L.stations.process, String(L.stations.process)],
    ['成品位', L.stations.finish, String(L.stations.finish)],
  ];
  for (const [name, wx, mm] of stations) {
    const x = projectX(L, wx);
    view.append(
      sv('line', { x1: x, x2: x, y1: BEAM_Y, y2: floorY, stroke: fg, 'stroke-dasharray': '6 8', 'stroke-width': 2 }),
      sv('text', { x, y: floorY + 30, 'text-anchor': 'middle', 'font-size': 26, fill: 'currentColor' }, `${name} ${mm}`),
    );
  }
  // 加工设备示意（按比例的占位外形）
  view.append(sv('rect', { x: projectX(L, L.stations.process) - 120, y: floorY - 260, width: 240, height: 260, fill: 'none', stroke: fg, 'stroke-width': 3, 'stroke-dasharray': '2 6' }));
  machineText = sv('text', { x: projectX(L, L.stations.process), y: floorY - 270, 'text-anchor': 'middle', 'font-size': 26, fill: 'currentColor', 'data-testid': 'machine-label' }) as SVGTextElement;
  view.append(machineText);
  const wx = projectX(L, L.waitX);
  view.append(sv('text', { x: wx, y: BEAM_Y - 34, 'text-anchor': 'middle', 'font-size': 24, fill: 'currentColor' }, `等待位 X=${L.waitX}`));

  rotorLayer = sv('g', { 'data-testid': 'rotors' }) as SVGGElement;
  view.append(rotorLayer);
  // 上下游机械手：简化动画，在取料位上方、成品位上方
  const robot = (wx: number, testid: string, label: string) => {
    const g = sv('g', { 'data-testid': testid, transform: `translate(${projectX(L, wx)} ${BEAM_Y - 8})`, opacity: 0.35 }) as SVGGElement;
    g.append(sv('rect', { x: -26, y: -30, width: 52, height: 30, rx: 6, fill: '#6b7686' }), sv('line', { x1: 0, x2: 0, y1: 0, y2: 40, stroke: '#6b7686', 'stroke-width': 8 }),
      sv('text', { x: 0, y: -38, 'text-anchor': 'middle', 'font-size': 22, fill: 'currentColor' }, label));
    view.append(g);
    return g;
  };
  upstreamIcon = robot(L.stations.pickup, 'upstream', '上游机械手');
  downstreamIcon = robot(L.stations.finish, 'downstream', '下游机械手');
  gantry = sv('g', { 'data-testid': 'gantry' }) as SVGGElement;
  y1rod = sv('rect', { width: 14, fill: '#2f6fbd', 'data-testid': 'y1' }) as SVGRectElement;
  y2rod = sv('rect', { width: 14, fill: '#2f6fbd', 'data-testid': 'y2' }) as SVGRectElement;
  claw1 = sv('rect', { width: 70, height: 20, fill: '#c62828', 'data-testid': 'claw-right' }) as SVGRectElement;
  claw2 = sv('rect', { width: 70, height: 20, fill: '#c62828', 'data-testid': 'claw-left' }) as SVGRectElement;
  gantry.append(
    sv('rect', { x: -40 - L.y1y2Spacing, y: BEAM_Y - 24, width: L.y1y2Spacing + 80, height: 24, fill: '#2f6fbd' }),
    y1rod, y2rod, claw1, claw2,
  );
  view.append(gantry);
  accidentLayer = sv('g', { 'data-testid': 'accidents' }) as SVGGElement;
  antiText = sv('text', { x: projectX(L, L.antiCollisionX), y: BEAM_Y - 34, 'text-anchor': 'middle', 'font-size': 24, fill: 'currentColor', 'data-testid': 'anti-collision' }) as SVGTextElement;
  view.append(accidentLayer, antiText);
  baseVb = defaultViewBox(L);
  if (vb[2] === 1) vb = [...baseVb];
  setVb();
}

const FLOW_MS = 1200;
function updateScene() {
  if (!world || !layout) return;
  const L = layout;
  rotorLayer.replaceChildren(...world.rotors.map((r) => {
    const cx = projectX(L, r.x);
    const rect = sv('rect', {
      x: cx - L.rotor.length / 2, y: projectY(r.topY), width: L.rotor.length, height: L.rotor.diameter, rx: 6, fill: '#d98a2b',
      'data-testid': 'rotor', 'data-place': r.place.kind === 'station' ? r.place.station : r.place.claw, 'data-id': r.id,
    });
    return rect;
  }));
  accidentLayer.replaceChildren(...world.accidents.map((a) => {
    const g = sv('g', { 'data-testid': 'accident-mark', 'data-kind': a.kind, transform: `translate(${projectX(L, a.world.x)} ${projectY(a.world.y)})` });
    g.append(sv('circle', { r: 26, fill: 'rgba(214,40,40,0.25)', stroke: '#d62828', 'stroke-width': 4 }),
      sv('path', { d: 'M-14 -14 L14 14 M14 -14 L-14 14', stroke: '#d62828', 'stroke-width': 5 }));
    return g;
  }));
  const mv = world.machine;
  machineText.textContent = `加工设备：${MACHINE_STATE[mv.state] ?? mv.state}${mv.state === 'processing' ? ` 剩余 ${(mv.remainingMs / 1000).toFixed(1)}s` : ''}`;
  machineText.setAttribute('fill', mv.state === 'fault' ? '#d62828' : 'currentColor');
  antiText.textContent = `防撞 ${world.antiCollision ? '已触发' : '正常'} X≥${L.antiCollisionX}`;
  antiText.setAttribute('fill', world.antiCollision ? '#d62828' : 'currentColor');
  const act = (g: SVGGElement, at: number | null) => g.setAttribute('opacity', at !== null && serverT - at < FLOW_MS && serverT >= at ? '1' : '0.35');
  act(upstreamIcon, world.flow.upstreamAt);
  act(downstreamIcon, world.flow.downstreamAt);
  // 机械手本体：Y1 在 X，Y2 在 X+间距（世界坐标），以 Y1 位置为锚点平移整个龙门架
  const x1 = projectX(layout, world.axes.x.mm);
  gantry.setAttribute('transform', `translate(${x1} 0)`);
  const put = (rod: SVGRectElement, claw: SVGRectElement, worldOffset: number, y: number, gripped: boolean) => {
    const cx = -worldOffset; // 相对 Y1 的 SVG 偏移（向左为负）
    rod.setAttribute('x', String(cx - 7));
    rod.setAttribute('y', String(BEAM_Y));
    rod.setAttribute('height', String(Math.max(y, 0)));
    claw.setAttribute('x', String(cx - 35));
    claw.setAttribute('y', String(BEAM_Y + y));
    claw.setAttribute('fill', gripped ? '#c62828' : '#2e7d32');
  };
  put(y1rod, claw1, 0, world.axes.y1.mm, world.claws.right);
  put(y2rod, claw2, layout.y1y2Spacing, world.axes.y2.mm, world.claws.left);
}

// 缩放与平移
function zoom(f: number, cx = vb[0] + vb[2] / 2, cy = vb[1] + vb[3] / 2) {
  const w = Math.min(Math.max(vb[2] * f, baseVb[2] / 8), baseVb[2] * 1.5);
  const h = w * (baseVb[3] / baseVb[2]);
  vb = [cx - (cx - vb[0]) * (w / vb[2]), cy - (cy - vb[1]) * (h / vb[3]), w, h];
  setVb();
}
function setupViewGestures() {
  $('zoomIn').addEventListener('click', () => zoom(0.8));
  $('zoomOut').addEventListener('click', () => zoom(1.25));
  $('zoomReset').addEventListener('click', () => { vb = [...baseVb]; setVb(); });
  const pts = new Map<number, { x: number; y: number }>();
  let pinch = 0;
  const toSvg = (px: number, py: number) => {
    const r = view.getBoundingClientRect();
    const s = Math.max(vb[2] / r.width, vb[3] / r.height); // preserveAspectRatio meet
    return { s, x: vb[0] + (px - r.left) * s, y: vb[1] + (py - r.top) * s };
  };
  view.addEventListener('pointerdown', (e) => { view.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); pinch = 0; });
  view.addEventListener('pointermove', (e) => {
    const prev = pts.get(e.pointerId);
    if (!prev) return;
    if (pts.size === 1) {
      const { s } = toSvg(0, 0);
      vb = [vb[0] - (e.clientX - prev.x) * s, vb[1] - (e.clientY - prev.y) * s, vb[2], vb[3]];
      setVb();
    }
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      const [p, q] = [...pts.values()] as [{ x: number; y: number }, { x: number; y: number }];
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (pinch) { const c = toSvg((p.x + q.x) / 2, (p.y + q.y) / 2); zoom(pinch / d, c.x, c.y); }
      pinch = d;
    }
  });
  const up = (e: PointerEvent) => { pts.delete(e.pointerId); pinch = 0; };
  view.addEventListener('pointerup', up);
  view.addEventListener('pointercancel', up);
  view.addEventListener('wheel', (e) => { e.preventDefault(); const c = toSvg(e.clientX, e.clientY); zoom(e.deltaY < 0 ? 0.9 : 1.1, c.x, c.y); }, { passive: false });
}

// ---------- 标签页 ----------
const TABS = ['IO', '供料', '加工设备', '事故', '曲线', '日志', '现场布局', '离线'];
let tab = 'IO';

function buildTabs() {
  const nav = $('tabs');
  nav.setAttribute('role', 'tablist');
  for (const t of TABS) {
    const b = el('button', { role: 'tab', 'aria-selected': String(t === tab) }, t);
    b.addEventListener('click', () => { tab = t; for (const x of nav.children) x.setAttribute('aria-selected', String(x.textContent === t)); renderTab(true); });
    nav.append(b);
  }
}

const CLAWS: [ClawName, string][] = [['right', '右爪'], ['left', '左爪']];
const SENSORS: [SensorName, string][] = [['rightDetect', '右检测'], ['leftDetect', '左检测'], ['finishSensor', '成品位传感器'], ['machineHasRotor', '加工设备有无转子（ON = 有转子）'], ['machineFault', '加工设备异常（ON = 异常）'], ['machineHome', '加工设备原位置（ON = 在原位）']];
const MODES: [ForceMode, string][] = [['auto', '自动'], ['on', '强制 ON'], ['off', '强制 OFF']];

function renderTab(rebuild: boolean) {
  const body = $('tabBody');
  if (tab === 'IO') {
    if (rebuild || !body.querySelector('[data-io]')) {
      body.replaceChildren();
      const box = el('div', { 'data-io': '1' });
      const g = el('div', { class: 'grid2' });
      for (const [c, label] of CLAWS) {
        const b = el('button', { 'data-claw': c, 'aria-pressed': 'false' }, label);
        b.addEventListener('click', () => world && send({ kind: 'setClaw', claw: c, grip: !world.claws[c] }));
        g.append(b);
      }
      box.append(g, el('h4', {}, '传感器（强制）'));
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
      box.append(el('h4', {}, 'IO 电平（回送输出 0 = 触发）'), el('div', { 'data-testid': 'io-list' }), el('h4', {}, '最近输入边沿（微秒时间戳；握手脉冲应相差约 20000 µs）'), el('div', { 'data-testid': 'edge-list' }));
      body.append(box);
    }
    if (world) {
      updateIoList(body.querySelector('[data-testid=io-list]')!);
      updateEdgeList(body.querySelector('[data-testid=edge-list]')!);
      for (const [c, label] of CLAWS) {
        const b = body.querySelector(`[data-claw=${c}]`)!;
        b.setAttribute('aria-pressed', String(world.claws[c]));
        b.classList.toggle('on', world.claws[c]);
        b.textContent = `${label}：${world.claws[c] ? '抓取' : '释放'}`;
        b.setAttribute('aria-label', label);
      }
      for (const b of body.querySelectorAll('[data-sensor]')) {
        const on = world.forced[(b as HTMLElement).dataset.sensor as SensorName] === (b as HTMLElement).dataset.mode;
        b.classList.toggle('on', on);
      }
    }
  } else if (tab === '供料') {
    if (rebuild || !body.querySelector('[data-flow]')) renderFlow(body);
    if (world) {
      const f = world.flow;
      body.querySelector('[data-testid=flow-status]')!.textContent =
        `定时放料：${f.feederIntervalMs === null ? '关' : f.feederIntervalMs + ' ms'}；成品取走：${f.takeAwayDelayMs === null ? '手动' : f.takeAwayDelayMs + ' ms 后'}；转子 ${world.rotors.length} 个`;
    }
  } else if (tab === '加工设备') {
    if (rebuild || !body.querySelector('[data-machine]')) renderMachine(body);
    if (world) updateMachine(body);
  } else if (tab === '事故') {
    if (rebuild || !body.querySelector('[data-accidents]')) {
      body.replaceChildren(el('div', { 'data-accidents': '1' }, ''));
      body.firstElementChild!.append(el('p', { 'data-testid': 'anti-status' }), el('div', { 'data-testid': 'accident-list' }));
    }
    if (world) {
      body.querySelector('[data-testid=anti-status]')!.textContent = `虚拟防撞传感器：${world.antiCollision ? '已触发' : '正常'}（回送位 P3.7 随之变化，固件暂不读，也先不接线）`;
      body.querySelector('[data-testid=accident-list]')!.replaceChildren(...(world.accidents.length
        ? [...world.accidents].reverse().map((a) => el('div', { class: 'card', style: 'border-color:#d62828;color:#d62828', 'data-testid': 'accident-row' }, `${(a.t / 1000).toFixed(2)}s  ${a.text}  @(${a.world.x.toFixed(0)}, ${a.world.y.toFixed(0)})`))
        : [el('p', { class: 'hint' }, '没有事故')]));
    }
  } else if (tab === '曲线') {
    renderCurves(body, world?.motion, rebuild);
  } else if (tab === '离线') {
    if (rebuild || !body.querySelector('[data-offline]')) renderOffline(body);
    updateOffline(body);
  } else if (tab === '现场布局') {
    if (rebuild || !body.querySelector('[data-layout]')) renderLayoutForm(body);
  } else if (rebuild) {
    body.replaceChildren(el('p', { class: 'hint' }, `${tab}：后续工单实现。`));
  }
}

function renderFlow(body: HTMLElement) {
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

// ---------- 虚拟加工设备 ----------
const MACHINE_STATE: Record<string, string> = { idle: '空闲（原位）', processing: '加工中', done: '完成（原位）', fault: '异常', estop: '急停（原位）' };
function renderMachine(body: HTMLElement) {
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
function updateMachine(body: HTMLElement) {
  if (!world) return;
  const m = world.machine;
  const q = (id: string) => body.querySelector(`[data-testid=${id}]`) as HTMLElement | null;
  q('machine-state')!.textContent = MACHINE_STATE[m.state] ?? m.state;
  q('machine-remaining')!.textContent = m.state === 'processing'
    ? `剩余 ${(m.remainingMs / 1000).toFixed(1)} s / 共 ${(m.processMs / 1000).toFixed(1)} s`
    : `加工时长 ${(m.processMs / 1000).toFixed(1)} s`;
  q('machine-rotor')!.textContent = `设备内${m.hasRotor ? '有' : '没有'}转子；${m.home ? '在原位' : '不在原位'}`;
}

// ---------- 离线：录制与回放 ----------
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];
const fmtMs = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

function renderOffline(body: HTMLElement) {
  body.replaceChildren();
  const box = el('div', { 'data-offline': '1' });
  // 录制
  const rec = el('div', { class: 'card', 'data-testid': 'rec-box' });
  rec.append(el('h4', {}, '录制实时运行'), el('div', { 'data-testid': 'rec-status' }));
  const recBtn = el('button', { 'data-testid': 'rec-toggle' });
  recBtn.addEventListener('click', () => sendCmd('record', session?.recording.active ? 'stop' : 'start'));
  rec.append(recBtn);
  // 回放
  const rp = el('div', { class: 'card', 'data-testid': 'replay-box' });
  rp.append(el('h4', {}, '回放'), el('div', { 'data-testid': 'replay-list' }));
  const ctl = el('div', { class: 'row', 'data-testid': 'replay-controls' });
  const play = el('button', { 'data-testid': 'replay-play' });
  play.addEventListener('click', () => sendCmd('replay', session?.replay?.playing ? 'pause' : 'play'));
  const speed = el('select', { 'aria-label': '回放速度', 'data-testid': 'replay-speed' }) as HTMLSelectElement;
  for (const v of SPEEDS) speed.append(el('option', { value: String(v) }, `${v}×`));
  speed.addEventListener('change', () => sendCmd('replay', 'speed', { speed: Number(speed.value) }));
  const exit = el('button', { 'data-testid': 'replay-exit' }, '退出回放');
  exit.addEventListener('click', () => sendCmd('replay', 'exit'));
  ctl.append(play, speed, exit);
  const slider = el('input', { type: 'range', min: '0', max: '0', step: '10', value: '0', 'aria-label': '回放进度', 'data-testid': 'replay-seek' }) as HTMLInputElement;
  slider.addEventListener('pointerdown', () => { seeking = true; });
  const done = () => { seeking = false; };
  slider.addEventListener('pointerup', done);
  slider.addEventListener('pointercancel', done);
  slider.addEventListener('input', () => sendCmd('replay', 'seek', { ms: Number(slider.value) }));
  rp.append(ctl, slider, el('div', { 'data-testid': 'replay-pos' }));
  box.append(rec, rp);
  body.append(box);
}

function updateOffline(body: HTMLElement) {
  if (!session) return;
  const q = (id: string) => body.querySelector(`[data-testid=${id}]`) as HTMLElement | null;
  const replaying = session.mode === 'replay';
  const recBox = q('rec-box')!;
  recBox.hidden = replaying;
  q('rec-status')!.textContent = session.recording.active ? `录制中：${session.recording.file}（${session.recording.count} 条）` : '未录制';
  const toggle = q('rec-toggle')!;
  toggle.textContent = session.recording.active ? '停止录制' : '开始录制';
  toggle.classList.toggle('on', session.recording.active);
  // 文件列表（回放中也可切换）
  const list = q('replay-list')!;
  const key = session.recordings.join('|');
  if (list.dataset.key !== key) {
    list.dataset.key = key;
    list.replaceChildren(...(session.recordings.length ? session.recordings : []).map((f) => {
      const b = el('button', { 'data-file': f }, `载入 ${f}`);
      b.addEventListener('click', () => sendCmd('replay', 'load', { file: f }));
      return b;
    }));
    if (!session.recordings.length) list.textContent = '（还没有录制文件）';
  }
  const ctl = q('replay-controls')!;
  const slider = q('replay-seek') as HTMLInputElement;
  ctl.hidden = slider.hidden = q('replay-pos')!.hidden = !replaying;
  if (!replaying || !session.replay) return;
  const r = session.replay;
  q('replay-play')!.textContent = r.playing ? '暂停' : '播放';
  q('replay-play')!.classList.toggle('on', r.playing);
  (q('replay-speed') as HTMLSelectElement).value = String(r.speed);
  slider.max = String(r.durationMs);
  if (!seeking) slider.value = String(r.positionMs);
  q('replay-pos')!.textContent = `${fmtMs(r.positionMs)} / ${fmtMs(r.durationMs)}`;
}

function updateIoList(host: Element) {
  if (!world) return;
  if (host.children.length !== world.io.length) {
    host.replaceChildren(...world.io.map((e) => {
      const row = el('div', { class: 'io-row', 'data-io-name': e.name });
      row.append(el('span', { class: 'led' }), el('span', { class: 'io-pin' }, e.pin), el('span', {}, `${e.label}（${e.dir === 'in' ? '单片机输出' : '回送'}）`), el('span', { class: 'io-lvl' }));
      return row;
    }));
  }
  world.io.forEach((e, i) => {
    const row = host.children[i]!;
    const led = row.querySelector('.led')!;
    led.className = `led ${e.level === null ? '' : 'l' + e.level}`;
    row.querySelector('.io-lvl')!.textContent = e.level === null ? '—' : String(e.level);
    row.setAttribute('data-level', e.level === null ? '' : String(e.level));
  });
}

function updateEdgeList(host: Element) {
  if (!world) return;
  const es = world.bridge.edges.slice(-10).reverse();
  const lines = es.map((e, i) => {
    const prev = world!.bridge.edges[world!.bridge.edges.length - 1 - i - 1];
    const dt = prev ? `  +${e.tUs - prev.tUs} µs` : '';
    return `${e.tUs} µs  ${e.name} → ${e.level}${dt}`;
  });
  host.textContent = lines.join('\n') || '（尚无边沿）';
  (host as HTMLElement).style.whiteSpace = 'pre-wrap';
  (host as HTMLElement).style.fontFamily = 'ui-monospace, monospace';
  (host as HTMLElement).style.fontSize = '.8rem';
}

const modeLabel = () => (session?.mode === 'replay' ? '回放模式' : session?.mode === 'live' ? '实时模式' : '手动模式');
function updateScreen() {
  if (!world) return;
  const sc = world.screen;
  $('step').textContent = sc.page === null ? modeLabel() : `第${sc.page}页 ${sc.stepName ?? '（工程中无此页）'}`;
  const want = [0x0b, 0x24, 0x25].map((vp) => sc.vars.find((v) => v.vp === vp)).filter((v) => v);
  $('screenvars').textContent = want.map((v) => `${v!.name} ${v!.value}`).join(' · ');
}
function updateEstop() {
  const b = $('estop');
  const on = !!world?.estopPressed;
  b.setAttribute('aria-pressed', String(on));
  b.textContent = on ? '急停已按下（点击复位）' : '急停';
}
function updateStepBar() {
  updateEstop();
  if (!session) return;
  $('step').dataset.mode = session.mode;
  if (world && world.screen.page === null) $('step').textContent = modeLabel();
}

function updateBridge() {
  const b = $('bridge');
  if (!world) return;
  const br = world.bridge;
  let text: string;
  let bad = false;
  if (!br.link) { text = '桥接板：未连接'; bad = true; }
  else if (br.lastSnapshotT === null) { text = '桥接板：已连接，等待数据'; bad = true; }
  else {
    const age = Math.max(0, serverT - br.lastSnapshotT);
    bad = age > 500;
    text = `桥接板：已连接 · ${bad ? '数据已过期 ' + (age / 1000).toFixed(1) + ' s' : '数据 ' + Math.round(age) + ' ms 前'}`;
  }
  b.textContent = text;
  b.classList.toggle('bad', bad);
  b.dataset.state = !br.link ? 'down' : bad ? 'stale' : 'fresh';
}

// ---------- 现场布局 ----------
const FIELDS: [string, string][] = [
  ['beamLength', '横梁长度 mm'], ['y1y2Spacing', 'Y1-Y2 间距 mm'],
  ['stations.pickup', '取料位 mm'], ['stations.process', '加工位 mm'], ['stations.finish', '成品位 mm'],
  ['waitX', '等待位 X mm'], ['limits.xRight', 'X 右限位 mm'], ['limits.xLeft', 'X 左限位 mm'], ['limits.yTop', 'Y 零位限位 mm'], ['antiCollisionX', '防撞位置 X mm'], ['clawTolerance.align', '爪对中容差 mm'], ['clawTolerance.depth', '爪高度容差 mm'], ['scanClearance', '端面检测高度带 mm'],
  ['drops.end', '两端下降 mm'], ['drops.process', '加工位下降 mm'],
  ['rotor.diameter', '转子直径 mm'], ['rotor.length', '转子长度 mm'],
  ['laser.offsetRight', '激光偏移 mm'], ['laser.rangeMin', '量程下限 mm'], ['laser.rangeMax', '量程上限 mm'], ['laser.mountAbove', '激光高出爪尖 mm'], ['laser.spotDiameter', '光斑直径 mm（0 = 点）'],
  ['axes.x.stepsPerMm', 'X 步数/mm'], ['axes.x.minMm', 'X 最小行程 mm'], ['axes.x.maxMm', 'X 最大行程 mm'],
  ['axes.y1.stepsPerMm', 'Y1 步数/mm'], ['axes.y1.minMm', 'Y1 最小行程 mm'], ['axes.y1.maxMm', 'Y1 最大行程 mm'],
  ['startMm.x', 'X 上电位置 mm'], ['startMm.y1', 'Y1 上电位置 mm'], ['startMm.y2', 'Y2 上电位置 mm'],
  ['machine.processMs', '加工时长 ms'], ['machine.hasRotorActiveLevel', '有无转子有效电平（固件原生 1）'], ['machine.faultActiveLevel', '异常有效电平（固件原生 1）'],
  ['axes.y2.stepsPerMm', 'Y2 步数/mm'], ['axes.y2.minMm', 'Y2 最小行程 mm'], ['axes.y2.maxMm', 'Y2 最大行程 mm'],
];
const getPath = (o: any, p: string) => p.split('.').reduce((a, k) => a[k], o);
const setPath = (o: any, p: string, v: number) => { const ks = p.split('.'); const last = ks.pop()!; ks.reduce((a, k) => a[k], o)[last] = v; };

function renderLayoutForm(body: HTMLElement) {
  body.replaceChildren();
  if (!layout) return;
  const box = el('div', { 'data-layout': '1' });
  const g = el('div', { class: 'grid2' });
  for (const [path, label] of FIELDS) {
    const f = el('label', { class: 'field' });
    const inp = el('input', { type: 'number', step: 'any', 'aria-label': label, 'data-path': path }) as HTMLInputElement;
    inp.value = String(getPath(layout, path));
    f.append(el('span', {}, label), inp);
    g.append(f);
  }
  const msg = el('div', { class: 'err', role: 'alert', 'data-testid': 'layout-msg' });
  const save = el('button', {}, '保存布局');
  save.addEventListener('click', () => {
    const next = structuredClone(layout!);
    for (const inp of g.querySelectorAll('input')) setPath(next, inp.dataset.path!, Number(inp.value));
    msg.textContent = '';
    send({ kind: 'setLayout', layout: next });
  });
  box.append(g, el('p', { class: 'hint' }, '现场布局独立于固件参数，保存在服务端，所有设备共享。'), save, msg);
  body.append(box);
}

// ---------- 连接 ----------
function connect() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  ws.onopen = () => { $('conn').textContent = '已连接'; $('conn').classList.remove('bad'); };
  ws.onclose = () => { $('conn').textContent = '已断开，重连中…'; $('conn').classList.add('bad'); setTimeout(connect, 1000); };
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.type === 'error') {
      const t = document.querySelector('[data-testid=layout-msg]');
      if (t) t.textContent = m.error;
      return;
    }
    const layoutChanged = JSON.stringify(m.layout) !== drawnLayout;
    world = m.world;
    serverT = m.serverT ?? 0;
    layout = m.layout;
    session = m.session;
    updateStepBar();
    if (layoutChanged) {
      drawnLayout = JSON.stringify(m.layout);
      drawScene();
    }
    updateCards();
    updateScene();
    updateBridge();
    updateScreen();
    renderTab(layoutChanged && tab === '现场布局');
  };
}

$('estop').addEventListener('click', () => world && send({ kind: 'setEstop', pressed: !world.estopPressed }));
buildCards();
buildTabs();
setupViewGestures();
renderTab(true);
connect();
