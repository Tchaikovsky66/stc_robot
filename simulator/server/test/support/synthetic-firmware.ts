// 合成固件：用脚本重现量产固件（lib/Motor/position.c `运行1`、motor.c `电机复位`/`motor_go`）的动作序列，
// 通过桥接板上行字节流驱动模拟核心，并在每一步读取模拟核心的回送输出（限位、右检测、握手信号……）决定下一步，
// 即“等信号”的行为与固件一致。它不是固件的移植，只复刻 IO 时序与运动顺序；速度曲线忽略（匀速）。
// 单位沿用固件：0.1 mm 一个单位，一个单位 = 2 个桥接步。语句旁的行号对应固件源文件。
import { encode } from '../../src/core/protocol.ts';
import { INPUTS, inputBit, outputBit, type InputName, type OutputName } from '../../src/core/io.ts';
import type { Simulation, SimInput } from '../../src/core/simulation.ts';

type DistributiveOmitT<T> = T extends unknown ? Omit<T, 't'> & { t?: number } : never;

/** 固件默认参数（common.c:21-37，单位 0.1 mm） */
export interface FwParams {
  两端上下距离: number; 加工位置上下距离: number; 未加工到加工距离: number; 未加工到结束距离: number;
  左右速度: number; 夹取位置: number; 等待处位置: number; E80: number; 未加工到右限位距离: number; 自动端面检测: boolean;
}
export const defaultFwParams = (): FwParams => ({
  两端上下距离: 500, 加工位置上下距离: 4000, 未加工到加工距离: 5000, 未加工到结束距离: 7600,
  左右速度: 500, 夹取位置: 700, 等待处位置: 5000 - 3200, E80: 800, 未加工到右限位距离: 300, 自动端面检测: true,
});

/** 固件主动写的引脚动作日志（单片机输出侧的 IO 时序） */
export interface PinWrite { t: number; pin: InputName; level: 0 | 1; cycle: number }
/** 固件阶段日志（对应 DWIN 页面号，便于对照验收记录） */
export interface StageMark { t: number; page: number; cycle: number }

/** 等待类函数超时仍未放行：固件会一直等下去，这里抛出便于测试断言“卡住” */
export class Stall extends Error {
  stage: string;
  waitedMs: number;
  constructor(stage: string, waitedMs: number) { super(`${stage} 卡住 ${waitedMs} ms`); this.stage = stage; this.waitedMs = waitedMs; }
}

export interface FirmwareOptions {
  params?: Partial<FwParams>;
  /** 等待类函数的“卡住”判定时长（固件本身没有超时） */
  stallMs?: number;
  /** 等待来料每轮轮询时的回调（操作员此时可点“强制来料”）：elapsedMs 为本次已等待时长 */
  onWaitIncoming?: (elapsedMs: number, fw: SyntheticFirmware) => void;
  /** 每进入一个 DWIN 页面（固件阶段）时回调 */
  onStage?: (page: number, fw: SyntheticFirmware) => void;
  /** 所有施加给核心的输入都会经过它（用于录制） */
  onInput?: (input: SimInput) => void;
  /** 非归零/端面检测的普通运动里每隔多少单位发一帧快照（1 = 每单位一帧，最贴近真机但录制很大） */
  snapEvery?: number;
}

export type SyntheticFirmware = ReturnType<typeof createFirmware>;

