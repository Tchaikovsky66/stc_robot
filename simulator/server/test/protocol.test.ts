import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc16, createDecoder, encode, type BridgeMessage } from '../src/core/protocol.ts';

const snap: BridgeMessage = { type: 'snapshot', tUs: 123456, x: -2000, y1: 40, y2: 2_000_000_000, inputs: 0b0101, outputs: 0x0ffe };

test('CRC-16/CCITT-FALSE 校验值（标准测试向量 "123456789" = 0x29B1）', () => {
  assert.equal(crc16(new TextEncoder().encode('123456789')), 0x29b1);
});

test('固定字节：线上格式的已知帧（固件 host 测试 test/host_protocol.cpp 断言同一组字节）', () => {
  assert.equal(Buffer.from(encode({ type: 'setOutputs', outputs: 0x0fff })).toString('hex'), 'a58102ff0f3cb3');
  // 断线安全电平：默认布局下 P2.0/P2.1（高有效）未触发 = 0，其余 = 1
  assert.equal(Buffer.from(encode({ type: 'setSafeOutputs', safe: 0x0e7f })).toString('hex'), 'a582027f0e5923');
  assert.equal(
    Buffer.from(encode({ type: 'snapshot', tUs: 123456, x: -2000, y1: 40, y2: 7, inputs: 5, outputs: 0x0ffe })).toString('hex'),
    'a5011440e2010030f8ffff28000000070000000500fe0f9e40',
  );
});

test('五种消息编码后再解码得到原值（含负步数）', () => {
  const msgs: BridgeMessage[] = [
    snap,
    { type: 'edge', tUs: 4_000_000_000, inputs: 0b1000, changed: 0b1000 },
    { type: 'screen', tUs: 7, data: Uint8Array.from([0x5a, 0xa5, 0x03, 0x80]) },
    { type: 'setOutputs', outputs: 0x0123 },
    { type: 'setSafeOutputs', safe: 0x0e7f },
  ];
  const d = createDecoder();
  const out = d.push(Uint8Array.from(msgs.flatMap((m) => [...encode(m)])));
  assert.deepEqual(out, msgs);
});

test('分多段到达（每次 1 字节）也能解出', () => {
  const d = createDecoder();
  const all = [...encode(snap), ...encode(snap)];
  const out: BridgeMessage[] = [];
  for (const b of all) out.push(...d.push(Uint8Array.of(b)));
  assert.deepEqual(out, [snap, snap]);
});

test('自同步：前导垃圾、帧间垃圾、含 0xA5 的垃圾都被跳过，后续帧不丢', () => {
  const d = createDecoder();
  const junk = Uint8Array.from([0x00, 0xa5, 0xa5, 0x01, 0xff, 0xa5, 0x02]);
  const out = d.push(Uint8Array.from([...junk, ...encode(snap), ...junk, ...encode(snap)]));
  assert.deepEqual(out, [snap, snap]);
});

test('校验失败的帧被丢弃并计数，紧随其后的合法帧仍能解出', () => {
  const d = createDecoder();
  const bad = Uint8Array.from(encode(snap));
  bad[8] ^= 0x01; // 破坏载荷
  const out = d.push(Uint8Array.from([...bad, ...encode({ type: 'setOutputs', outputs: 1 })]));
  assert.deepEqual(out, [{ type: 'setOutputs', outputs: 1 }]);
  assert.equal(d.stats().crcErrors >= 1, true);
});

test('损坏帧的载荷里藏着一个合法帧时，也能从中恢复', () => {
  const inner = encode({ type: 'setOutputs', outputs: 0x0abc });
  const outerBad = Uint8Array.from([0xa5, 0x03, 0x20, ...inner, 0, 0, 0]); // 声称 32 字节载荷，校验必错
  const d = createDecoder();
  const out = d.push(Uint8Array.from([...outerBad, ...new Array(40).fill(0)]));
  assert.deepEqual(out, [{ type: 'setOutputs', outputs: 0x0abc }]);
});

test('未知类型但校验正确的帧被忽略，不影响后续帧', () => {
  const body = [0x7f, 0x01, 0x42];
  const c = crc16(Uint8Array.from(body));
  const d = createDecoder();
  const out = d.push(Uint8Array.from([0xa5, ...body, c & 0xff, c >> 8, ...encode(snap)]));
  assert.deepEqual(out, [snap]);
});
