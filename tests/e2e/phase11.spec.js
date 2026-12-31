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

function headerValues(headersArray, name) {
  return headersArray.filter((header) => header.name.toLowerCase() === name).map((header) => header.value);
}

test('shell routes carry the strict production CSP and security headers while API routes keep the API CSP', async ({
  request,
}) => {
  test.setTimeout(60_000);
  const shellPaths = [
    '/',
    '/login',
    '/accept-invitation',
    '/forgot-password',
    '/reset-password',
    '/share',
    '/app',
    '/platform',
    `/display/${fixtures.clinicDisplay.slug}`,
  ];

  for (const path of shellPaths) {
    const response = await request.get(path);
    expect(response.status(), `${path} status`).toBeLessThan(400);
    const headers = await response.headersArray();

    const cspValues = headerValues(headers, 'content-security-policy');
    expect(cspValues, `${path} CSP count`).toHaveLength(1);
    const csp = cspValues[0];
    expect(csp, path).toContain("default-src 'self'");
    expect(csp, path).toContain("script-src 'self';");
    expect(csp, path).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(csp, path).toContain("style-src 'self' 'unsafe-inline'");
    expect(csp, path).toContain("font-src 'self'");
    expect(csp, path).toContain("img-src 'self' data: blob: https:");
    expect(csp, path).toContain("frame-src 'self' blob:");
    expect(csp, path).toContain('https://*.supabase.co');
    expect(csp, path).toContain('wss://*.supabase.co');
    expect(csp, path).toContain('https://*.r2.cloudflarestorage.com');
    expect(csp, path).toContain("worker-src 'none'");
    expect(csp, path).toContain("object-src 'none'");
    expect(csp, path).toContain("base-uri 'self'");
    expect(csp, path).toContain("form-action 'self'");
    expect(csp, path).toContain("frame-ancestors 'none'");
    expect(csp, path).not.toContain('default-src \'none\'');

    expect(response.headers()['x-content-type-options'], path).toBe('nosniff');
    expect(response.headers()['x-frame-options'], path).toBe('DENY');
    expect(response.headers()['referrer-policy'], path).toBe('no-referrer');
    expect(response.headers()['permissions-policy'], path).toBe('camera=(), microphone=(), geolocation=()');
    expect(response.headers()['cross-origin-opener-policy'], path).toBe('same-origin');
    expect(response.headers()['cross-origin-resource-policy'], path).toBe('same-origin');
    // Local preview runs over HTTP; HSTS is only injected by vercel.json.
    expect(response.headers()['strict-transport-security'], path).toBeUndefined();
  }

  const apiPaths = ['/api/health', `/api/public/display/${fixtures.clinicDisplay.slug}`];
  for (const path of apiPaths) {
    const response = await request.get(path);
    expect(response.ok(), `${path} ok`).toBe(true);
    const headers = await response.headersArray();
    const cspValues = headerValues(headers, 'content-security-policy');
    expect(cspValues, `${path} CSP count`).toHaveLength(1);
    expect(cspValues[0], path).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(response.headers()['cache-control'], path).toBe('no-store');
    expect(response.headers()['x-content-type-options'], path).toBe('nosniff');
    expect(response.headers()['x-frame-options'], path).toBe('DENY');
    expect(response.headers()['referrer-policy'], path).toBe('no-referrer');
    expect(response.headers()['strict-transport-security'], path).toBeUndefined();
  }
});

test('landing and clinic shell boot without CSP violations under the production bundle', async ({ page }) => {
  test.setTimeout(60_000);
  const violations = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && /content security policy|refused to/i.test(message.text())) {
      violations.push(message.text());
    }
  });
  page.on('pageerror', (error) => {
    if (/content security policy|refused to/i.test(error.message)) {
      violations.push(error.message);
    }
  });

  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'Run the outpatient day in order.' })).toBeVisible();
  await page.goto('/login');
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();

  await page.getByLabel(/^Email address \(required\)$/).fill(fixtures.admin.email);
  await page.getByLabel(/^Password \(required\)$/).fill(fixtures.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();

  expect(violations).toEqual([]);
});

