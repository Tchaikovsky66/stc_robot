// 仓库卫生检查：占位文字和术语表 _Avoid_ 词。属于机械检查，交给测试，不靠审查。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const SIM = join(import.meta.dirname, '../..');
const REPO = join(SIM, '..');
const SKIP_DIRS = new Set(['node_modules', 'dist', 'fixtures', '.pio', 'test-results', 'playwright-report', 'data', 'recordings']);
const TEXT = /\.(ts|js|mjs|html|css|md|h|cpp|c|ino|ini)$/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return SKIP_DIRS.has(n) ? [] : walk(p);
    return TEXT.test(n) ? [p] : [];
  });
}
const rel = (p: string) => relative(SIM, p);

test('占位：网页与服务端源码里没有未完成的占位文字', () => {
  const files = [...walk(join(SIM, 'server/src')), ...walk(join(SIM, 'web/src')), ...walk(join(SIM, 'web/public')), ...walk(join(SIM, 'bridge-firmware'))];
  const hits = files.flatMap((f) => readFileSync(f, 'utf8').split('\n')
    .map((l, i) => (/后续工单|占位|TODO|FIXME/.test(l) ? `${rel(f)}:${i + 1}: ${l.trim()}` : null))
    .filter((x): x is string => x !== null));
  assert.deepEqual(hits, [], '把功能做完，或从界面上去掉入口');
});

/** 要看上下文才能判断的词：带「单独使用时」这类限定语，或会命中合法复合词（「参数」命中「固件参数」）。 */
const QUALIFIERS = /单独使用时|作为信号名可用/;
const CONTEXTUAL = new Set(['参数']);

/** 术语表里的 _Avoid_ 词（只取中文词；英文词如 robot、simulator 是代码标识符和目录名，不查）。 */
export function avoidTerms(glossary: string): { term: string; use: string }[] {
  const out: { term: string; use: string }[] = [];
  for (const block of glossary.split(/\n(?=\*\*)/)) {
    const use = /^\*\*(.+?)\*\*/.exec(block)?.[1] ?? '';
    const line = /_Avoid_:\s*(.+)/.exec(block)?.[1];
    if (!line) continue;
    for (const raw of line.split('、')) {
      if (QUALIFIERS.test(raw)) continue;
      const t = raw.replace(/（.*$/, '').trim();
      if (!t || CONTEXTUAL.has(t) || !/[\u4e00-\u9fff]/.test(t)) continue;
      out.push({ term: t, use });
    }
  }
  return out;
}

/** 逐字镜像外部名字的文件：迪文工程的页名/变量名、合成固件里照搬的固件标识符。 */
const MIRRORS = new Set(['server/src/core/screen.ts', 'server/test/support/synthetic-firmware.ts']);

test('术语：模拟器代码、界面和文档使用术语表里的词（反引号内的固件原文除外）', () => {
  const terms = avoidTerms(readFileSync(join(REPO, 'GLOSSARY.md'), 'utf8'));
  const names = terms.map((t) => t.term);
  for (const t of ['吸爪', '工件', '铁芯', '加工设备复位', '等待处']) assert.ok(names.includes(t), `术语表解析缺少「${t}」`);
  for (const t of ['机床', '参数', 'X 左防撞']) assert.ok(!names.includes(t), `「${t}」要看上下文，不应机械检查`);
  const files = walk(SIM).filter((f) => !MIRRORS.has(rel(f)) && rel(f) !== 'server/test/repo-hygiene.test.ts');
  const hits: string[] = [];
  for (const f of files) {
    readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
      const plain = l.replace(/`[^`]*`/g, '');
      for (const { term, use } of terms) if (plain.includes(term)) hits.push(`${rel(f)}:${i + 1}: 「${term}」→ 用「${use}」`);
    });
  }
  assert.deepEqual(hits, []);
});
