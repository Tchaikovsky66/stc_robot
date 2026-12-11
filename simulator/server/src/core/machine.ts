// 虚拟加工设备（外形参照转子外圆精车机）：纯状态机，时间只来自调用方传入的 t（ms）。
// 状态：空闲（原位）→ 加工中（离开原位）→ 完成（原位）；急停：中止并回原位；异常：卡住，直到清除或急停。
export type MachineStatus = 'idle' | 'processing' | 'done' | 'fault' | 'estop';

export interface MachineView {
  state: MachineStatus;
  /** 加工剩余时间 ms；不在加工中为 0 */
  remainingMs: number;
  /** 是否在原位（加工中、或加工中途卡在异常里时为 false） */
  home: boolean;
}

export interface Machine {
  view(): MachineView;
  /** 启动信号；仅在空闲/完成/急停后接受，返回是否接受 */
  start(t: number, processMs: number): boolean;
  /** 急停：立即中止并回原位，同时清除异常 */
  estop(): void;
  injectFault(): void;
  clearFault(): void;
  advance(t: number): void;
  restore(v: MachineView, t: number): void;
}

export function createMachine(): Machine {
  let state: MachineStatus = 'idle';
  let home = true;
  let endsAt = 0;
  let nowT = 0;
  return {
    view: () => ({ state, home, remainingMs: state === 'processing' ? Math.max(0, endsAt - nowT) : 0 }),
    start(t, processMs) {
      nowT = t;
      if (state === 'processing' || state === 'fault') return false;
      state = 'processing'; home = false; endsAt = t + processMs;
      return true;
    },
    estop() { state = 'estop'; home = true; },
    injectFault() { state = 'fault'; /* 加工中注入则卡在途中：home 保持当前值 */ },
    clearFault() { if (state === 'fault') { state = 'idle'; home = true; } },
    advance(t) {
      nowT = t;
      if (state === 'processing' && t >= endsAt) { state = 'done'; home = true; }
    },
    restore(v, t) { nowT = t; state = v.state; home = v.home; endsAt = t + v.remainingMs; },
  };
}
