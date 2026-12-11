// 网络边缘：HTTP 静态文件 + WebSocket。系统时钟只在这里读取，作为时间戳送进模拟核心。
import { createServer } from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, extname, join, normalize } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import { createSimulation, type SimInput } from './core/simulation.ts';
import { createBridgeLink, type RawPort } from './bridge-link.ts';
import { encode } from './core/protocol.ts';
import { defaultLayout, validateLayout, type Layout } from './core/layout.ts';
import { createRecorder, parseRecording, type Recorder } from './recording.ts';
import { createReplayer, type Replayer } from './replay.ts';

export interface ServerOptions {
  port: number;
  host: string;
  dataDir: string;
  staticDir: string;
  now: () => number;
  /** 桥接板串口；不提供则为手动模式 */
  /** 以回放模式启动，载入这份录制文件 */
  replayFile?: string;
  /** 回放推进的墙钟周期，默认 50ms */
  replayTickMs?: number;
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

  // 录制：把进入实时核心的每条输入（上行字节、用户操作、链路状态）带服务端时间戳落盘
  const recDir = join(opts.dataDir, 'recordings');
  const listRecordings = () => (existsSync(recDir) ? readdirSync(recDir).filter((f) => f.endsWith('.jsonl')).sort() : []);
  let recorder: Recorder | undefined;
  let recFile: string | null = null;
  let recStart = 0;
  const flushRec = () => { if (recorder && recFile) appendFileSync(recFile, recorder.drain()); };
  const startRecording = () => {
    if (recorder) return;
    mkdirSync(recDir, { recursive: true });
    recStart = stamp();
    recFile = join(recDir, `rec-${new Date(Date.now()).toISOString().replace(/[:.]/g, '-')}.jsonl`);
    recorder = createRecorder(sim.layout());
    // 补录开始时刻的状态，使回放能从同样的起点重现
    const w = sim.world();
    recorder.append({ t: 0, kind: 'link', up: w.bridge.link });
    for (const a of ['x', 'y1', 'y2'] as const) recorder.append({ t: 0, kind: 'axisSteps', axis: a, steps: w.axes[a].steps });
    for (const c of ['right', 'left'] as const) recorder.append({ t: 0, kind: 'setClaw', claw: c, grip: w.claws[c] });
    for (const s of Object.keys(w.forced) as (keyof typeof w.forced)[])
      if (w.forced[s] !== 'auto') recorder.append({ t: 0, kind: 'forceSensor', sensor: s, mode: w.forced[s] });
    // 虚拟加工设备与网页急停：加工中补录剩余时间，回放才能在同一时刻完成/被急停
    if (w.machine.state !== 'idle') recorder.append({ t: 0, kind: 'setMachine', machine: { state: w.machine.state, home: w.machine.home, remainingMs: w.machine.remainingMs } });
    if (w.estopPressed) recorder.append({ t: 0, kind: 'setEstop', pressed: true });
    // 供料/取走设置与转子（时间相对录制起点），#6 的定时放料/延时取走才能确定性重现
    if (w.flow.feederIntervalMs !== null) recorder.append({ t: 0, kind: 'setFeeder', intervalMs: w.flow.feederIntervalMs });
    if (w.flow.takeAwayDelayMs !== null) recorder.append({ t: 0, kind: 'setTakeAway', delayMs: w.flow.takeAwayDelayMs });
    if (w.rotors.length) recorder.append({ t: 0, kind: 'setRotors', rotors: w.rotors.map((r) => ({ id: r.id, place: r.place, since: r.since - recStart })) });
    flushRec();
  };
  const stopRecording = () => { flushRec(); recorder = undefined; recFile = null; };
  const applyLive = (input: SimInput) => {
    sim.apply(input);
    if (recorder) { recorder.append({ ...input, t: Math.max(0, input.t - recStart) }); flushRec(); }
  };

