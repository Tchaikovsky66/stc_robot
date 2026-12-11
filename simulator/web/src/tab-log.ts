// 日志标签页：服务端事件日志（带时间戳，新到旧），事故行标红。
import { app, el } from './common.ts';

export function renderLog(body: HTMLElement, rebuild: boolean) {
  if (rebuild || !body.querySelector('[data-log]')) {
    body.replaceChildren(el('div', { 'data-log': '1', 'data-testid': 'log-list' }));
  }
  const events = app.world?.events ?? [];
  body.querySelector('[data-log]')!.replaceChildren(...(events.length
    ? [...events].reverse().map((e) => el('div', { class: `log-row log-${e.kind}`, 'data-testid': 'log-row', 'data-kind': e.kind }, `${(e.t / 1000).toFixed(2)}s  ${e.text}`))
    : [el('p', { class: 'hint' }, '还没有事件')]));
}
