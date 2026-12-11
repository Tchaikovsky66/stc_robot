import { test, expect, type Page } from '@playwright/test';

const card = (p: Page, axis: string) => p.getByTestId(`card-${axis}`);

test('手动移动 X：轴卡片显示步数与 mm，正视图机械手跟着动', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('conn')).toHaveText('已连接');
  const before = await page.getByTestId('gantry').getAttribute('transform');
  await card(page, 'x').getByRole('button', { name: '+10mm' }).click();
  await expect(card(page, 'x').getByTestId('mm')).toHaveText('10.0 mm');
  await expect(card(page, 'x').getByTestId('steps')).toHaveText('200 步');
  expect(await page.getByTestId('gantry').getAttribute('transform')).not.toBe(before);
});

test('两台设备共享：A 点击爪，B 立刻看到', async ({ browser }) => {
  const a = await (await browser.newContext()).newPage();
  const b = await (await browser.newContext()).newPage();
  await a.goto('/'); await b.goto('/');
  await expect(b.getByTestId('conn')).toHaveText('已连接');
  await card(a, 'y1').getByRole('button', { name: '+10mm' }).click();
  await expect(card(b, 'y1').getByTestId('mm')).toHaveText('10.0 mm');
  await a.getByRole('tab', { name: 'IO' }).click();
  await b.getByRole('tab', { name: 'IO' }).click();
  await a.getByRole('button', { name: '右爪' }).click();
  await expect(b.getByRole('button', { name: '右爪' })).toHaveAttribute('aria-pressed', 'true');
});

test('现场布局可编辑并保存，刷新后保留', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('tab', { name: '现场布局' }).click();
  const len = page.getByLabel('转子长度 mm');
  await expect(len).toHaveValue('150');
  await len.fill('180');
  await page.getByRole('button', { name: '保存布局' }).click();
  await page.reload();
  await page.getByRole('tab', { name: '现场布局' }).click();
  await expect(page.getByLabel('转子长度 mm')).toHaveValue('180');
});

