// 录制文件：JSON Lines。第 1 行是文件头（格式、版本、录制开始时的现场布局），
// 之后每行一条核心输入：{t: 服务端时间戳 ms, kind, ...}；upstream 的字节以 base64 存放，
// 即直接复用桥接板上行字节流。把这些输入按 t 依次喂给模拟核心即可重现同一段运行。
import type { Layout } from './core/layout.ts';
import type { SimInput } from './core/simulation.ts';

export const FORMAT = 'stc-robot-recording';
export const VERSION = 1;

export interface Recording {
  layout: Layout;
  inputs: SimInput[];
  durationMs: number;
}

export interface Recorder {
  append(input: SimInput): void;
  text(): string;
  /** 已写入的新行（自上次调用起），供边录边落盘 */
  drain(): string;
  readonly count: number;
}

const toLine = (i: SimInput): string =>
  JSON.stringify(i.kind === 'upstream' ? { ...i, bytes: Buffer.from(i.bytes).toString('base64') } : i);

export function createRecorder(layout: Layout): Recorder {
  const lines = [JSON.stringify({ format: FORMAT, version: VERSION, layout })];
  let drained = 0;
  let last = 0;
  return {
    append(input) {
      if (input.t < last) throw new Error(`时间不能倒退：${input.t} < ${last}`);
      last = input.t;
      lines.push(toLine(input));
    },
    text: () => lines.join('\n') + '\n',
    drain() {
      const s = lines.slice(drained).join('\n') + '\n';
      drained = lines.length;
      return s;
    },
    get count() { return lines.length - 1; },
  };
}

export function parseRecording(text: string): Recording {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  let head: { format?: string; version?: number; layout?: Layout };
  try { head = JSON.parse(lines[0] ?? ''); } catch { head = {}; }
  if (head.format !== FORMAT || !head.layout) throw new Error('不是有效的录制文件');
  if (head.version !== VERSION) throw new Error(`录制文件版本不支持：${head.version}`);
  const inputs = lines.slice(1).map((l, n): SimInput => {
    try {
      const o = JSON.parse(l);
      if (o.kind === 'upstream') o.bytes = new Uint8Array(Buffer.from(o.bytes, 'base64'));
      return o;
    } catch { throw new Error(`录制文件第 ${n + 2} 行损坏`); }
  });
  return { layout: head.layout, inputs, durationMs: inputs.length ? inputs[inputs.length - 1]!.t : 0 };
}
