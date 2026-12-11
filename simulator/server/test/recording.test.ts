// 录制文件：上行字节流 + 服务端时间戳 + 用户操作，可序列化再解析。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRecorder, parseRecording } from '../src/recording.ts';
import { defaultLayout } from '../src/core/layout.ts';
import { encode } from '../src/core/protocol.ts';

const snap = encode({ type: 'snapshot', tUs: 10_000, x: -400, y1: 2000, y2: 0, inputs: 0b1100, outputs: 0xfff });

test('录制后重新解析：布局、上行字节（含服务端时间戳）与用户操作原样保留', () => {
  const rec = createRecorder(defaultLayout());
  rec.append({ t: 10, kind: 'link', up: true });
  rec.append({ t: 12, kind: 'upstream', bytes: snap });
  rec.append({ t: 30, kind: 'forceSensor', sensor: 'rightDetect', mode: 'on' });
  const parsed = parseRecording(rec.text());
  assert.deepEqual(parsed.layout, defaultLayout());
  assert.equal(parsed.inputs.length, 3);
  assert.deepEqual(parsed.inputs[0], { t: 10, kind: 'link', up: true });
  const up = parsed.inputs[1]!;
  assert.equal(up.kind, 'upstream');
  assert.equal(up.t, 12);
  assert.deepEqual(Array.from((up as { bytes: Uint8Array }).bytes), Array.from(snap));
  assert.deepEqual(parsed.inputs[2], { t: 30, kind: 'forceSensor', sensor: 'rightDetect', mode: 'on' });
  assert.equal(parsed.durationMs, 30);
});

test('不是录制文件时报错', () => {
  assert.throws(() => parseRecording('hello'), /录制文件/);
  assert.throws(() => parseRecording(''), /录制文件/);
});
