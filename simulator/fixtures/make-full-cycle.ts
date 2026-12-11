// 生成 fixtures/full-cycle.jsonl：合成固件跑完整轮自动循环（归零 -> 两圈搬运 -> 成品取走）的录制，供回放/e2e 使用。
// 用法：node fixtures/make-full-cycle.ts
import { writeFileSync } from 'node:fs';
import { recordFullCycle } from '../server/test/support/full-cycle-scenario.ts';

writeFileSync(new URL('./full-cycle.jsonl', import.meta.url), recordFullCycle().text);
