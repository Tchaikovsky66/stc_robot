// 传输层：串口之上的重连与心跳。测试用假串口，不需要硬件。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBridgeLink, type RawPort } from '../src/bridge-link.ts';

class FakePort implements RawPort {
  written: Uint8Array[] = [];
  closed = false;
  onData: (b: Uint8Array) => void = () => {};
  onClose: () => void = () => {};
  write(b: Uint8Array) { this.written.push(b); }
  close() { this.closed = true; }
  emitData(b: number[]) { this.onData(Uint8Array.from(b)); }
  drop() { this.onClose(); }
}

const until = async (cond: () => boolean, ms = 1000) => {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('等待超时');
    await new Promise((r) => setTimeout(r, 2));
  }
};

test('打开失败时按间隔重试，成功后报告连接并转发上行字节', async () => {
  const ports: FakePort[] = [];
  let attempts = 0;
  const events: string[] = [];
  const got: number[][] = [];
  const link = createBridgeLink({
    open: async () => { attempts++; if (attempts < 3) throw new Error('no device'); const p = new FakePort(); ports.push(p); return p; },
    retryMs: 5,
    onStatus: (up) => events.push(up ? 'up' : 'down'),
    onBytes: (b) => got.push([...b]),
  });
  await until(() => ports.length === 1);
  assert.equal(attempts, 3);
  ports[0]!.emitData([1, 2, 3]);
  assert.deepEqual(got, [[1, 2, 3]]);
  assert.deepEqual(events, ['up']);
  link.close();
});

test('串口掉线后报告断开并自动重连，重连后继续收数据', async () => {
  const ports: FakePort[] = [];
  const events: string[] = [];
  const got: number[][] = [];
  const link = createBridgeLink({
    open: async () => { const p = new FakePort(); ports.push(p); return p; },
    retryMs: 5,
    onStatus: (up) => events.push(up ? 'up' : 'down'),
    onBytes: (b) => got.push([...b]),
  });
  await until(() => ports.length === 1);
  ports[0]!.drop();
  await until(() => ports.length === 2);
  ports[1]!.emitData([9]);
  assert.deepEqual(events, ['up', 'down', 'up']);
  assert.deepEqual(got, [[9]]);
  link.close();
});

test('write 在断线时被丢弃（不抛错），连接时写到当前串口', async () => {
  const ports: FakePort[] = [];
  const link = createBridgeLink({ open: async () => { const p = new FakePort(); ports.push(p); return p; }, retryMs: 5, onStatus: () => {}, onBytes: () => {} });
  link.write(Uint8Array.of(1)); // 尚未连接
  await until(() => ports.length === 1);
  link.write(Uint8Array.of(2));
  assert.deepEqual(ports[0]!.written.map((b) => [...b]), [[2]]);
  ports[0]!.drop();
  link.write(Uint8Array.of(3));
  assert.equal(ports[0]!.written.length, 1);
  link.close();
});

test('close 后不再重连，并关闭当前串口', async () => {
  const ports: FakePort[] = [];
  const link = createBridgeLink({ open: async () => { const p = new FakePort(); ports.push(p); return p; }, retryMs: 5, onStatus: () => {}, onBytes: () => {} });
  await until(() => ports.length === 1);
  link.close();
  assert.equal(ports[0]!.closed, true);
  ports[0]!.drop();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(ports.length, 1);
});
