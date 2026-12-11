// 桥接板 IO 位定义（与固件 include/pins.h 一致）。单片机引脚名取自固件 include/main.h、lib/Common/common.h。
// 回送输出除加工设备有无转子/异常（默认高有效，随现场布局）外统一 0 有效：未触发 = 无效电平。
// 单片机输出（INPUTS）里爪 1 有效，握手脉冲 0 有效（20ms 低脉冲）。

export const INPUTS = [
  { name: 'clawRight', active: 1, pin: 'P4.4', label: '右爪（1=抓取）' },
  { name: 'clawLeft', active: 1, pin: 'P4.2', label: '左爪（1=抓取）' },
  { name: 'machineEstop', active: 0, pin: 'P2.3', label: '加工设备急停信号（20ms 低脉冲）' },
  { name: 'machineStart', active: 0, pin: 'P2.4', label: '加工设备启动信号（20ms 低脉冲）' },
] as const;

export const OUTPUTS = [
  { name: 'xRightLimit', pin: 'P1.3', label: 'X 右限位' },
  { name: 'xLeftLimit', pin: 'P1.4', label: 'X 左限位' },
  { name: 'y1Limit', pin: 'P3.4', label: 'Y1 零位（顶部）' },
  { name: 'y2Limit', pin: 'P3.5', label: 'Y2 零位（顶部）' },
  { name: 'rightDetect', pin: 'P3.3', label: '右检测' },
  { name: 'leftDetect', pin: 'P3.6', label: '左检测' },
  { name: 'finishSensor', pin: 'P1.6', label: '成品位有转子' },
  { name: 'machineHasRotor', pin: 'P2.0', label: '加工设备有无转子' },
  { name: 'machineFault', pin: 'P2.1', label: '加工设备异常' },
  { name: 'machineHome', pin: 'P2.2', label: '加工设备原位置' },
  { name: 'estop', pin: 'P3.2', label: '急停输入（INT0）' },
  { name: 'antiCollision', pin: 'P3.7', label: '防撞传感器（预留，固件暂不读）' },
] as const;

export type OutputName = (typeof OUTPUTS)[number]['name'];
export type InputName = (typeof INPUTS)[number]['name'];

/** 12 位全 1 的掩码（兼 0 有效信号的“未触发”图样）；每路真正的未触发电平见 safeOutputs() */
export const SAFE_OUTPUTS = (1 << OUTPUTS.length) - 1;

export const outputBit = (n: OutputName) => OUTPUTS.findIndex((o) => o.name === n);

/** 加工设备三路握手输出（P2.0/P2.1/P2.2）的位掩码；虚拟加工设备空闲且无转子时按固件原生极性全为 0 */
export const MACHINE_OUTPUT_MASK = (['machineHasRotor', 'machineFault', 'machineHome'] as const).reduce((m, n) => m | (1 << outputBit(n)), 0);

export const inputBit = (n: InputName) => INPUTS.findIndex((i) => i.name === n);

/** 加工设备握手极性（现场布局 machine 的有效电平部分） */
export interface HandshakePolarity { hasRotorActiveLevel: 0 | 1; faultActiveLevel: 0 | 1 }

/** 回送输出"有效（触发）"时的电平：除有无转子/异常随布局外一律 0 有效 */
export function outputActiveLevel(name: OutputName, p: HandshakePolarity): 0 | 1 {
  return name === 'machineHasRotor' ? p.hasRotorActiveLevel : name === 'machineFault' ? p.faultActiveLevel : 0;
}

/**
 * 断线安全电平位图：每路都是该信号"未触发"的电平。默认布局下 P2.0/P2.1（高有效）= 0，其余 = 1
 * （P2.2 原位置低有效，未触发 = 不在原位 = 1），所以安全态不是 0/0/0 后门。
 */
export function safeOutputs(p: HandshakePolarity): number {
  return OUTPUTS.reduce((m, o, i) => (outputActiveLevel(o.name, p) === 0 ? m | (1 << i) : m), 0);
}
