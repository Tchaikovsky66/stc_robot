// 回放驱动：把录制文件里的输入按时间戳喂给模拟核心。纯逻辑，时间由调用方通过 advance(dt) 推进，
// 不读系统时钟。跳转时重建模拟核心并重放到目标时间点，因此同一时间点的状态总是一致。
import { createSimulation, type Simulation } from './core/simulation.ts';
import type { Recording } from './recording.ts';

export interface ReplayStatus { positionMs: number; durationMs: number; playing: boolean; speed: number }

export interface Replayer {
  play(): void;
  pause(): void;
  setSpeed(speed: number): void;
  seek(ms: number): void;
  /** 墙钟推进 dtMs；仅在播放中按倍速推进回放位置 */
  advance(dtMs: number): void;
  status(): ReplayStatus;
  world: Simulation['world'];
  outputs: Simulation['outputs'];
  layout: Simulation['layout'];
}

export function createReplayer(rec: Recording): Replayer {
  let sim = createSimulation(rec.layout);
  let next = 0; // 下一条待应用的输入下标
  let position = 0;
  let playing = false;
  let speed = 1;

  const applyUpTo = (ms: number) => {
    while (next < rec.inputs.length && rec.inputs[next]!.t <= ms) sim.apply(rec.inputs[next++]!);
  };
  const seek = (ms: number) => {
    const target = Math.min(Math.max(ms, 0), rec.durationMs);
    if (target < position) { sim = createSimulation(rec.layout); next = 0; }
    position = target;
    applyUpTo(position);
  };
  applyUpTo(0);

  return {
    play() { if (position >= rec.durationMs) seek(0); playing = true; },
    pause() { playing = false; },
    setSpeed(s) {
      if (!(s > 0)) throw new Error('倍速必须大于 0');
      speed = s;
    },
    seek,
    advance(dt) {
      if (!playing) return;
      seek(position + dt * speed);
      if (position >= rec.durationMs) playing = false;
    },
    status: () => ({ positionMs: position, durationMs: rec.durationMs, playing, speed }),
    world: () => sim.world(),
    outputs: () => sim.outputs(),
    layout: () => sim.layout(),
  };
}
