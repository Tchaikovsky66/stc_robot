// 桥接协议（ESP32 桥接板 <-> 服务端，USB 串口）。纯编解码，不依赖串口与系统时钟。
// 帧格式（小端）：0xA5 | 类型 | 载荷长度 | 载荷 ... | CRC16 低字节 | CRC16 高字节
// CRC-16/CCITT-FALSE（多项式 0x1021，初值 0xFFFF），覆盖 类型、长度、载荷。
// 自同步：校验失败或长度越界时只丢弃一个字节，再从下一个 0xA5 重新找帧。
// 固件侧实现见 simulator/bridge-firmware/include/protocol.h，两侧必须一致。

export const SOF = 0xa5;
export const MAX_PAYLOAD = 64;

export const TYPE_SNAPSHOT = 0x01; // 上行：每 10ms 快照
export const TYPE_EDGE = 0x02; // 上行：输入 IO 边沿（立即发送）
export const TYPE_SCREEN = 0x03; // 上行：旁听到的迪文屏 TXD 字节
export const TYPE_SET_OUTPUTS = 0x81; // 下行：设置回送输出电平（兼心跳）
export const TYPE_SET_SAFE = 0x82; // 下行：断线超时后各路回送输出要回到的“未触发”电平

export type BridgeMessage =
  | { type: 'snapshot'; tUs: number; x: number; y1: number; y2: number; inputs: number; outputs: number }
  | { type: 'edge'; tUs: number; inputs: number; changed: number }
  | { type: 'screen'; tUs: number; data: Uint8Array }
  | { type: 'setOutputs'; outputs: number }
  | { type: 'setSafeOutputs'; safe: number };

export function crc16(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

function frame(type: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(3 + payload.length + 2);
  out[0] = SOF;
  out[1] = type;
  out[2] = payload.length;
  out.set(payload, 3);
  const c = crc16(out.subarray(1, 3 + payload.length));
  out[3 + payload.length] = c & 0xff;
  out[4 + payload.length] = c >> 8;
  return out;
}

export function encode(m: BridgeMessage): Uint8Array {
  switch (m.type) {
    case 'snapshot': {
      const p = new DataView(new ArrayBuffer(20));
      p.setUint32(0, m.tUs >>> 0, true);
      p.setInt32(4, m.x, true);
      p.setInt32(8, m.y1, true);
      p.setInt32(12, m.y2, true);
      p.setUint16(16, m.inputs, true);
      p.setUint16(18, m.outputs, true);
      return frame(TYPE_SNAPSHOT, new Uint8Array(p.buffer));
    }
    case 'edge': {
      const p = new DataView(new ArrayBuffer(8));
      p.setUint32(0, m.tUs >>> 0, true);
      p.setUint16(4, m.inputs, true);
      p.setUint16(6, m.changed, true);
      return frame(TYPE_EDGE, new Uint8Array(p.buffer));
    }
    case 'screen': {
      const p = new Uint8Array(4 + m.data.length);
      new DataView(p.buffer).setUint32(0, m.tUs >>> 0, true);
      p.set(m.data, 4);
      return frame(TYPE_SCREEN, p);
    }
    case 'setOutputs': {
      const p = new DataView(new ArrayBuffer(2));
      p.setUint16(0, m.outputs, true);
      return frame(TYPE_SET_OUTPUTS, new Uint8Array(p.buffer));
    }
    case 'setSafeOutputs': {
      const p = new DataView(new ArrayBuffer(2));
      p.setUint16(0, m.safe, true);
      return frame(TYPE_SET_SAFE, new Uint8Array(p.buffer));
    }
  }
}

function parse(type: number, p: Uint8Array): BridgeMessage | undefined {
  const v = new DataView(p.buffer, p.byteOffset, p.byteLength);
  switch (type) {
    case TYPE_SNAPSHOT:
      if (p.length !== 20) return undefined;
      return { type: 'snapshot', tUs: v.getUint32(0, true), x: v.getInt32(4, true), y1: v.getInt32(8, true), y2: v.getInt32(12, true), inputs: v.getUint16(16, true), outputs: v.getUint16(18, true) };
    case TYPE_EDGE:
      if (p.length !== 8) return undefined;
      return { type: 'edge', tUs: v.getUint32(0, true), inputs: v.getUint16(4, true), changed: v.getUint16(6, true) };
    case TYPE_SCREEN:
      if (p.length < 4) return undefined;
      return { type: 'screen', tUs: v.getUint32(0, true), data: Uint8Array.from(p.subarray(4)) };
    case TYPE_SET_OUTPUTS:
      if (p.length !== 2) return undefined;
      return { type: 'setOutputs', outputs: v.getUint16(0, true) };
    case TYPE_SET_SAFE:
      if (p.length !== 2) return undefined;
      return { type: 'setSafeOutputs', safe: v.getUint16(0, true) };
    default:
      return undefined; // 未知类型：校验通过但忽略，向后兼容
  }
}

export interface Decoder {
  push(bytes: Uint8Array): BridgeMessage[];
  reset(): void;
  stats(): { crcErrors: number; droppedBytes: number };
}

export function createDecoder(): Decoder {
  let buf: number[] = [];
  let crcErrors = 0;
  let droppedBytes = 0;
  return {
    push(bytes) {
      const out: BridgeMessage[] = [];
      for (const b of bytes) buf.push(b);
      for (;;) {
        const sof = buf.indexOf(SOF);
        if (sof < 0) { droppedBytes += buf.length; buf = []; break; }
        if (sof > 0) { droppedBytes += sof; buf = buf.slice(sof); }
        if (buf.length < 3) break;
        const len = buf[2]!;
        if (len > MAX_PAYLOAD) { droppedBytes++; buf.shift(); continue; }
        const total = 3 + len + 2;
        if (buf.length < total) break;
        const body = Uint8Array.from(buf.slice(1, 3 + len));
        if (crc16(body) === (buf[3 + len]! | (buf[4 + len]! << 8))) {
          const m = parse(buf[1]!, body.subarray(2));
          if (m) out.push(m);
          buf = buf.slice(total);
        } else {
          crcErrors++;
          droppedBytes++;
          buf.shift();
        }
      }
      return out;
    },
    reset() { buf = []; },
    stats: () => ({ crcErrors, droppedBytes }),
  };
}
