// Seam：迪文屏旁听。输入是屏幕 TXD 字节（可任意切分），断言页号/步骤名与变量写入。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, existsSync } from 'node:fs';
import { PAGE_NAMES, createScreenListener } from '../src/core/screen.ts';
import { createSimulation } from '../src/core/simulation.ts';
import { defaultLayout } from '../src/core/layout.ts';
import { encode } from '../src/core/protocol.ts';

const bytes = (...b: number[]) => Uint8Array.from(b);
const page = (pp: number) => bytes(0x5a, 0xa5, 0x04, 0x80, 0x03, 0x00, pp);
const write = (vp: number, v: number) => bytes(0x5a, 0xa5, 0x05, 0x82, 0x00, vp, (v >> 8) & 0xff, v & 0xff);

test('固件页面切换帧 5A A5 04 80 03 00 PP：页号与迪文工程步骤名', () => {
  const s = createScreenListener();
  assert.equal(s.state().page, null);
  s.push(page(21), 0);
  assert.deepEqual([s.state().page, s.state().stepName], [21, '右边向X快进E80']);
  s.push(page(70), 0);
  assert.equal(s.state().stepName, '测试画面');
});

test('DGUS-II 风格页面帧 5A A5 07 82 00 84 5A 01 PH PL 同样识别；无工程图片的页号步骤名为 null', () => {
  const s = createScreenListener();
  s.push(bytes(0x5a, 0xa5, 0x07, 0x82, 0x00, 0x84, 0x5a, 0x01, 0x00, 0x13), 0);
  assert.deepEqual([s.state().page, s.state().stepName], [19, null]);
});

test('单字写入：当前脉冲数 0x0B、当前X/Y位置（有符号，0.1mm）记录最新值与写入日志', () => {
  const s = createScreenListener();
  s.push(write(0x0b, 150), 5);
  s.push(write(0x24, 0xfff6), 7); // -10
  s.push(write(0x25, 300), 9);
  const st = s.state();
  assert.deepEqual(st.vars.find((v) => v.vp === 0x0b), { vp: 0x0b, name: '当前脉冲数', raw: 150, value: 150, t: 5 });
  assert.equal(st.vars.find((v) => v.vp === 0x24)!.value, -10);
  assert.equal(st.vars.find((v) => v.vp === 0x24)!.name, '当前X位置');
  assert.deepEqual(st.writes.map((w) => [w.vp, w.value, w.t]), [[0x0b, 150, 5], [0x24, -10, 7], [0x25, 300, 9]]);
});

test('未命名 VP 也记录；写入日志只保留最近 50 条', () => {
  const s = createScreenListener();
  for (let i = 0; i < 60; i++) s.push(write(0x30, i), i);
  const st = s.state();
  assert.equal(st.writes.length, 50);
  assert.equal(st.writes[49].value, 59);
  assert.equal(st.vars.find((v) => v.vp === 0x30)!.name, null);
});

test('任意切分的字节流（逐字节）与垃圾前缀：同步到 5A A5 后解析', () => {
  const s = createScreenListener();
  const stream = [bytes(0x00, 0x13, 0x5a), page(24), write(0x24, 1234)];
  for (const chunk of stream) for (const b of chunk) s.push(bytes(b), 0);
  assert.equal(s.state().page, 24);
  assert.equal(s.state().vars.find((v) => v.vp === 0x24)!.value, 1234);
});

test('读请求（0x83）被忽略，不影响页号与变量', () => {
  const s = createScreenListener();
  s.push(page(2), 0);
  s.push(bytes(0x5a, 0xa5, 0x04, 0x83, 0x00, 0x00, 0x30), 0);
  s.push(bytes(0x5a, 0xa5, 0x04, 0x83, 0x01, 0x00, 0x44), 0);
  assert.equal(s.state().page, 2);
  assert.equal(s.state().writes.length, 0);
});

test('恢复出厂批量帧 LEN 误为 0x65：按 5A A5 重新同步，紧随其后的页面帧仍被识别', () => {
  const s = createScreenListener();
  const bulk = [0x5a, 0xa5, 0x65, 0x82, 0x00, 0x00, ...new Array(96).fill(0x11)];
  s.push(Uint8Array.from(bulk), 0);
  s.push(page(3), 0);
  assert.equal(s.state().page, 3);
  assert.equal(s.state().bad, 0);
});

test('批量写入配置缓存区更新 VP 0x0000.. 的变量值', () => {
  const s = createScreenListener();
  const data = new Array(96).fill(0);
  data[0x1c * 2 + 1] = 40; // VP 0x1C 左右速度 = 40
  s.push(Uint8Array.from([0x5a, 0xa5, 0x63, 0x82, 0x00, 0x00, ...data]), 0);
  assert.equal(s.state().vars.find((v) => v.vp === 0x1c)!.value, 40);
  assert.equal(s.state().vars.find((v) => v.vp === 0x1c)!.name, '左右速度');
});

test('核心集成：上行流的屏幕帧（type 0x03）经 world().screen 暴露页号、步骤名与变量；桥接板计数仍累计', () => {
  const sim = createSimulation(defaultLayout());
  const f = Uint8Array.from([...page(26), ...write(0x0b, 50)]);
  sim.apply({ t: 10, kind: 'upstream', bytes: encode({ type: 'screen', tUs: 1000, data: f }) });
  const w = sim.world();
  assert.deepEqual([w.screen.page, w.screen.stepName], [26, '右边Y1取下停']);
  assert.equal(w.screen.vars.find((v) => v.vp === 0x0b)!.value, 50);
  assert.equal(w.bridge.screenBytes, f.length);
  assert.equal(w.screen.writes[0].t, 10);
});

test('PAGE_NAMES 与迪文工程 DWIN_SET 里的 N*.bmp 逐一对应（61/62 与 7/8 同名是工程本身如此）', () => {
  const root = new URL('../../../dwin_project/', import.meta.url);
  const proj = readdirSync(root).find((d) => existsSync(new URL(`${d}/DWIN_SET/`, root)));
  assert.ok(proj, '找不到 dwin_project 下的工程');
  const files = new Map<number, string>();
  for (const f of readdirSync(new URL(`${proj}/DWIN_SET/`, root))) {
    const m = /^(\d+)(.+)\.bmp$/.exec(f);
    if (m) files.set(Number(m[1]), m[2]!);
  }
  assert.deepEqual(Object.fromEntries(files), PAGE_NAMES);
  assert.equal(PAGE_NAMES[61], PAGE_NAMES[7]);
  assert.equal(PAGE_NAMES[62], PAGE_NAMES[8]);
});
