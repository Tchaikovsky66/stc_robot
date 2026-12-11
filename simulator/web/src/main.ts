// 入口：标签页切换与 WebSocket 连接；各块界面分在同目录模块里。
import { $, app, el, send } from './common.ts';
import { buildCards, updateCards } from './cards.ts';
import { drawScene, setupViewGestures, updateScene } from './scene.ts';
import { renderIo } from './tab-io.ts';
import { renderFlow, updateFlow } from './tab-flow.ts';
import { renderMachine, updateMachine } from './tab-machine.ts';
import { renderOffline, updateOffline } from './tab-offline.ts';
import { renderLayoutForm } from './tab-layout.ts';
import { renderLog } from './tab-log.ts';
import { renderCurves } from './curves.ts';
import { updateBridge, updateScreen, updateStepBar } from './stepbar.ts';
import { mountSwitcher } from './machine.prototype.ts'; // PROTOTYPE

const TABS = ['IO', '供料', '加工设备', '事故', '曲线', '日志', '现场布局', '离线'];
let tab = 'IO';
let drawnLayout = '';

function buildTabs() {
  const nav = $('tabs');
  nav.setAttribute('role', 'tablist');
  for (const t of TABS) {
    const b = el('button', { role: 'tab', 'aria-selected': String(t === tab) }, t);
    b.addEventListener('click', () => { tab = t; for (const x of nav.children) x.setAttribute('aria-selected', String(x.textContent === t)); renderTab(true); });
    nav.append(b);
  }
}

function renderAccidents(body: HTMLElement, rebuild: boolean) {
  if (rebuild || !body.querySelector('[data-accidents]')) {
    body.replaceChildren(el('div', { 'data-accidents': '1' }, ''));
    body.firstElementChild!.append(el('p', { 'data-testid': 'anti-status' }), el('div', { 'data-testid': 'accident-list' }));
  }
  const w = app.world;
  if (!w) return;
  body.querySelector('[data-testid=anti-status]')!.textContent = `虚拟防撞传感器：${w.antiCollision ? '已触发' : '正常'}（回送位 P3.7 随之变化，固件暂不读，也先不接线）`;
  body.querySelector('[data-testid=accident-list]')!.replaceChildren(...(w.accidents.length
    ? [...w.accidents].reverse().map((a) => el('div', { class: 'card', style: 'border-color:#d62828;color:#d62828', 'data-testid': 'accident-row' }, `${(a.t / 1000).toFixed(2)}s  ${a.text}  @(${a.world.x.toFixed(0)}, ${a.world.y.toFixed(0)})`))
    : [el('p', { class: 'hint' }, '没有事故')]));
}

function renderTab(rebuild: boolean) {
  const body = $('tabBody');
  if (tab === 'IO') renderIo(body, rebuild);
  else if (tab === '供料') {
    if (rebuild || !body.querySelector('[data-flow]')) renderFlow(body);
    updateFlow(body);
  } else if (tab === '加工设备') {
    if (rebuild || !body.querySelector('[data-machine]')) renderMachine(body);
    if (app.world) updateMachine(body);
  } else if (tab === '事故') renderAccidents(body, rebuild);
  else if (tab === '日志') renderLog(body, rebuild);
  else if (tab === '曲线') renderCurves(body, app.world?.motion, rebuild);
  else if (tab === '离线') {
    if (rebuild || !body.querySelector('[data-offline]')) renderOffline(body);
    updateOffline(body);
  } else if (tab === '现场布局') {
    if (rebuild || !body.querySelector('[data-layout]')) renderLayoutForm(body);
  }
}

function connect() {
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  app.ws = ws;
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
    app.world = m.world;
    app.serverT = m.serverT ?? 0;
    app.layout = m.layout;
    app.session = m.session;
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

$('estop').addEventListener('click', () => app.world && send({ kind: 'setEstop', pressed: !app.world.estopPressed }));
buildCards();
buildTabs();
setupViewGestures();
mountSwitcher(() => { drawScene(); updateScene(); }); // PROTOTYPE
renderTab(true);
connect();
