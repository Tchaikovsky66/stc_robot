// 整轮自动循环场景（合成固件 + 操作员）：生成录制文本，供 fixtures/make-full-cycle.ts 与回放测试共用。
import { createSimulation, type Simulation } from '../../src/core/simulation.ts';
import { defaultLayout } from '../../src/core/layout.ts';
import { createRecorder } from '../../src/recording.ts';
import { createFirmware } from './synthetic-firmware.ts';

/** 两圈：首圈空设备分支（后门放行），第 2 圈换料（卡在等来料，操作员点强制来料）；之后空等下游机械手取走成品 */
export function recordFullCycle(): { text: string; sim: Simulation } {
  const layout = defaultLayout();
  const rec = createRecorder(layout);
  const sim = createSimulation(layout);
  rec.append({ t: 0, kind: 'link', up: true });
  sim.apply({ t: 0, kind: 'link', up: true });
  let forced = false;
  const fw = createFirmware(sim, {
    onInput: (i) => rec.append(i),
    onWaitIncoming(elapsed, f) {
      if (f.cycle === 2 && !forced && elapsed >= 1000) { forced = true; f.apply({ kind: 'forceIncoming' }); }
    },
  });
  for (const i of [{ kind: 'preset', name: 'pickupLoaded' }, { kind: 'setTakeAway', delayMs: 800 }] as const) {
    rec.append({ t: 0, ...i }); sim.apply({ t: 0, ...i });
  }
  fw.startup();
  fw.runCycle();
  fw.apply({ kind: 'feed' });
  fw.runCycle();
  fw.idle(2000);
  return { text: rec.text(), sim };
}
