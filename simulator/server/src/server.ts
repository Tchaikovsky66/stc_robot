// 网络边缘：HTTP 静态文件 + WebSocket。系统时钟只在这里读取，作为时间戳送进模拟核心。
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { createSimulation, type SimInput } from './core/simulation.ts';
import { createBridgeLink, type RawPort } from './bridge-link.ts';
import { encode } from './core/protocol.ts';
import { defaultLayout, validateLayout, type Layout } from './core/layout.ts';

export interface ServerOptions {
  port: number;
  host: string;
  dataDir: string;
  staticDir: string;
  now: () => number;
  /** 桥接板串口；不提供则为手动模式 */
  bridge?: { open: () => Promise<RawPort>; retryMs?: number; heartbeatMs?: number };
}

export interface RunningServer {
  port: number;
  close(): Promise<void>;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml',
};

function loadLayout(file: string): Layout {
  if (existsSync(file)) {
    try {
      const l = JSON.parse(readFileSync(file, 'utf8'));
      if (validateLayout(l).length === 0) return l;
    } catch { /* 损坏则用默认值 */ }
  }
  return defaultLayout();
}

export async function startServer(opts: ServerOptions): Promise<RunningServer> {
  mkdirSync(opts.dataDir, { recursive: true });
  const layoutFile = join(opts.dataDir, 'layout.json');
  const sim = createSimulation(loadLayout(layoutFile));
  const t0 = opts.now();
  let lastT = 0;
  const stamp = () => (lastT = Math.max(lastT, opts.now() - t0));

  const http = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]!)).replace(/^(\.\.[/\\])+/, '');
    const file = join(opts.staticDir, path === '/' || path === '.' ? 'index.html' : path);
    if (!file.startsWith(opts.staticDir)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end('not found');
    }
  });
  const wss = new WebSocketServer({ server: http, path: '/ws' });
  const clients = new Set<WebSocket>();
  const stateMsg = () => JSON.stringify({ type: 'state', world: sim.world(), layout: sim.layout(), serverT: stamp() });
  const broadcast = () => { const m = stateMsg(); for (const c of clients) c.send(m); };

  // 桥接板：上行字节进核心；回送输出变化立即下发，并按心跳周期重发（固件超时会回到安全默认）
  let link: ReturnType<typeof createBridgeLink> | undefined;
  const timers: ReturnType<typeof setInterval>[] = [];
  if (opts.bridge) {
    const sendOutputs = () => link?.write(encode({ type: 'setOutputs', outputs: sim.outputs() }));
    let lastSent = -1;
    let dirty = false;
    let lastBroadcast = 0;
    const flush = () => {
      const o = sim.outputs();
      if (o !== lastSent) { lastSent = o; sendOutputs(); }
      if (dirty && Date.now() - lastBroadcast >= 40) { dirty = false; lastBroadcast = Date.now(); broadcast(); }
    };
    link = createBridgeLink({
      open: opts.bridge.open,
      retryMs: opts.bridge.retryMs ?? 1000,
      onStatus: (up) => {
        sim.apply({ t: stamp(), kind: 'link', up });
        if (up) { lastSent = -1; sendOutputs(); }
        dirty = true; broadcast(); lastBroadcast = Date.now(); dirty = false;
      },
      onBytes: (bytes) => { sim.apply({ t: stamp(), kind: 'upstream', bytes }); dirty = true; flush(); },
    });
    // 心跳：重发回送输出，同时推送状态以刷新数据新鲜度
    timers.push(setInterval(() => { sendOutputs(); dirty = true; flush(); }, opts.bridge.heartbeatMs ?? 200));
  }

  // 定时放料/延时取走由时间驱动：周期性推进核心时间，仅在世界的供料部分变化时推送
  let lastFlow = '';
  timers.push(setInterval(() => {
    sim.apply({ t: stamp(), kind: 'tick' });
    const w = sim.world();
    const sig = JSON.stringify([w.rotors, w.flow]);
    if (sig === lastFlow) return;
    lastFlow = sig;
    if (link) link.write(encode({ type: 'setOutputs', outputs: sim.outputs() }));
    broadcast();
  }, 100));

  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.on('close', () => clients.delete(ws));
    ws.send(stateMsg());
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(String(data));
        if (msg.type !== 'op') throw new Error('未知消息类型');
        const op = { ...msg.op, t: stamp() } as SimInput;
        sim.apply(op);
        if (link) link.write(encode({ type: 'setOutputs', outputs: sim.outputs() }));
        if (op.kind === 'setLayout') writeFileSync(layoutFile, JSON.stringify(sim.layout(), null, 2));
        broadcast();
      } catch (e) {
        ws.send(JSON.stringify({ type: 'error', error: (e as Error).message }));
      }
    });
  });

  await new Promise<void>((r) => http.listen(opts.port, opts.host, r));
  const addr = http.address();
  return {
    port: typeof addr === 'object' && addr ? addr.port : opts.port,
    close: () => new Promise<void>((resolve) => {
      timers.forEach(clearInterval);
      link?.close();
      for (const c of clients) c.terminate();
      wss.close(() => http.close(() => resolve()));
    }),
  };
}
