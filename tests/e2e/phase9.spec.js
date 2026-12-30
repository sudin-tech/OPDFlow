import fs from 'node:fs/promises';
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
  await expect(page).toHaveURL(new RegExp(`${nextPath}$`));
}

async function newSignedInContext(browser, email, password, nextPath = '/app') {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, email, password, nextPath);
  return { context, page };
}

async function selectOptionByText(select, text) {
  const value = await select.locator('option', { hasText: text }).first().getAttribute('value');
  expect(value, `option matching "${text}"`).toBeTruthy();
  await select.selectOption(value);
}

function queueTable(page) {
  return page.getByRole('table', { name: "Today's queue ordered by effective priority score" });
}

function queueRow(page, patientName) {
  return queueTable(page).getByRole('row').filter({ hasText: patientName });
}

async function readTokenFromResult(dialog) {
  const tokenLocator = dialog.locator('span.tabular.font-bold').first();
  await expect(tokenLocator).toBeVisible();
  const token = (await tokenLocator.innerText()).trim();
  expect(token).toMatch(/^\d+$/);
  return Number(token);
}

test('clinic admin sees empty analytics, records a walk-in, exports CSV, and reviews the audit log while doctor and receptionist stay restricted', async ({
  browser,
  page,
}) => {
  test.setTimeout(240_000);
  const patientName = 'E2E Analytics Maya';
  const phone = '9847700029';
  const overrideReason = 'Patient asked for E2E Analytics Doctor';

  // Clinic admin lands on the analytics workspace through the overview entry.
  await signIn(page, fixtures.analyticsAdmin.email, fixtures.password);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Reporting and history' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open audit log' })).toBeVisible();
  await page.getByRole('link', { name: 'Open analytics' }).click();
  await expect(page).toHaveURL(/\/app\/analytics$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Analytics' })).toBeVisible();

  // Default range is the last seven clinic-local days, inclusive.
  const fromDate = await page.locator('#analytics-from').inputValue();
  const toDate = await page.locator('#analytics-to').inputValue();
  expect(fromDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(toDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  const rangeDays =
    (new Date(`${toDate}T00:00:00.000Z`).getTime() - new Date(`${fromDate}T00:00:00.000Z`).getTime()) /
    86_400_000;
  expect(rangeDays).toBe(6);

  // Empty clinic: honest empty states, zero sample size, no chart or forecast.
  await expect(page.getByText('No activity recorded in this range', { exact: true })).toBeVisible();
  await expect(
    page.getByText('Sample size: 0 records (appointments, queue entries, and consultations)'),
  ).toBeVisible();
  await expect(page.getByText('No daily activity to chart', { exact: true })).toBeVisible();
  await expect(page.getByText('No queue activity in this range', { exact: true })).toBeVisible();
  await expect(page.getByText('Not enough observation days for a projection', { exact: true })).toBeVisible();
  await expect(page.getByText(/0 of 14 observation days/)).toBeVisible();
  await expect(page.getByRole('img', { name: /Daily activity from/ })).toHaveCount(0);
  await expect(page.getByRole('img', { name: /Queue entries by clinic-local hour/ })).toHaveCount(0);

  // Create one real queue entry in the analytics clinic through the queue UI.
  await page.getByRole('link', { name: 'Queue', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/queue$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Queue' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add walk-in' }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Add walk-in' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Add walk-in' })).toBeVisible();
  await dialog.getByRole('button', { name: 'New patient', exact: true }).click();
  await dialog.getByLabel(/^Full name/).fill(patientName);
  await dialog.getByLabel(/^Phone number/).fill(phone);
  await selectOptionByText(dialog.getByLabel(/^Department/), 'General Medicine');
  await selectOptionByText(dialog.getByLabel(/^Service/), 'General consultation');
  await selectOptionByText(dialog.getByLabel(/^Doctor/), 'E2E Analytics Doctor');
  await dialog.getByLabel(/^Override reason/).fill(overrideReason);
  await dialog.getByRole('button', { name: 'Add walk-in to queue' }).click();

  await expect(dialog.getByText('Walk-in added to the queue', { exact: true })).toBeVisible();
  await expect(dialog.getByText(patientName, { exact: false }).first()).toBeVisible();
  await expect(dialog.getByText('Manual override', { exact: false })).toBeVisible();
  const token = await readTokenFromResult(dialog);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(queueRow(page, patientName)).toBeVisible();
  await expect(queueRow(page, patientName)).toContainText(`Token${token}`);

  // Reload analytics so the queries read the newly committed queue activity.
  await page.getByRole('link', { name: 'Analytics', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/analytics$/);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Analytics' })).toBeVisible();

  await expect(
    page.getByText('Sample size: 1 records (appointments, queue entries, and consultations)'),
  ).toBeVisible();
  await expect(page.getByText('Sample size: 1 entries', { exact: false })).toBeVisible();
  await expect(page.getByText('Sample size: 1 appointments and queue entries')).toBeVisible();
  await expect(page.getByText('No activity recorded in this range', { exact: true })).toHaveCount(0);
  await expect(page.getByText('No queue activity in this range', { exact: true })).toHaveCount(0);

  const dailyChart = page.getByRole('img', { name: /Daily activity from/ });
  await expect(dailyChart).toBeVisible();
  const hourlyChart = page.getByRole('img', { name: /Queue entries by clinic-local hour/ });
  await expect(hourlyChart).toBeVisible();

  const dailyFigure = page.locator('figure').filter({ has: dailyChart });
  await dailyFigure.getByText('View data table', { exact: true }).click();
  const dailyTable = dailyFigure.getByRole('table', { name: 'Daily activity totals' });
  await expect(dailyTable).toBeVisible();
  await expect(dailyTable.getByRole('row').filter({ hasText: toDate })).toContainText('1');

  // CA-only CSV export downloads the aggregate rows for the applied range.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(`opdflow-analytics-${fromDate}-to-${toDate}.csv`);
  const csvPath = await download.path();
  const csv = await fs.readFile(csvPath, 'utf8');
  expect(csv).toContain('section,key,value');
  expect(csv).toContain(`range,from,${fromDate}`);
  expect(csv).toContain(`range,to,${toDate}`);
  expect(csv).toContain('totals,sample_size,1');
  expect(csv).toContain('queue,total,1');
  expect(csv).toContain(`daily,${toDate}:queue_entries,1`);
  await expect(page.getByText('Analytics CSV downloaded', { exact: true })).toBeVisible();

  // Clinic admin opens the audit log from the nav and sees the seeded entry.
  await page.getByRole('link', { name: 'Audit log', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/audit$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Clinic audit log' })).toBeVisible();
  const auditRow = page.getByRole('row').filter({ hasText: 'clinic.created' }).first();
  await expect(auditRow).toBeVisible();
  await expect(auditRow).toContainText('E2E Analytics Admin');

  // Doctor sees analytics read-only and has no audit access.
  const doctor = await newSignedInContext(browser, fixtures.analyticsDoctor.email, fixtures.password);
  try {
    const drPage = doctor.page;
    await expect(drPage.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    await expect(drPage.getByRole('link', { name: 'Open analytics' })).toBeVisible();
    await expect(drPage.getByRole('link', { name: 'Open audit log' })).toHaveCount(0);
    await expect(drPage.getByRole('link', { name: 'Audit log', exact: true })).toHaveCount(0);

    await drPage.getByRole('link', { name: 'Open analytics' }).click();
    await expect(drPage).toHaveURL(/\/app\/analytics$/);
    await expect(drPage.getByRole('heading', { level: 1, name: 'Analytics' })).toBeVisible();
    await expect(
      drPage.getByText('Sample size: 1 records (appointments, queue entries, and consultations)'),
    ).toBeVisible();
    await expect(drPage.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);
    await expect(
      drPage.getByText('Read-only role: CSV export is limited to clinic admins.', { exact: true }),
    ).toBeVisible();
    await expect(drPage.getByRole('img', { name: /Daily activity from/ })).toBeVisible();

    await drPage.goto('/app/audit');
    await expect(drPage.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
    await expect(drPage.getByText('The audit log is not available for this role', { exact: true })).toBeVisible();
  } finally {
    await doctor.context.close();
  }

  // Receptionist cannot open analytics or the audit log and sees no entry points.
  const reception = await newSignedInContext(browser, fixtures.labReception.email, fixtures.password);
  try {
    const receptionPage = reception.page;
    await expect(receptionPage.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
    await expect(receptionPage.getByRole('heading', { name: 'Reporting and history' })).toHaveCount(0);
    await expect(receptionPage.getByRole('link', { name: 'Analytics', exact: true })).toHaveCount(0);
    await expect(receptionPage.getByRole('link', { name: 'Audit log', exact: true })).toHaveCount(0);

    await receptionPage.goto('/app/analytics');
    await expect(receptionPage.getByRole('heading', { level: 1, name: 'Analytics' })).toBeVisible();
    await expect(receptionPage.getByText('Analytics are not available for this role', { exact: true })).toBeVisible();
    await expect(receptionPage.getByRole('button', { name: 'Export CSV' })).toHaveCount(0);

    await receptionPage.goto('/app/audit');
    await expect(receptionPage.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
    await expect(receptionPage.getByText('The audit log is not available for this role', { exact: true })).toBeVisible();
  } finally {
    await reception.context.close();
  }
});
