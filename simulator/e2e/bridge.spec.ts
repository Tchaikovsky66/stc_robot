import { test, expect } from '@playwright/test';

test.use({ baseURL: 'http://127.0.0.1:8098' });

test('桥接板数据：有符号步数、连接与新鲜度、IO 电平与引脚名；数据停止后告警', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('bridge')).toContainText('已连接 · 数据');
  await expect(page.getByTestId('bridge')).toHaveAttribute('data-state', 'fresh');
  await expect(page.getByTestId('card-x').getByTestId('steps')).toHaveText('-400 步');
  await expect(page.getByTestId('card-y1').getByTestId('steps')).toHaveText('2000 步');
  await page.getByRole('tab', { name: 'IO' }).click();
  const claw = page.locator('[data-io-name=clawRight]');
  await expect(claw).toContainText('P4.4');
  await expect(claw).toHaveAttribute('data-level', '1');
  await expect(page.locator('[data-io-name=clawLeft]')).toHaveAttribute('data-level', '0');
  const limit = page.locator('[data-io-name=y1Limit]');
  await expect(limit).toContainText('P3.4');
  await expect(limit).toHaveAttribute('data-level', '1'); // y1 在 100mm，限位未触发
  await expect(page.getByTestId('edge-list')).toContainText('machineStart → 1  +20000 µs');
  await expect(page.getByTestId('bridge')).toHaveAttribute('data-state', 'stale', { timeout: 8000 });
  await expect(page.getByTestId('bridge')).toContainText('数据已过期');
});

test('旁听迪文屏：步骤栏显示页号与步骤名，并显示脉冲数与X位置', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('step')).toHaveText('第21页 右边向X快进E80');
  await expect(page.getByTestId('screen-vars')).toContainText('当前脉冲数 150');
  await expect(page.getByTestId('screen-vars')).toContainText('当前X位置 -10');
});
