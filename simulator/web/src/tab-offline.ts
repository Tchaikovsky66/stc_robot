import { $, app, el, send, sendCmd, sv } from './common.ts';

// ---------- 离线：录制与回放 ----------
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];
const fmtMs = (ms: number) => `${(ms / 1000).toFixed(2)} s`;

export function renderOffline(body: HTMLElement) {
  body.replaceChildren();
  const box = el('div', { 'data-offline': '1' });
  // 录制
  const rec = el('div', { class: 'card', 'data-testid': 'rec-box' });
  rec.append(el('h4', {}, '录制实时运行'), el('div', { 'data-testid': 'rec-status' }));
  const recBtn = el('button', { 'data-testid': 'rec-toggle' });
  recBtn.addEventListener('click', () => sendCmd('record', app.session?.recording.active ? 'stop' : 'start'));
  rec.append(recBtn);
  // 回放
  const rp = el('div', { class: 'card', 'data-testid': 'replay-box' });
  rp.append(el('h4', {}, '回放'), el('div', { 'data-testid': 'replay-list' }));
  const ctl = el('div', { class: 'row', 'data-testid': 'replay-controls' });
  const play = el('button', { 'data-testid': 'replay-play' });
  play.addEventListener('click', () => sendCmd('replay', app.session?.replay?.playing ? 'pause' : 'play'));
  const speed = el('select', { 'aria-label': '回放速度', 'data-testid': 'replay-speed' }) as HTMLSelectElement;
  for (const v of SPEEDS) speed.append(el('option', { value: String(v) }, `${v}×`));
  speed.addEventListener('change', () => sendCmd('replay', 'speed', { speed: Number(speed.value) }));
  const exit = el('button', { 'data-testid': 'replay-exit' }, '退出回放');
  exit.addEventListener('click', () => sendCmd('replay', 'exit'));
  ctl.append(play, speed, exit);
  const slider = el('input', { type: 'range', min: '0', max: '0', step: '10', value: '0', 'aria-label': '回放进度', 'data-testid': 'replay-seek' }) as HTMLInputElement;
  slider.addEventListener('pointerdown', () => { app.seeking = true; });
  const done = () => { app.seeking = false; };
  slider.addEventListener('pointerup', done);
  slider.addEventListener('pointercancel', done);
  slider.addEventListener('input', () => sendCmd('replay', 'seek', { ms: Number(slider.value) }));
  rp.append(ctl, slider, el('div', { 'data-testid': 'replay-pos' }));
  box.append(rec, rp);
  body.append(box);
}

export function updateOffline(body: HTMLElement) {
  if (!app.session) return;
  const q = (id: string) => body.querySelector(`[data-testid=${id}]`) as HTMLElement | null;
  const replaying = app.session.mode === 'replay';
  const recBox = q('rec-box')!;
  recBox.hidden = replaying;
  q('rec-status')!.textContent = app.session.recording.active ? `录制中：${app.session.recording.file}（${app.session.recording.count} 条）` : '未录制';
  const toggle = q('rec-toggle')!;
  toggle.textContent = app.session.recording.active ? '停止录制' : '开始录制';
  toggle.classList.toggle('on', app.session.recording.active);
  // 文件列表（回放中也可切换）
  const list = q('replay-list')!;
  const key = app.session.recordings.join('|');
  if (list.dataset.key !== key) {
    list.dataset.key = key;
    list.replaceChildren(...(app.session.recordings.length ? app.session.recordings : []).map((f) => {
      const b = el('button', { 'data-file': f }, `载入 ${f}`);
      b.addEventListener('click', () => sendCmd('replay', 'load', { file: f }));
      return b;
    }));
    if (!app.session.recordings.length) list.textContent = '（还没有录制文件）';
  }
  const ctl = q('replay-controls')!;
  const slider = q('replay-seek') as HTMLInputElement;
  ctl.hidden = slider.hidden = q('replay-pos')!.hidden = !replaying;
  if (!replaying || !app.session.replay) return;
  const r = app.session.replay;
  q('replay-play')!.textContent = r.playing ? '暂停' : '播放';
  q('replay-play')!.classList.toggle('on', r.playing);
  (q('replay-speed') as HTMLSelectElement).value = String(r.speed);
  slider.max = String(r.durationMs);
  if (!app.seeking) slider.value = String(r.positionMs);
  q('replay-pos')!.textContent = `${fmtMs(r.positionMs)} / ${fmtMs(r.durationMs)}`;
}

