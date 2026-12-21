import { expect, test } from '@playwright/test';

test('health endpoint reports API and database status', async ({ request }) => {
  const response = await request.get('/api/health');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok', db: 'up' });
  expect(response.headers()['cache-control']).toBe('no-store');
});

test('foundation screen loads health state and 404 returns home', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Foundation is running' })).toBeVisible();
  await expect(page.getByText('API healthy — database connected')).toBeVisible();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();

  await page.goto('/this-route-does-not-exist');
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to home' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Foundation is running' })).toBeVisible();
});