export function createFirmware(sim: Simulation, opts: FirmwareOptions = {}) {
  const p: FwParams = { ...defaultFwParams(), ...opts.params };
  const stallMs = opts.stallMs ?? 20000;
  const snapEvery = opts.snapEvery ?? 20;
  let now = 0; // ms，可带小数；施加给核心时取整并保持单调
  let lastApplied = 0;
  const steps = { x: 0, y1: 0, y2: 0 };
  let pins = 0b1100; // 右爪 0 左爪 0 急停空闲 1 启动空闲 1
  let cycle = 0;
  const pinWrites: PinWrite[] = [];
  const stages: StageMark[] = [];
  // 固件里的“当前坐标”（0.1 mm），与真实位置无关，纯开环
  const cur = { x: 0, y1: 0, y2: 0 };

  const apply = (input: DistributiveOmitT<SimInput>) => {
    const t = Math.max(lastApplied, Math.round(input.t ?? now));
    lastApplied = t;
    const full = { ...input, t } as SimInput;
    opts.onInput?.(full);
    sim.apply(full);
  };
  const tick = () => apply({ kind: 'tick' });
  const out = (name: OutputName) => (sim.outputs() >> outputBit(name)) & 1;
  const bit = (name: InputName) => 1 << inputBit(name);
  const tUs = () => Math.round(now * 1000);
  const sendSnapshot = () => apply({ kind: 'upstream', bytes: encode({ type: 'snapshot', tUs: tUs(), ...steps, inputs: pins, outputs: 0xfff }) });
  const writePin = (pin: InputName, level: 0 | 1) => {
    pinWrites.push({ t: now, pin, level, cycle });
    const next = level ? pins | bit(pin) : pins & ~bit(pin);
    const changed = next ^ pins;
    pins = next;
    if (changed) apply({ kind: 'upstream', bytes: encode({ type: 'edge', tUs: tUs(), inputs: pins, changed }) });
  };
  const delay = (ms: number) => { now += ms; tick(); };
  const page = (n: number) => { stages.push({ t: now, page: n, cycle }); opts.onStage?.(n, fw); delay(40); }; // GoToPage 前后各睡 20 ms（uart.c:40-54）

  // ---- 电机 ----
  const anyLimit = () => out('xRightLimit') === 0 || out('xLeftLimit') === 0 || out('y1Limit') === 0 || out('y2Limit') === 0;
  const AXIS = { X: 'x', Y1: 'y1', Y2: 'y2' } as const;
  /** x: +1 向左（坐标增大）；y: +1 向下。返回走过的单位数与是否被限位打断（motor_go 返回 ERR） */
  function motorGo(axis: keyof typeof AXIS, dir: 1 | -1, units: number, speed: number,
    mode: { homing?: boolean; scan?: boolean } = {}) {
    const a = AXIS[axis];
    const fine = mode.homing || mode.scan || units <= snapEvery; // 归零与端面检测里 ISR 逐单位检查，快照也逐单位
    let moved = 0;
    if (mode.homing && anyLimit()) return { moved, err: true }; // timer0_isr:201 先查限位
    while (moved < units) {
      steps[a] += 2 * dir; moved++;
      now += 100 / speed; // 速度 mm/s 的匀速近似
      if (fine || moved % snapEvery === 0 || moved === units) sendSnapshot();
      if (mode.homing && anyLimit()) return { moved, err: true };
      if (mode.scan && out('rightDetect') === 0) return { moved, err: false }; // motor.c:237，每单位查一次
    }
    return { moved, err: false };
  }
  const lowMove = (axis: 'x' | 'y1' | 'y2', to: number, speed: number) => {
    const diff = to - cur[axis];
    if (diff === 0) return; // 距离 0 静默忽略（motion.md）
    motorGo(axis === 'x' ? 'X' : axis === 'y1' ? 'Y1' : 'Y2', diff > 0 ? 1 : -1, Math.abs(diff), speed);
    cur[axis] = to;
  };
  /** MoveToPosition：X、Y1、Y2 依次移动，从不同时（position.c:97-162） */
  const moveTo = (x: number, y1: number, y2: number, speed = p.左右速度) => {
    delay(10); lowMove('x', x, speed); lowMove('y1', y1, speed); lowMove('y2', y2, speed); delay(10);
  };

  /** 电机复位（motor.c:455-511） */
  function 电机复位() {
    page(58);
    const back = (axis: 'Y1' | 'Y2' | 'X', up: 1 | -1, max: number, speed: number, backDir: 1 | -1) => {
      const r = motorGo(axis, up, max, speed, { homing: true });
      if (r.err) { delay(100); motorGo(axis, backDir, 100, 100); } // 触发限位后：等 100 ms，反向退让 100 单位（10 mm）
      delay(10);
    };
    back('Y1', -1, 5000, 200, 1);
    back('Y2', -1, 5000, 200, 1);
    back('X', -1, 8000, 100, 1); // 向右（坐标减小）
    cur.x = cur.y1 = cur.y2 = 0;
  }

  function 夹取(c: 'right' | 'left') { writePin(c === 'right' ? 'clawRight' : 'clawLeft', 1); delay(500); }
  function 放转子(c: 'right' | 'left') { writePin(c === 'right' ? 'clawRight' : 'clawLeft', 0); delay(500); }
  /** 握手脉冲：低 20 ms 再高 20 ms（position.c:35-49） */
  function pulse(pin: 'machineEstop' | 'machineStart') { writePin(pin, 0); delay(20); writePin(pin, 1); delay(20); }

  /** 轮询等待：cond 每 10 ms 查一次；超过 stallMs 抛 Stall */
  function poll(stage: string, cond: () => boolean, each?: (elapsed: number) => void) {
    const t0 = now;
    for (;;) {
      if (cond()) return;
      if (now - t0 > stallMs) throw new Stall(stage, now - t0);
      each?.(now - t0);
      delay(10);
    }
  }
  const handshake = () => [out('machineHasRotor'), out('machineFault'), out('machineHome')] as const;
  /** “模拟下一步”后门：P2.0、P2.1、P2.2 同时为 0 持续 20 ms（position.c:193-200、347-354） */
  const backdoor = () => {
    const zero = () => handshake().every((v) => v === 0);
    if (!zero()) return false;
    delay(20);
    return zero();
  };

  function 等待来料() {
    page(20);
    poll('等待来料', () => {
      if (out('rightDetect') === 0) { delay(20); return true; }
      return backdoor();
    }, (elapsed) => opts.onWaitIncoming?.(elapsed, fw));
  }
  function 移动到物料位置() {
    moveTo(p.等待处位置, 0, 0);
    page(21);
    if (!p.自动端面检测) throw new Error('合成固件只实现自动端面检测');
    moveTo(p.等待处位置, p.两端上下距离 - 30, 0);
    page(22);
    const scan = motorGo('X', -1, p.E80, 100, { scan: true }); // 右检测一出现就硬停
    cur.x -= scan.moved;
    page(23);
    const approach = motorGo('X', -1, p.夹取位置 + 300, 150);
    cur.x -= approach.moved;
    page(24); page(25);
    moveTo(cur.x, p.两端上下距离, 0);
    夹取('right');
    page(26); page(27);
    moveTo(cur.x, 0, 0);
    page(28);
    return scan.moved;
  }
  function 从物料位置移动到等待位置() { page(29); moveTo(p.等待处位置, 0, 0); page(30); }
  function 等待加工完成() {
    poll('等待加工完成', () => {
      if (out('machineHome') === 0) return true;
      if (out('machineHasRotor') === 1 && out('machineHome') === 1 && out('machineFault') === 0) { delay(20); return out('machineHasRotor') === 1 && out('machineHome') === 1 && out('machineFault') === 0; }
      return false;
    });
  }
  function 去加工设备夹取已加工物料() {
    page(31); moveTo(p.等待处位置, 0, p.加工位置上下距离); page(32);
    夹取('left');
    page(33); moveTo(p.等待处位置, 0, 0); page(34); delay(100);
  }
  function 去加工设备放待加工转子() {
    page(35); moveTo(p.未加工到加工距离, 0, 0); page(36); delay(100);
    page(37); moveTo(p.未加工到加工距离, p.加工位置上下距离, 0); page(38);
    放转子('right');
    page(39); moveTo(p.未加工到加工距离, 0, 0);
  }
  function 等待转子取走() {
    page(40);
    poll('等待转子取走', () => {
      if (out('finishSensor') === 1) { delay(20); return true; }
      return backdoor();
    });
  }
  // DEVIATION: 固件 `运行1` 的 `去成品位置放加工好工件`（lib/Motor/position.c:359）是空函数，左爪不会放下成品（#17）。
  // 这里照搬旧 `运行()` 第 43–46 页的放成品动作，整轮循环测试因此验证的是补全后的流程。
  function 去成品位置放加工好转子() {
    page(43); moveTo(p.未加工到结束距离, 0, p.两端上下距离); page(44);
    放转子('left');
    page(45); moveTo(p.未加工到结束距离, 0, 0); page(46); delay(100);
  }
  function 回到等待位置() { page(47); moveTo(p.等待处位置, 0, 0); page(48); }

  const fw = {
    sim, pinWrites, stages, params: p,
    now: () => now,
    out,
    get cycle() { return cycle; },
    /** 点“复位并运行”到进入 运行1 循环之前：归零 + 运行前复位 + 通知加工设备复位 + 放爪 */
    startup() {
      page(70);
      sendSnapshot();
      电机复位();
      // 运行前复位（position.c:172-179）：向左 300 单位，把这里定义为 X=0，再去等待位
      moveTo(p.未加工到右限位距离, 0, 0);
      cur.x = 0;
      moveTo(p.等待处位置, 0, 0);
      pulse('machineEstop'); // 通知加工设备复位
      放转子('right'); 放转子('left');
    },
    /** 运行 1 圈 while(1)：返回本圈走的分支 */
    runCycle(): 'A' | 'B' {
      cycle++;
      等待来料();
      移动到物料位置();
      从物料位置移动到等待位置();
      if (out('machineHasRotor') === 1 && out('machineFault') === 0) { // position.c:576
        等待加工完成();
        去加工设备夹取已加工物料();
        去加工设备放待加工转子();
        pulse('machineStart');
        等待转子取走();
        去成品位置放加工好转子();
        回到等待位置();
        return 'A';
      }
      去加工设备放待加工转子();
      pulse('machineStart');
      回到等待位置();
      return 'B';
    },
    /** 让时间流逝（固件空等，例如等下游机械手取走成品） */
    idle(ms: number) { for (let i = 0; i < ms / 10; i++) delay(10); },
    apply,
  };
  return fw;
}