test.describe('手机竖屏', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('无横向滚动，可点区域不小于 48px', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('conn')).toHaveText('已连接');
    for (const tab of await page.getByRole('tab').allTextContents()) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${tab} 标签页横向溢出`).toBeLessThanOrEqual(0);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll('button, input, [role=tab]')]
          .filter((e) => (e as HTMLElement).offsetParent !== null)
          .map((e) => { const r = e.getBoundingClientRect(); return { n: e.getAttribute('aria-label') ?? e.textContent ?? e.id, w: r.width, h: r.height }; })
          .filter((r) => r.w < 47.5 || r.h < 47.5));
      expect(small, `${tab} 标签页存在小于 48px 的控件`).toEqual([]);
    }
  });
});

test.describe('横屏', () => {
  test.use({ viewport: { width: 900, height: 420 } });
  test('正视图在左、面板在右', async ({ page }) => {
    await page.goto('/');
    const v = await page.getByTestId('view').boundingBox();
    const p = await page.locator('#panel').boundingBox();
    expect(v!.x + v!.width).toBeLessThanOrEqual(p!.x + 1);
  });
});

test('正视图支持缩放', async ({ page }) => {
  await page.goto('/');
  const vb = () => page.getByTestId('view').getAttribute('viewBox');
  const before = await vb();
  await page.getByRole('button', { name: '放大' }).click();
  expect(await vb()).not.toBe(before);
  await page.getByRole('button', { name: '复位视图' }).click();
  expect(await vb()).toBe(before);
});

test('正视图支持拖动平移', async ({ page }) => {
  await page.goto('/');
  const vb = () => page.getByTestId('view').getAttribute('viewBox');
  const before = await vb();
  const box = (await page.getByTestId('view').boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 100);
  await page.mouse.down();
  await page.mouse.move(box.x + 180, box.y + 130, { steps: 4 });
  await page.mouse.up();
  expect(await vb()).not.toBe(before);
});

test('供料：预置场景、手动放料与强制来料按钮', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('tab', { name: '供料' }).click();
  await page.locator('[data-preset=empty]').click();
  await expect(page.getByTestId('rotor')).toHaveCount(0);
  await page.getByTestId('feed').click();
  await expect(page.getByTestId('rotor')).toHaveCount(1);
  await expect(page.getByTestId('rotor')).toHaveAttribute('data-place', 'pickup');
  await page.locator('[data-preset=finishOccupied]').click();
  await expect(page.getByTestId('rotor')).toHaveAttribute('data-place', 'finish');
  await page.getByTestId('take').click();
  await expect(page.getByTestId('rotor')).toHaveCount(0);
  await expect(page.getByTestId('force-incoming')).toBeVisible();
  const box = await page.getByTestId('force-incoming').boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(48);
});

test('事故：Y1 未回顶部就移动 X，正视图标红定位，事故页列出并带时间戳', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('conn')).toHaveText('已连接');
  const before = await page.getByTestId('accident-mark').count();
  await card(page, 'y1').getByRole('button', { name: '+10mm' }).click();
  await card(page, 'x').getByRole('button', { name: '+10mm' }).click();
  await expect(page.getByTestId('accident-mark')).toHaveCount(before + 1);
  await expect(page.getByTestId('accident-mark').last()).toHaveAttribute('data-kind', 'collision');
  await page.getByRole('tab', { name: '事故' }).click();
  await expect(page.getByTestId('accident-row').first()).toContainText('撞机');
  await expect(page.getByTestId('anti-status')).toContainText('正常');
  await card(page, 'y1').getByRole('button', { name: '-10mm' }).click(); // 复位，避免影响其他用例
  await card(page, 'x').getByRole('button', { name: '-10mm' }).click();
});

test('日志：事件带时间戳按新到旧列出，事故行标红', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('conn')).toHaveText('已连接');
  await page.getByRole('tab', { name: '日志' }).click();
  await expect(page.locator('#tabBody')).not.toContainText('后续工单');
  await card(page, 'y1').getByRole('button', { name: '+10mm' }).click();
  await card(page, 'x').getByRole('button', { name: '+10mm' }).click();
  const first = page.getByTestId('log-row').first();
  await expect(first).toContainText('撞机');
  await expect(first).toHaveAttribute('data-kind', 'accident');
  await expect(first).toContainText(/\d+\.\d{2}s/);
  await card(page, 'y1').getByRole('button', { name: '-10mm' }).click(); // 复位，避免影响其他用例
  await card(page, 'x').getByRole('button', { name: '-10mm' }).click();
});

test('急停按钮拉低单片机急停输入（IO 面板 0），再按复位；加工设备异常可注入并在页面与 IO 显示', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('conn')).toHaveText('已连接');
  await page.getByRole('tab', { name: 'IO' }).click();
  const lvl = (name: string) => page.locator(`[data-io-name=${name}] .io-lvl`);
  await expect(lvl('estop')).toHaveText('1');
  const estop = page.getByTestId('estop');
  expect((await estop.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await estop.click();
  await expect(lvl('estop')).toHaveText('0');
  await expect(estop).toHaveAttribute('aria-pressed', 'true');
  await estop.click();
  await expect(lvl('estop')).toHaveText('1');

  // 空闲且无转子：原生极性下三路握手信号均为 0；注入异常后异常信号变 1（原生有效电平）
  await expect(lvl('machineHome')).toHaveText('0');
  await page.getByRole('tab', { name: '加工设备' }).click();
  await expect(page.getByTestId('machine-state')).toContainText('空闲');
  await page.getByTestId('machine-inject').click();
  await expect(page.getByTestId('machine-state')).toContainText('异常');
  await expect(page.getByTestId('machine-label')).toContainText('异常');
  await page.getByRole('tab', { name: 'IO' }).click();
  await expect(lvl('machineFault')).toHaveText('1');
  await page.getByRole('tab', { name: '加工设备' }).click();
  await page.getByTestId('machine-clear').click();
  await expect(page.getByTestId('machine-state')).toContainText('空闲');
});

test('IO 面板可强制加工设备握手信号：原位置强制 OFF 后电平变 1，回到自动恢复', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('tab', { name: 'IO' }).click();
  const lvl = page.locator('[data-io-name=machineHome] .io-lvl');
  await expect(lvl).toHaveText('0');
  await page.locator('[data-sensor=machineHome][data-mode=off]').click();
  await expect(lvl).toHaveText('1');
  await page.locator('[data-sensor=machineHome][data-mode=auto]').click();
  await expect(lvl).toHaveText('0');
});

test('IO 面板：大号指示灯按各信号极性显示有效/无效；12 路回送信号都可强制（含限位与防撞）', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('conn')).toHaveText('已连接');
  await page.getByRole('tab', { name: 'IO' }).click();
  const row = (name: string) => page.locator(`[data-io-name=${name}]`);
  // 指示灯不小于 36px
  const led = await row('rightDetect').locator('.led').boundingBox();
  expect(led!.width).toBeGreaterThanOrEqual(36);
  // 空闲空设备：P2.0 电平 0 但高有效 -> 无效；P2.2 电平 0 低有效 -> 有效
  await expect(row('machineHasRotor')).toHaveAttribute('data-level', '0');
  await expect(row('machineHasRotor')).toHaveAttribute('data-active', 'false');
  await expect(row('machineHome')).toHaveAttribute('data-active', 'true');
  await expect(row('machineHome').locator('.io-state')).toHaveText('有效');
  for (const s of ['xRightLimit', 'xLeftLimit', 'y1Limit', 'y2Limit', 'estop', 'antiCollision']) {
    await expect(page.locator(`[data-sensor=${s}][data-mode=on]`)).toBeVisible();
  }
  await page.locator('[data-sensor=antiCollision][data-mode=on]').click();
  await expect(row('antiCollision')).toHaveAttribute('data-level', '0');
  await expect(row('antiCollision')).toHaveAttribute('data-active', 'true');
  await page.locator('[data-sensor=antiCollision][data-mode=auto]').click();
  await expect(row('antiCollision')).toHaveAttribute('data-level', '1');
});

// 直接向服务端发一条操作（模拟单片机启动信号之外的状态恢复，用来摆出"加工中"）
const sendOp = (page: Page, op: Record<string, unknown>) => page.evaluate((o) => new Promise<void>((res) => {
  const ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onopen = () => { ws.send(JSON.stringify({ type: 'op', op: o })); setTimeout(() => { ws.close(); res(); }, 100); };
}), op);

test('正视图加工设备（外圆精车机，状态优先）：按状态着色，大字状态、剩余时间进度条、原位可上下料', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('conn')).toHaveText('已连接');
  const machine = page.getByTestId('machine');
  await expect(machine).toHaveAttribute('data-state', 'idle');
  await expect(page.getByTestId('machine-label')).toContainText('空闲');
  await expect(page.getByTestId('machine-home')).toContainText('可上下料');
  await expect(page.getByTestId('machine-progress')).toHaveAttribute('data-progress', '0');

  await sendOp(page, { kind: 'setMachine', machine: { state: 'processing', home: false, remainingMs: 60_000 } });
  await expect(machine).toHaveAttribute('data-state', 'processing');
  await expect(page.getByTestId('machine-label')).toContainText('加工中');
  await expect(page.getByTestId('machine-detail')).toContainText('剩余');
  await expect(page.getByTestId('machine-home')).not.toContainText('可上下料');
  const p = Number(await page.getByTestId('machine-progress').getAttribute('data-progress'));
  expect(p).toBeGreaterThanOrEqual(0);
  expect(p).toBeLessThan(1);

  await sendOp(page, { kind: 'setMachine', machine: { state: 'done', home: true, remainingMs: 0 } });
  await expect(machine).toHaveAttribute('data-state', 'done');
  await expect(page.getByTestId('machine-progress')).toHaveAttribute('data-progress', '1');
  await sendOp(page, { kind: 'setMachine', machine: { state: 'idle', home: true, remainingMs: 0 } }); // 复位
});

test('每个标签页都有实际内容，不只是一行提示文字', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('conn')).toHaveText('已连接');
  const tabs = await page.getByRole('tab').allTextContents();
  expect(tabs.length).toBeGreaterThan(0);
  for (const tab of tabs) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    // 只有一个 .hint 段落的页面就是占位（例如曾经的「日志：后续工单实现。」）
    await expect(page.locator('#tabBody > *:not(.hint)'), `${tab} 标签页只有提示文字`).not.toHaveCount(0);
  }
});