  // 回放：载入后暂时取代实时世界；退出后回到实时/手动
  let replayer: Replayer | undefined;
  let lastTick = 0;
  const loadReplay = (text: string) => { stopRecording(); replayer = createReplayer(parseRecording(text)); lastTick = opts.now(); };
  if (opts.replayFile) loadReplay(readFileSync(opts.replayFile, 'utf8'));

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
  const stateMsg = () => {
    const session = {
      mode: replayer ? 'replay' : opts.bridge ? 'live' : 'manual',
      recording: { active: !!recorder, file: recFile ? basename(recFile) : null, count: recorder?.count ?? 0 },
      replay: replayer ? replayer.status() : null,
      recordings: listRecordings(),
    };
    if (replayer) return JSON.stringify({ type: 'state', world: replayer.world(), layout: replayer.layout(), serverT: replayer.status().positionMs, session });
    return JSON.stringify({ type: 'state', world: sim.world(), layout: sim.layout(), serverT: stamp(), session });
  };
  const broadcast = () => { const m = stateMsg(); for (const c of clients) c.send(m); };

  // 桥接板：上行字节进核心；回送输出变化立即下发，并按心跳周期重发（固件超时会回到安全默认）
  let link: ReturnType<typeof createBridgeLink> | undefined;
  // 断线安全电平随布局极性变化：每次回送输出之前都带上（7 字节，便宜），固件超时就回到最近收到的这份
  const pushOutputs = () => {
    link?.write(encode({ type: 'setSafeOutputs', safe: sim.safeOutputs() }));
    link?.write(encode({ type: 'setOutputs', outputs: sim.outputs() }));
  };
  const timers: ReturnType<typeof setInterval>[] = [];
  if (opts.bridge) {
    const sendOutputs = pushOutputs;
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
        applyLive({ t: stamp(), kind: 'link', up });
        if (up) { lastSent = -1; sendOutputs(); }
        dirty = true; broadcast(); lastBroadcast = Date.now(); dirty = false;
      },
      onBytes: (bytes) => { applyLive({ t: stamp(), kind: 'upstream', bytes }); dirty = true; flush(); },
    });
    // 心跳：重发回送输出，同时推送状态以刷新数据新鲜度
    timers.push(setInterval(() => { sendOutputs(); dirty = true; flush(); }, opts.bridge.heartbeatMs ?? 200));
  }

  // 定时放料/延时取走由时间驱动：周期性推进核心时间，仅在世界的供料部分变化时推送
  let lastFlow = '';
  timers.push(setInterval(() => {
    applyLive({ t: stamp(), kind: 'tick' });
    const w = sim.world();
    const sig = JSON.stringify([w.rotors, w.flow, w.machine, w.estopPressed]);
    if (sig === lastFlow) return;
    lastFlow = sig;
    pushOutputs();
    broadcast();
  }, 100));
  timers.push(setInterval(() => {
    if (!replayer) return;
    const now = opts.now();
    const wasPlaying = replayer.status().playing;
    replayer.advance(now - lastTick);
    lastTick = now;
    if (wasPlaying) broadcast();
  }, opts.replayTickMs ?? 50));

  wss.on('connection', (ws) => {
    clients.add(ws);
    ws.on('close', () => clients.delete(ws));
    ws.send(stateMsg());
    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(String(data));
        if (msg.type === 'record') {
          if (replayer) throw new Error('回放模式下不能录制');
          if (msg.cmd === 'start') startRecording();
          else if (msg.cmd === 'stop') stopRecording();
          else throw new Error('未知录制命令');
          broadcast();
          return;
        }
        if (msg.type === 'replay') {
          if (msg.cmd === 'load') {
            const name = basename(String(msg.file ?? ''));
            const file = join(recDir, name);
            if (name !== msg.file || !name.endsWith('.jsonl') || !existsSync(file)) throw new Error(`找不到录制文件：${msg.file}`);
            loadReplay(readFileSync(file, 'utf8'));
          } else if (msg.cmd === 'exit') replayer = undefined;
          else {
            if (!replayer) throw new Error('当前不在回放模式');
            if (msg.cmd === 'play') { lastTick = opts.now(); replayer.play(); }
            else if (msg.cmd === 'pause') replayer.pause();
            else if (msg.cmd === 'speed') replayer.setSpeed(Number(msg.speed));
            else if (msg.cmd === 'seek') replayer.seek(Number(msg.ms));
            else throw new Error('未知回放命令');
          }
          broadcast();
          return;
        }
        if (msg.type !== 'op') throw new Error('未知消息类型');
        if (replayer) throw new Error('回放模式下不接受操作，请先退出回放');
        const op = { ...msg.op, t: stamp() } as SimInput;
        applyLive(op);
        pushOutputs();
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
      stopRecording();
      link?.close();
      for (const c of clients) c.terminate();
      wss.close(() => http.close(() => resolve()));
    }),
  };
}
