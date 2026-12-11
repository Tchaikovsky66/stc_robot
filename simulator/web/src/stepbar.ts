import { $, app, el, send, sendCmd, sv } from './common.ts';

export const modeLabel = () => (app.session?.mode === 'replay' ? '回放模式' : app.session?.mode === 'live' ? '实时模式' : '手动模式');
export function updateScreen() {
  if (!app.world) return;
  const sc = app.world.screen;
  $('step').textContent = sc.page === null ? modeLabel() : `第${sc.page}页 ${sc.stepName ?? '（工程中无此页）'}`;
  const want = [0x0b, 0x24, 0x25].map((vp) => sc.vars.find((v) => v.vp === vp)).filter((v) => v);
  $('screenvars').textContent = want.map((v) => `${v!.name} ${v!.value}`).join(' · ');
}
function updateEstop() {
  const b = $('estop');
  const on = !!app.world?.estopPressed;
  b.setAttribute('aria-pressed', String(on));
  b.textContent = on ? '急停已按下（点击复位）' : '急停';
}
export function updateStepBar() {
  updateEstop();
  if (!app.session) return;
  $('step').dataset.mode = app.session.mode;
  if (app.world && app.world.screen.page === null) $('step').textContent = modeLabel();
}

export function updateBridge() {
  const b = $('bridge');
  if (!app.world) return;
  const br = app.world.bridge;
  let text: string;
  let bad = false;
  if (!br.link) { text = '桥接板：未连接'; bad = true; }
  else if (br.lastSnapshotT === null) { text = '桥接板：已连接，等待数据'; bad = true; }
  else {
    const age = Math.max(0, app.serverT - br.lastSnapshotT);
    bad = age > 500;
    text = `桥接板：已连接 · ${bad ? '数据已过期 ' + (age / 1000).toFixed(1) + ' s' : '数据 ' + Math.round(age) + ' ms 前'}`;
  }
  b.textContent = text;
  b.classList.toggle('bad', bad);
  b.dataset.state = !br.link ? 'down' : bad ? 'stale' : 'fresh';
}