test('clinic A staff cannot read clinic B patient through the UI or API', async ({ page, browser }) => {
  test.setTimeout(90_000);
  const { clinicBPatient, clinicB } = fixtures;
  const sensitiveValues = [clinicBPatient.fullName, clinicBPatient.patientCode, clinicBPatient.phone];

  await signIn(page, fixtures.admin.email, fixtures.password);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();

  const listResponse = await page.request.get(
    `/api/patients?query=${encodeURIComponent(clinicBPatient.patientCode)}`,
  );
  expect(listResponse.status()).toBe(200);
  const listBody = await listResponse.json();
  expect(listBody.patients).toEqual([]);
  for (const value of sensitiveValues) {
    expect(JSON.stringify(listBody)).not.toContain(value);
  }

  const detailResponse = await page.request.get(`/api/patients/${clinicBPatient.id}`);
  expect(detailResponse.status()).toBe(404);
  const detailBody = await detailResponse.json();
  expect(detailBody.error.code).toBe('NOT_FOUND');
  for (const value of sensitiveValues) {
    expect(JSON.stringify(detailBody)).not.toContain(value);
  }

  await page.goto(`/app/patients?query=${encodeURIComponent(clinicBPatient.patientCode)}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Patients' })).toBeVisible();
  await expect(page.getByText('No patients registered yet')).toBeVisible();
  await expect(page.locator('body')).not.toContainText(clinicBPatient.fullName);
  await expect(page.locator('body')).not.toContainText(clinicBPatient.phone);

  await page.goto(`/app/patients/${clinicBPatient.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Patient not found' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText('This patient record is not available in this clinic')).toBeVisible();
  const bodyText = await page.locator('body').innerText();
  for (const value of sensitiveValues) {
    expect(bodyText).not.toContain(value);
  }

  // Positive control: the same real record is readable inside its own clinic.
  const clinicBContext = await browser.newContext();
  try {
    const clinicBPage = await clinicBContext.newPage();
    await clinicBPage.goto('/login');
    await clinicBPage.getByLabel(/^Email address \(required\)$/).fill(fixtures.switcher.email);
    await clinicBPage.getByLabel(/^Password \(required\)$/).fill(fixtures.password);
    await clinicBPage.getByRole('button', { name: 'Sign in' }).click();
    await expect(clinicBPage).toHaveURL(/\/app$/);

    const origin = new URL(clinicBPage.url()).origin;
    const switchResponse = await clinicBPage.request.post('/api/me/active-clinic', {
      headers: { Origin: origin, Referer: clinicBPage.url() },
      data: { clinicId: clinicB.id },
    });
    expect(switchResponse.ok()).toBe(true);

    const ownListResponse = await clinicBPage.request.get(
      `/api/patients?query=${encodeURIComponent(clinicBPatient.patientCode)}`,
    );
    expect(ownListResponse.status()).toBe(200);
    const ownList = await ownListResponse.json();
    expect(ownList.patients.map((patient) => patient.id)).toContain(clinicBPatient.id);

    // Restore the fixture's default active clinic so later specs start in clinic A.
    const restoreResponse = await clinicBPage.request.post('/api/me/active-clinic', {
      headers: { Origin: origin, Referer: clinicBPage.url() },
      data: { clinicId: fixtures.clinicA.id },
    });
    expect(restoreResponse.ok()).toBe(true);
  } finally {
    await clinicBContext.close();
  }
});

test('suspended clinic blocks the shell with a clear notice and refuses clinic APIs without PHI', async ({ page }) => {
  test.setTimeout(60_000);
  const { clinicSuspended, suspendedClinicAdmin, suspendedClinicPatient } = fixtures;
  const sensitiveValues = [
    suspendedClinicPatient.fullName,
    suspendedClinicPatient.patientCode,
    suspendedClinicPatient.phone,
  ];

  await signIn(page, suspendedClinicAdmin.email, fixtures.password);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  const notice = page.getByRole('alert').filter({ hasText: 'Clinic access is limited' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('This clinic is suspended.');
  await expect(
    page.getByRole('navigation', { name: 'Breadcrumb' }).getByText(clinicSuspended.displayName),
  ).toBeVisible();

  for (const value of sensitiveValues) {
    expect(await page.locator('body').innerText()).not.toContain(value);
  }

  for (const path of ['/api/patients', `/api/patients/${suspendedClinicPatient.id}`, '/api/realtime/token']) {
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(403);
    const body = await response.json();
    expect(body.error.code, path).toBe('CLINIC_SUSPENDED');
    for (const value of sensitiveValues) {
      expect(JSON.stringify(body), path).not.toContain(value);
    }
  }

  await page.goto(`/app/patients/${suspendedClinicPatient.id}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Patient record' })).toBeVisible();
  await expect(page.getByText('Could not load this patient')).toBeVisible();
  for (const value of sensitiveValues) {
    expect(await page.locator('body').innerText()).not.toContain(value);
  }
});

test('display keeps last confirmed tokens during a polling failure and recovers to polling', async ({ page }) => {
  test.setTimeout(90_000);
  const { clinicDisplay, display } = fixtures;

  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`/display/${clinicDisplay.slug}`);
  const nowServing = page.locator('section[aria-labelledby="now-serving-heading"]');
  await expect(nowServing.getByText(String(display.currentToken), { exact: true })).toBeVisible({
    timeout: 30_000,
  });
  const footerStatus = page.locator('footer [role="status"]');
  await expect(footerStatus).toContainText('Polling');
  await expect(footerStatus).toContainText(/Polling every 5 seconds\./);

  const failDisplayFetch = (route) => route.abort('failed');
  await page.route(/\/api\/public\/display\//, failDisplayFetch);
  await expect(footerStatus).toContainText('Reconnecting', { timeout: 20_000 });
  await expect(footerStatus).toContainText('Showing the last confirmed tokens.');
  await expect(nowServing.getByText(String(display.currentToken), { exact: true })).toBeVisible();

  await page.unroute(/\/api\/public\/display\//, failDisplayFetch);
  await expect(footerStatus).toContainText('Polling', { timeout: 20_000 });
  await expect(footerStatus).toContainText(/Polling every 5 seconds\. Updated \d{1,2}:\d{2} [AP]M\./);
  await expect(footerStatus).not.toContainText('Showing the last confirmed tokens.');
});

test('clinic shell fits reviewed viewports and keyboard users can reach the skip link and clinic switcher', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await signIn(page, fixtures.admin.email, fixtures.password);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    for (const path of ['/app', '/app/patients', '/app/queue']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 30_000 });
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(overflow.scrollWidth, `${path} at ${viewport.width}x${viewport.height}`).toBeLessThanOrEqual(
        overflow.innerWidth,
      );
    }
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/app');
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();

  await page.keyboard.press('Tab');
  const skipLink = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skipLink).toBeFocused();
  await expect(skipLink).toBeVisible();

  // Admin has a single clinic, so the switcher is disabled. The switcher
  // account holds memberships in both clinics and exposes the menu trigger.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
  await signIn(page, fixtures.switcher.email, fixtures.password);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();

  const switcherTrigger = page.getByRole('button', {
    name: `Active clinic: ${fixtures.clinicA.displayName}. Change clinic`,
  });
  await expect(switcherTrigger).toBeVisible();
  await switcherTrigger.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: new RegExp(fixtures.clinicA.displayName) })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem', { name: new RegExp(fixtures.clinicA.displayName) })).toHaveCount(0);
  await expect(switcherTrigger).toBeFocused();
});
