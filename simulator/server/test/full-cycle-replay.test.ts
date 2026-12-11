// 整轮自动循环的录制：提交的样例与现场重新生成的一致，回放确定，并走到预期终态。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRecording } from '../src/recording.ts';
import { createReplayer } from '../src/replay.ts';
import { recordFullCycle } from './support/full-cycle-scenario.ts';

const committed = () => readFileSync(new URL('../../fixtures/full-cycle.jsonl', import.meta.url), 'utf8');

test('fixtures/full-cycle.jsonl 与合成固件现场生成的一致（改了固件脚本或模拟器后需重新运行 node fixtures/make-full-cycle.ts）', () => {
  assert.equal(committed(), recordFullCycle().text);
});

test('回放整轮循环：终态与直接跑出来的一致，零事故，成品位已被取走，第 2 个转子在加工设备里', () => {
  const rec = parseRecording(committed());
  const r = createReplayer(rec);
  r.seek(rec.durationMs);
  const direct = recordFullCycle().sim.world();
  assert.equal(JSON.stringify(r.world()), JSON.stringify(direct));
  assert.deepEqual(r.world().accidents, []);
  assert.equal(r.world().flow.downstreamAt !== null, true);
  assert.deepEqual(r.world().rotors.map((x) => [x.id, x.place]), [[2, { kind: 'station', station: 'process' }]]);
});
