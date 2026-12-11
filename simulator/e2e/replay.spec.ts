// Seam 2：服务端以回放模式载入固定录制 fixtures/replay-sample.jsonl，网页可暂停、调速、拖动进度。
import { test, expect, type Page } from '@playwright/test';

test.use({ baseURL: 'http://127.0.0.1:8097' });

const openOffline = async (page: Page) => {
  await page.goto('/');
  await expect(page.getByTestId('conn')).toHaveText('已连接');
  await page.getByRole('tab', { name: '离线' }).click();
};
const seek = (page: Page, ms: number) => page.getByTestId('replay-seek').fill(String(ms));
const y1 = (page: Page) => page.getByTestId('card-y1').getByTestId('steps');

test('回放模式：步骤栏提示，拖动进度得到固定状态，重复跳转一致', async ({ page }) => {
  await openOffline(page);
  await expect(page.getByTestId('step')).toHaveText('回放模式');
  await expect(page.getByTestId('replay-pos')).toContainText('/ 5.00 s');
  await seek(page, 1000);
  await expect(y1(page)).toHaveText('2000 步');
  await expect(page.getByTestId('replay-pos')).toContainText('1.00 s');
  await seek(page, 4000);
  await expect(y1(page)).toHaveText('0 步');
  await page.getByRole('tab', { name: 'IO' }).click();
  await expect(page.locator('[data-io-name=y1Limit]')).toHaveAttribute('data-level', '0');
  await page.getByRole('tab', { name: '离线' }).click();
  await seek(page, 1000);
  await expect(y1(page)).toHaveText('2000 步');
  await seek(page, 4000);
  await expect(y1(page)).toHaveText('0 步');
});

test('回放：播放推进、暂停停住、调速', async ({ page }) => {
  await openOffline(page);
  await seek(page, 0);
  await page.getByTestId('replay-speed').selectOption('8');
  await page.getByTestId('replay-play').click();
  await expect(page.getByTestId('replay-play')).toHaveText('暂停');
  await expect(page.getByTestId('replay-play')).toHaveText('播放', { timeout: 5000 }); // 8× 下约 0.7s 播完自动停止
  await expect(page.getByTestId('replay-pos')).toHaveText('5.00 s / 5.00 s');
  await seek(page, 2000);
  await page.getByTestId('replay-speed').selectOption('0.25');
  await page.getByTestId('replay-play').click();
  await page.getByTestId('replay-play').click(); // 暂停
  const pos = await page.getByTestId('replay-pos').textContent();
  await page.waitForTimeout(400);
  await expect(page.getByTestId('replay-pos')).toHaveText(pos!);
});

test.describe('手机竖屏', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test('离线标签页无横向滚动，可点区域不小于 48px', async ({ page }) => {
    await openOffline(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll('button, input, select, [role=tab]')]
        .filter((e) => (e as HTMLElement).offsetParent !== null)
        .map((e) => { const r = e.getBoundingClientRect(); return { n: e.getAttribute('aria-label') ?? e.textContent, w: r.width, h: r.height }; })
        .filter((r) => r.w < 47.5 || r.h < 47.5));
    expect(small).toEqual([]);
  });
});
