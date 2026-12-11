import { BEAM_Y, defaultViewBox, projectX, projectY } from './geometry.ts';
import { $, app, sv } from './common.ts';
import { MACHINE_STATE } from './tab-machine.ts';
import { VARIANTS, currentVariant, type MachineDrawing } from './machine.prototype.ts'; // PROTOTYPE

// ---------- 正视图 ----------
const view = document.getElementById('view') as unknown as SVGSVGElement;
let vb: [number, number, number, number] = [0, 0, 1, 1];
let baseVb = vb;
let accidentLayer: SVGGElement, antiText: SVGTextElement, machineText: SVGTextElement;
let rotorLayer: SVGGElement, upstreamIcon: SVGGElement, downstreamIcon: SVGGElement;
let machineProto: MachineDrawing | null = null; // PROTOTYPE
let gantry: SVGGElement, y1rod: SVGRectElement, y2rod: SVGRectElement, claw1: SVGRectElement, claw2: SVGRectElement;

const setVb = () => view.setAttribute('viewBox', vb.map((n) => +n.toFixed(2)).join(' '));

export function drawScene() {
  if (!app.layout) return;
  const L = app.layout;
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
  const protoOn = !!currentVariant(); // PROTOTYPE：原型机身伸到地线下，加工位标签挪到机身下方
  for (const [name, wx, mm] of stations) {
    const x = projectX(L, wx);
    const ly = protoOn && name === '加工位' ? floorY + 150 : floorY + 30;
    view.append(
      sv('line', { x1: x, x2: x, y1: BEAM_Y, y2: floorY, stroke: fg, 'stroke-dasharray': '6 8', 'stroke-width': 2 }),
      sv('text', { x, y: ly, 'text-anchor': 'middle', 'font-size': 26, fill: 'currentColor' }, `${name} ${mm}`),
    );
  }
  // 加工设备示意（按比例的占位外形）
  const pv = currentVariant(); // PROTOTYPE：?variant= 时换成原型画法
  machineProto = pv ? VARIANTS[pv].draw(L, floorY) : null;
  if (machineProto) view.append(machineProto.root);
  else view.append(sv('rect', { x: projectX(L, L.stations.process) - 120, y: floorY - 260, width: 240, height: 260, fill: 'none', stroke: fg, 'stroke-width': 3, 'stroke-dasharray': '2 6' }));
  machineText = sv('text', { x: projectX(L, L.stations.process), y: machineProto ? projectY(L.drops.process) - 280 : floorY - 270, 'text-anchor': 'middle', 'font-size': 26, fill: 'currentColor', 'data-testid': 'machine-label' }) as SVGTextElement;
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
  if (machineProto) baseVb = [baseVb[0], baseVb[1], baseVb[2], baseVb[3] + 160]; // PROTOTYPE：机身伸到地线以下
  if (vb[2] === 1 || machineProto) vb = [...baseVb];
  setVb();
}

const FLOW_MS = 1200;
export function updateScene() {
  if (!app.world || !app.layout) return;
  const L = app.layout;
  rotorLayer.replaceChildren(...app.world.rotors.map((r) => {
    const cx = projectX(L, r.x);
    const rect = sv('rect', {
      x: cx - L.rotor.length / 2, y: projectY(r.topY), width: L.rotor.length, height: L.rotor.diameter, rx: 6, fill: '#d98a2b',
      'data-testid': 'rotor', 'data-place': r.place.kind === 'station' ? r.place.station : r.place.claw, 'data-id': r.id,
    });
    return rect;
  }));
  accidentLayer.replaceChildren(...app.world.accidents.map((a) => {
    const g = sv('g', { 'data-testid': 'accident-mark', 'data-kind': a.kind, transform: `translate(${projectX(L, a.world.x)} ${projectY(a.world.y)})` });
    g.append(sv('circle', { r: 26, fill: 'rgba(214,40,40,0.25)', stroke: '#d62828', 'stroke-width': 4 }),
      sv('path', { d: 'M-14 -14 L14 14 M14 -14 L-14 14', stroke: '#d62828', 'stroke-width': 5 }));
    return g;
  }));
  const mv = app.world.machine;
  machineProto?.update(mv); // PROTOTYPE
  machineText.textContent = `加工设备：${MACHINE_STATE[mv.state] ?? mv.state}${mv.state === 'processing' ? ` 剩余 ${(mv.remainingMs / 1000).toFixed(1)}s` : ''}`;
  machineText.setAttribute('fill', mv.state === 'fault' ? '#d62828' : 'currentColor');
  antiText.textContent = `防撞 ${app.world.antiCollision ? '已触发' : '正常'} X≥${L.antiCollisionX}`;
  antiText.setAttribute('fill', app.world.antiCollision ? '#d62828' : 'currentColor');
  const act = (g: SVGGElement, at: number | null) => g.setAttribute('opacity', at !== null && app.serverT - at < FLOW_MS && app.serverT >= at ? '1' : '0.35');
  act(upstreamIcon, app.world.flow.upstreamAt);
  act(downstreamIcon, app.world.flow.downstreamAt);
  // 机械手本体：Y1 在 X，Y2 在 X+间距（世界坐标），以 Y1 位置为锚点平移整个龙门架
  const x1 = projectX(app.layout, app.world.axes.x.mm);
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
  put(y1rod, claw1, 0, app.world.axes.y1.mm, app.world.claws.right);
  put(y2rod, claw2, app.layout.y1y2Spacing, app.world.axes.y2.mm, app.world.claws.left);
}

// 缩放与平移
function zoom(f: number, cx = vb[0] + vb[2] / 2, cy = vb[1] + vb[3] / 2) {
  const w = Math.min(Math.max(vb[2] * f, baseVb[2] / 8), baseVb[2] * 1.5);
  const h = w * (baseVb[3] / baseVb[2]);
  vb = [cx - (cx - vb[0]) * (w / vb[2]), cy - (cy - vb[1]) * (h / vb[3]), w, h];
  setVb();
}
export function setupViewGestures() {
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

