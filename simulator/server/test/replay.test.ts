// 回放驱动：暂停、调速、拖动进度；同一时间点的模拟状态必须一致（确定性）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRecorder, parseRecording, type Recording } from '../src/recording.ts';
import { createReplayer } from '../src/replay.ts';
import { defaultLayout } from '../src/core/layout.ts';
import { encode } from '../src/core/protocol.ts';
import { SAFE_OUTPUTS } from '../src/core/io.ts';

/** 合成一段运行：Y1 每 10ms 走 20 步共 1s，期间 500ms 处强制右检测 ON、握手边沿 */
function sample(): Recording {
  const rec = createRecorder(defaultLayout());
  rec.append({ t: 0, kind: 'link', up: true });
  for (let i = 1; i <= 100; i++) {
    const t = i * 10;
    if (t === 500) rec.append({ t, kind: 'forceSensor', sensor: 'rightDetect', mode: 'on' });
    if (t === 300) rec.append({ t, kind: 'upstream', bytes: encode({ type: 'edge', tUs: t * 1000, inputs: 0b0100, changed: 0b1000 }) });
    rec.append({ t, kind: 'upstream', bytes: encode({ type: 'snapshot', tUs: t * 1000, x: 0, y1: i * 20, y2: 0, inputs: 0b1100, outputs: SAFE_OUTPUTS }) });
  }
  return parseRecording(rec.text());
}

const view = (r: ReturnType<typeof createReplayer>) => JSON.stringify({ w: r.world(), o: r.outputs() });

test('拖动到某时间点：只应用 t 不超过该点的输入', () => {
  const r = createReplayer(sample());
  r.seek(250);
  assert.equal(r.world().axes.y1.steps, 25 * 20 * 1); // 250ms 时第 25 帧
  assert.equal(r.status().positionMs, 250);
});

test('确定性：连续播放到 T 与直接跳到 T 的状态、输出完全一致；重复跳转也一致', () => {
  const played = createReplayer(sample());
  played.play();
  for (let i = 0; i < 70; i++) played.advance(10); // 步进播放到 700
  const jumped = createReplayer(sample());
  jumped.seek(700);
  assert.equal(view(played), view(jumped));
  jumped.seek(100); // 回退再前进
  jumped.seek(700);
  assert.equal(view(played), view(jumped));
});

test('同一输入的事件（输入边沿）在跳转后一致', () => {
  const r = createReplayer(sample());
  r.seek(400);
  const edges = r.world().bridge.edges;
  assert.equal(edges.length, 1);
  assert.equal(edges[0]!.name, 'machineStart');
  r.seek(200);
  assert.equal(r.world().bridge.edges.length, 0);
});

test('用户操作被一并重放：500ms 前右检测不强制，之后强制 ON', () => {
  const r = createReplayer(sample());
  r.seek(490);
  assert.equal(r.world().forced.rightDetect, 'auto');
  r.seek(500);
  assert.equal(r.world().forced.rightDetect, 'on');
});

test('暂停不推进；调速改变推进倍率；到末尾自动停止', () => {
  const r = createReplayer(sample());
  r.advance(100);
  assert.equal(r.status().positionMs, 0); // 默认暂停
  r.play();
  r.setSpeed(4);
  r.advance(50);
  assert.equal(r.status().positionMs, 200);
  r.pause();
  r.advance(50);
  assert.equal(r.status().positionMs, 200);
  r.play();
  r.advance(100_000);
  const s = r.status();
  assert.equal(s.positionMs, s.durationMs);
  assert.equal(s.playing, false);
});

test('跳转位置超出范围时夹到 [0, 时长]', () => {
  const r = createReplayer(sample());
  r.seek(-5);
  assert.equal(r.status().positionMs, 0);
  r.seek(1e9);
  assert.equal(r.status().positionMs, r.status().durationMs);
});

import { readFileSync } from 'node:fs';
test('固定样例录制 fixtures/replay-sample.jsonl：关键时间点的状态固定', () => {
  const r = createReplayer(parseRecording(readFileSync(new URL('../../fixtures/replay-sample.jsonl', import.meta.url), 'utf8')));
  assert.equal(r.status().durationMs, 5000);
  r.seek(1000);
  assert.equal(r.world().axes.y1.mm, 100);
  assert.equal(r.world().claws.right, true);
  r.seek(2010);
  assert.equal(r.world().io.find((e) => e.name === 'machineStart')!.level, 0); // 20ms 低脉冲期间
  r.seek(4000);
  assert.equal(r.world().axes.y1.mm, 0);
  assert.equal(r.world().io.find((e) => e.name === 'y1Limit')!.level, 0); // 回到零位，限位触发
  assert.equal(r.world().forced.rightDetect, 'on');
});
