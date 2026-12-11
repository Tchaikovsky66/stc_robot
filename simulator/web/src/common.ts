// 页面共享：服务端推送的最新状态、DOM/SVG 小工具、发送操作。
import type { Layout } from '../../server/src/core/layout.ts';
import type { WorldState } from '../../server/src/core/simulation.ts';

export const NS = 'http://www.w3.org/2000/svg';
export interface Session {
  mode: 'live' | 'manual' | 'replay';
  recording: { active: boolean; file: string | null; count: number };
  replay: null | { positionMs: number; durationMs: number; playing: boolean; speed: number };
  recordings: string[];
}
export const app: {
  world: WorldState | undefined;
  layout: Layout | undefined;
  session: Session | undefined;
  serverT: number;
  seeking: boolean; // 正在拖动进度条时不被服务端推送覆盖
  ws: WebSocket | undefined;
} = { world: undefined, layout: undefined, session: undefined, serverT: 0, seeking: false, ws: undefined };

export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const el = (tag: string, attrs: Record<string, string> = {}, text?: string) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
};
export const sv = (tag: string, attrs: Record<string, string | number> = {}, text?: string) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text !== undefined) e.textContent = text;
  return e;
};

export function send(op: Record<string, unknown>) {
  if (app.ws?.readyState === WebSocket.OPEN) app.ws.send(JSON.stringify({ type: 'op', op }));
}

export function sendCmd(type: 'record' | 'replay', cmd: string, extra: Record<string, unknown> = {}) {
  if (app.ws?.readyState === WebSocket.OPEN) app.ws.send(JSON.stringify({ type, cmd, ...extra }));
}
