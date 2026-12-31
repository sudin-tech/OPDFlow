/* global document, window */
import { expect, test } from '@playwright/test';
import { loadE2eFixtures } from './helpers.js';

let fixtures;

test.beforeAll(async () => {
  fixtures = await loadE2eFixtures();
});

async function signIn(page, email, password, nextPath = '/app') {
  await page.goto(`/login?next=${encodeURIComponent(nextPath)}`);
  await page.getByLabel(/^Email address \(required\)$/).fill(email);
  await page.getByLabel(/^Password \(required\)$/).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(new RegExp(`${nextPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), {
    timeout: 30_000,
  });
}

test('landing publishes real metadata, coverage copy, and keeps the hero and Flow Rail above the fold', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');

  await expect(page).toHaveTitle('Outpatient workflow for Nepali clinics | OPDFlow');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    /outpatient department workflow and digital health records/i,
  );
  await expect(page.locator('meta[property="og:type"]')).toHaveAttribute('content', 'website');
  await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute('content', 'OPDFlow');
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    'content',
    /OPDFlow.*outpatient workflow for Nepali clinics/i,
  );
  await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
    'content',
    /Check-in, priority queueing, doctor allocation, consultations, documents, lab workflow, and analytics/i,
  );
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary');
  await expect(page.locator('meta[name="twitter:title"]')).toHaveAttribute(
    'content',
    /OPDFlow.*outpatient workflow for Nepali clinics/i,
  );
  await expect(page.locator('meta[name="twitter:description"]')).toHaveAttribute(
    'content',
    /Check-in, priority queueing, doctor allocation, consultations, documents, lab workflow, and analytics/i,
  );

  await expect(page.getByRole('heading', { level: 1, name: 'Run the outpatient day in order.' })).toBeVisible();
  await expect(
    page.getByText(/OPDFlow brings check-in, queueing, doctor allocation, consultations, documents, and clinic analytics/),
  ).toBeVisible();
  await expect(page.getByText('Consultations, prescriptions, and role-shaped clinical records')).toBeVisible();
  await expect(page.getByText('Private documents with short-lived download and share links')).toBeVisible();
  await expect(page.getByText('Lab orders through tracked statuses with report attachments')).toBeVisible();
  await expect(page.getByText('Analytics and forecasts computed from recorded visits')).toBeVisible();
  await expect(page.getByText(/those surfaces keep a polling fallback rather than claiming live operation/)).toBeVisible();

  const flowRail = page.locator('ol[aria-label^="Outpatient day stages"]');
  const heroLink = page.getByRole('link', { name: 'Sign in to OPDFlow' });
  const headline = page.getByRole('heading', { level: 1, name: 'Run the outpatient day in order.' });

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    const boxes = await Promise.all([
      headline.boundingBox(),
      heroLink.boundingBox(),
      flowRail.boundingBox(),
    ]);
    for (const box of boxes) {
      expect(box).not.toBeNull();
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    }
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
  }
});

test('public waiting-room display polls, stays sanitized, caps upcoming tokens, and fits its screens', async ({
  page,
  request,
}) => {
  test.setTimeout(60_000);
  const { clinicDisplay, display } = fixtures;

  const apiResponse = await request.get(`/api/public/display/${clinicDisplay.slug}`);
  expect(apiResponse.status()).toBe(200);
  expect(apiResponse.headers()['cache-control']).toBe('no-store');
  const payload = await apiResponse.json();
  expect(payload.clinic).toEqual({
    slug: clinicDisplay.slug,
    displayName: clinicDisplay.displayName,
    timezone: clinicDisplay.timezone,
  });
  expect(Object.keys(payload).sort()).toEqual(['clinic', 'current', 'day', 'serverTime', 'upcoming']);
  expect(payload.current).toHaveLength(1);
  expect(payload.current[0]).toMatchObject({
    tokenNumber: display.currentToken,
    status: 'IN_CONSULTATION',
    roomLabel: display.roomLabel,
    doctorLabel: display.doctorLabel,
  });
  expect(Object.keys(payload.current[0]).sort()).toEqual(
    ['calledAt', 'doctorLabel', 'priority', 'roomLabel', 'startedAt', 'status', 'tokenNumber'].sort(),
  );
  expect(payload.upcoming.map((entry) => entry.tokenNumber)).toEqual(display.upcomingTokens);
  for (const entry of payload.upcoming) {
    expect(Object.keys(entry).sort()).toEqual(['priority', 'status', 'tokenNumber']);
  }
  const serialized = JSON.stringify(payload);
  for (const value of [
    ...display.patientNames,
    ...display.patientCodes,
    ...display.phones,
    ...display.patientIds,
  ]) {
    expect(serialized).not.toContain(value);
  }
  expect(serialized).not.toMatch(/patient|fullName|phone|dateOfBirth|diagnosis/i);

  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/display/${clinicDisplay.slug}`);
  await expect(page.getByRole('heading', { level: 1, name: clinicDisplay.displayName })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('Clinic time')).toBeVisible();
  await expect(page.getByText('Asia/Kathmandu').first()).toBeVisible();

  const nowServing = page.locator('section[aria-labelledby="now-serving-heading"]');
  await expect(nowServing.getByText(String(display.currentToken), { exact: true })).toBeVisible();
  await expect(nowServing.getByText(display.roomLabel, { exact: true })).toBeVisible();
  await expect(nowServing.getByText(display.doctorLabel, { exact: true })).toBeVisible();
  await expect(nowServing.getByRole('list', { name: `Token ${display.currentToken} journey` })).toBeVisible();

  const upcoming = page.locator('section[aria-labelledby="upcoming-heading"]');
  await expect(upcoming.getByRole('heading', { name: 'Upcoming tokens' })).toBeVisible();
  await expect(upcoming.getByText('5 waiting', { exact: true })).toBeVisible();
  const upcomingItems = upcoming.locator('ol > li');
  await expect(upcomingItems).toHaveCount(display.upcomingTokens.length);
  for (let index = 0; index < display.upcomingTokens.length; index += 1) {
    await expect(upcomingItems.nth(index)).toContainText(String(display.upcomingTokens[index]));
  }
  await expect(upcoming).not.toContainText(String(display.cappedToken));

  const footer = page.locator('footer');
  const status = footer.locator('[role="status"]');
  await expect(status).toContainText('Polling');
  await expect(status).toContainText(/Polling every 5 seconds\. Updated \d{1,2}:\d{2} [AP]M\./);
  await expect(footer).toContainText('No patient names are shown on this display.');

  const bodyText = await page.locator('body').innerText();
  for (const value of [...display.patientNames, ...display.patientCodes, ...display.phones]) {
    expect(bodyText).not.toContain(value);
  }
  expect(bodyText).not.toContain('Confidential');
  expect(bodyText).not.toContain('DISP-SECRET');

  for (const viewport of [
    { width: 1920, height: 1080 },
    { width: 1280, height: 720 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(nowServing).toBeVisible();
    await expect(upcoming).toBeVisible();
    await expect(footer).toBeVisible();
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
  }
});

test('authenticated display requests a realtime token, degrades honestly, and the app shell banners offline', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const { clinicDisplay, display, displayAdmin, password } = fixtures;
  const tokenResponses = [];
  page.on('response', (response) => {
    if (response.url().includes('/api/realtime/token')) {
      tokenResponses.push(response.status());
    }
  });

  await signIn(page, displayAdmin.email, password, '/app');
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible({ timeout: 30_000 });

  // Same offline banner contract on the clinic shell.
  await page.context().setOffline(true);
  const offlineBanner = page.getByText(
    'You are offline. Showing the last loaded data; changes will fail until the connection returns.',
  );
  await expect(offlineBanner).toBeVisible();
  await page.context().setOffline(false);
  await expect(offlineBanner).toHaveCount(0);

  await page.goto(`/display/${clinicDisplay.slug}`);
  await expect(page.getByRole('heading', { level: 1, name: clinicDisplay.displayName })).toBeVisible({
    timeout: 30_000,
  });

  await expect.poll(() => tokenResponses.length, { timeout: 15_000 }).toBeGreaterThan(0);
  expect(tokenResponses.every((status) => status === 200)).toBe(true);

  const footerStatus = page.locator('footer [role="status"]');
  await expect(footerStatus).toContainText(/Reconnecting|Offline/, { timeout: 15_000 });
  await expect(footerStatus).toContainText('Updated');
  const statusText = await footerStatus.innerText();
  expect(statusText).not.toContain('Live updates');
  await expect(
    page
      .locator('section[aria-labelledby="now-serving-heading"]')
      .getByText(String(display.currentToken), { exact: true }),
  ).toBeVisible();
});

test('platform console links to the display, reports queue maintenance, and banners offline', async ({ page }) => {
  test.setTimeout(120_000);
  const { platformAdmin, password, clinicDisplay } = fixtures;

  await signIn(page, platformAdmin.email, password, '/platform');
  await expect(page.getByRole('heading', { level: 1, name: 'Clinics' })).toBeVisible({ timeout: 30_000 });

  const clinicRow = page.locator('tr', { hasText: clinicDisplay.displayName });
  await clinicRow.getByRole('link', { name: 'Open' }).click();
  await expect(page).toHaveURL(new RegExp(`/platform/clinics/${clinicDisplay.id}$`));
  await expect(page.getByRole('heading', { level: 1, name: clinicDisplay.displayName })).toBeVisible({
    timeout: 30_000,
  });

  const displayLink = page.getByRole('link', { name: `/display/${clinicDisplay.slug}` });
  await expect(displayLink).toBeVisible();
  await expect(displayLink).toHaveAttribute('href', `/display/${clinicDisplay.slug}`);
  await expect(displayLink).toHaveAttribute('target', '_blank');
  await expect(displayLink).toHaveAttribute('rel', 'noreferrer');

  const [displayTab] = await Promise.all([page.waitForEvent('popup'), displayLink.click()]);
  await displayTab.bringToFront();
  await displayTab.waitForURL(`**/display/${clinicDisplay.slug}`);
  await expect(displayTab.getByRole('heading', { level: 1, name: clinicDisplay.displayName })).toBeVisible({
    timeout: 30_000,
  });
  await displayTab.close();
  await page.bringToFront();

  await page.getByRole('link', { name: 'Realtime queue' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Realtime status' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('region', { name: 'Realtime event counts' })).toBeVisible();
  await expect(page.getByText('Publisher configured')).toBeVisible();

  await page.getByRole('button', { name: 'Process queue' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Process realtime queue' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Process queue' }).click();
  await expect(dialog).toHaveCount(0);
  const result = page.getByRole('status').filter({ hasText: 'Last queue maintenance result' });
  await expect(result).toBeVisible();
  await expect(result).toContainText(
    /Selected \d+ pending events, published \d+, failed \d+, purged \d+ events older than the retention window\./,
  );

  await page.context().setOffline(true);
  const offlineBanner = page.getByText(
    'You are offline. Showing the last loaded data; changes will fail until the connection returns.',
  );
  await expect(offlineBanner).toBeVisible();
  await page.context().setOffline(false);
  await expect(offlineBanner).toHaveCount(0);
});
