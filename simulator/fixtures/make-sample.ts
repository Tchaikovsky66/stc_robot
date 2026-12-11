// 生成固定的回放样例 fixtures/replay-sample.jsonl（Playwright 用回放模式载入它）。
// 内容：5 秒。0-1s Y1 下降到 100mm；1s 右爪抓取；2s 握手启动信号 20ms 低脉冲；
// 2.5s 用户强制右检测 ON；3-4s Y1 回到零位（限位触发）；X 在 1-2s 向左 250mm。
import { writeFileSync } from 'node:fs';
import { createRecorder } from '../server/src/recording.ts';
import { defaultLayout } from '../server/src/core/layout.ts';
import { encode } from '../server/src/core/protocol.ts';
import { SAFE_OUTPUTS } from '../server/src/core/io.ts';

const SPM = 20; // 步/mm
const rec = createRecorder(defaultLayout());
rec.append({ t: 0, kind: 'link', up: true });
// #6 供料输入：预置取料位有转子、定时放料、延时取走、强制来料；每 100ms 一个 tick（与服务端一致）
rec.append({ t: 0, kind: 'preset', name: 'pickupLoaded' });
rec.append({ t: 0, kind: 'setFeeder', intervalMs: 1500 });
rec.append({ t: 0, kind: 'setTakeAway', delayMs: 800 });
let inputs = 0b1100;
const pos = { x: 0, y1: 0, y2: 0 };
for (let t = 10; t <= 5000; t += 10) {
  if (t <= 1000) pos.y1 = Math.round((t / 1000) * 100 * SPM);
  else if (t >= 3000 && t <= 4000) pos.y1 = Math.round((1 - (t - 3000) / 1000) * 100 * SPM);
  if (t > 1000 && t <= 2000) pos.x = Math.round(((t - 1000) / 1000) * 250 * SPM);
  if (t === 1000) rec.append({ t, kind: 'setClaw', claw: 'right', grip: true });
  if (t === 2000 || t === 2020) {
    const next = t === 2000 ? inputs & ~0b1000 : inputs | 0b1000;
    rec.append({ t, kind: 'upstream', bytes: encode({ type: 'edge', tUs: t * 1000, inputs: next, changed: 0b1000 }) });
    inputs = next;
  }
  if (t % 100 === 0) rec.append({ t, kind: 'tick' });
  if (t === 1200) rec.append({ t, kind: 'feed' });
  if (t === 3500) rec.append({ t, kind: 'forceIncoming' });
  if (t === 4500) rec.append({ t, kind: 'takeFinished' });
  if (t === 2500) rec.append({ t, kind: 'forceSensor', sensor: 'rightDetect', mode: 'on' });
  rec.append({ t, kind: 'upstream', bytes: encode({ type: 'snapshot', tUs: t * 1000, ...pos, inputs, outputs: SAFE_OUTPUTS }) });
}
writeFileSync(new URL('./replay-sample.jsonl', import.meta.url), rec.text());
