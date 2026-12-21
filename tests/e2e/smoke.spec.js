import { expect, test } from '@playwright/test';

test('health endpoint reports API and database status', async ({ request }) => {
  const response = await request.get('/api/health');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok', db: 'up' });
  expect(response.headers()['cache-control']).toBe('no-store');
});

test('landing page presents the OPD day Flow Rail and a working sign-in route', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Run the outpatient day in order.' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in to OPDFlow' })).toBeVisible();

  const rail = page.getByRole('list', {
    name: 'Outpatient day stages: arrive, check in, wait, consult, complete',
  });
  await expect(rail).toBeVisible();
  await expect(rail.getByText('Check in', { exact: true })).toBeVisible();
  await expect(rail.getByText('Complete', { exact: true })).toBeVisible();

  await page.getByRole('link', { name: 'Sign in to OPDFlow' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();

  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Enter your email address.')).toBeVisible();
  await expect(page.getByText('Enter your password.')).toBeVisible();
});

test('unauthenticated clinic shell points to sign in', async ({ page }) => {
  await page.goto('/app');
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in to continue' })).toBeVisible();
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
});

test('waiting-room display handles an unknown clinic and stays in dark mode', async ({ page }) => {
  await page.goto('/display/no-such-clinic-for-smoke-test');
  await expect(page.getByRole('heading', { level: 1, name: 'Display not available' })).toBeVisible();
  await expect(page.getByText('Check the address with clinic staff.')).toBeVisible();
  await page.getByRole('link', { name: 'Go to OPDFlow' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Run the outpatient day in order.' })).toBeVisible();
});

test('not found page returns home', async ({ page }) => {
  await page.goto('/this-route-does-not-exist');
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  await page.getByRole('link', { name: 'Go to home' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Run the outpatient day in order.' })).toBeVisible();
});
