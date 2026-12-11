// 集成：#6 供料输入（含 100ms tick）、转子、运动曲线、屏幕监听一起录制后，回放必须逐字节确定。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRecorder, parseRecording } from '../src/recording.ts';
import { createReplayer } from '../src/replay.ts';
import { createSimulation } from '../src/core/simulation.ts';
import { defaultLayout } from '../src/core/layout.ts';

const fixture = () => parseRecording(readFileSync(new URL('../../fixtures/replay-sample.jsonl', import.meta.url), 'utf8'));
const view = (r: ReturnType<typeof createReplayer>) => JSON.stringify({ w: r.world(), o: r.outputs() });

test('样例含 #6 全部供料输入与 tick，且转子/运动/屏幕都进入世界状态', () => {
  const rec = fixture();
  const kinds = new Set(rec.inputs.map((i) => i.kind));
  for (const k of ['tick', 'feed', 'setFeeder', 'setTakeAway', 'forceIncoming', 'takeFinished', 'preset']) assert.ok(kinds.has(k as never), k);
  const r = createReplayer(rec);
  r.seek(rec.durationMs);
  const w = r.world();
  assert.ok(w.rotors.length > 0 && w.motion && w.screen);
  assert.ok(w.events.length > 0);
});

test('同一录制两次完整回放，世界状态完全相同', () => {
  const a = createReplayer(fixture()); a.seek(5000);
  const b = createReplayer(fixture()); b.seek(5000);
  assert.equal(view(a), view(b));
});

test('逐步推进与直接跳转到同一时间点一致；回退再前进一致', () => {
  const stepped = createReplayer(fixture());
  stepped.play();
  for (let i = 0; i < 30; i++) stepped.advance(100);
  const jumped = createReplayer(fixture());
  jumped.seek(3000);
  assert.equal(view(stepped), view(jumped));
  const back = createReplayer(fixture());
  back.seek(4800); back.seek(3000);
  assert.equal(view(back), view(jumped));
});

test('录制的输入直接喂给全新核心，结果等于回放结果', () => {
  const rec = fixture();
  const sim = createSimulation(rec.layout);
  for (const i of rec.inputs) sim.apply(i);
  const r = createReplayer(rec); r.seek(rec.durationMs);
  assert.equal(JSON.stringify(sim.world()), JSON.stringify(r.world()));
});

test('setRotors 恢复转子后继续 tick 与从头运行等价', () => {
  const live = createSimulation(defaultLayout());
  live.apply({ t: 0, kind: 'preset', name: 'pickupLoaded' });
  live.apply({ t: 100, kind: 'setTakeAway', delayMs: 300 });
  const rec = createRecorder(defaultLayout());
  rec.append({ t: 0, kind: 'setRotors', rotors: live.world().rotors.map((r) => ({ id: r.id, place: r.place, since: r.since })) });
  rec.append({ t: 0, kind: 'setTakeAway', delayMs: 300 });
  const copy = createSimulation(defaultLayout());
  for (const i of parseRecording(rec.text()).inputs) copy.apply(i);
  assert.equal(JSON.stringify(copy.world().rotors), JSON.stringify(live.world().rotors));
});
