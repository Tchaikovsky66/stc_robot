// 防止“散弹式修改”：桥接板固件 pins.h 的位序、引脚名必须与服务端 io.ts 一致。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defaultLayout } from '../src/core/layout.ts';
import { INPUTS, OUTPUTS, safeOutputs } from '../src/core/io.ts';

const header = readFileSync(new URL('../../bridge-firmware/include/pins.h', import.meta.url), 'utf8');

/** 取出 constexpr int <array>[...] = { ... }; 里每行 `GPIO,  // bitN 名称 Pn.m ...` */
function parseArray(name: string) {
  const m = new RegExp(`${name}\\[\\w+\\]\\s*=\\s*\\{([\\s\\S]*?)\\};`).exec(header);
  assert.ok(m, `pins.h 里找不到 ${name}`);
  return [...m[1]!.matchAll(/(\d+),\s*\/\/\s*bit(\d+)\s+(.+?)\s+(P\d\.\d)/g)].map((x) => ({ gpio: Number(x[1]), bit: Number(x[2]), label: x[3]!, pin: x[4]! }));
}
const count = (name: string) => Number(new RegExp(`${name}\\s*=\\s*(\\d+);`).exec(header)![1]);

for (const [arr, countName, list] of [['IN_PIN', 'IN_COUNT', INPUTS], ['OUT_PIN', 'OUT_COUNT', OUTPUTS]] as const) {
  test(`pins.h ${arr} 的位序、单片机引脚名、含义与 io.ts 一致`, () => {
    const rows = parseArray(arr);
    assert.equal(count(countName), list.length);
    assert.equal(rows.length, list.length);
    rows.forEach((r, i) => {
      assert.equal(r.bit, i, `${arr} 第 ${i} 行注释的位号`);
      assert.equal(r.pin, list[i]!.pin, `bit${i} 单片机引脚`);
      assert.ok(list[i]!.label.startsWith(r.label), `bit${i}：io.ts 含义「${list[i]!.label}」应以 pins.h 的「${r.label}」开头`);
    });
    assert.equal(new Set(rows.map((r) => r.gpio)).size, rows.length, 'GPIO 不能重复');
  });
}

test('pins.h 的上电安全电平 DEFAULT_SAFE_OUTPUTS 等于默认布局下每路“未触发”电平（不是 0/0/0 后门）', () => {
  const m = /DEFAULT_SAFE_OUTPUTS\s*=\s*(0x[0-9A-Fa-f]+)/.exec(header);
  assert.ok(m, 'pins.h 里找不到 DEFAULT_SAFE_OUTPUTS');
  assert.equal(Number(m[1]), safeOutputs(defaultLayout().machine));
});
