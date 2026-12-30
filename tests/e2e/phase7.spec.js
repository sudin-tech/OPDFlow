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

async function openQueueFromOverview(page) {
  await page.getByRole('link', { name: 'Queue', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/queue$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Queue' })).toBeVisible();
}

async function readTokenFromResult(dialog) {
  const tokenLocator = dialog.locator('span.tabular.font-bold').first();
  await expect(tokenLocator).toBeVisible();
  const token = (await tokenLocator.innerText()).trim();
  expect(token).toMatch(/^\d+$/);
  return Number(token);
}

async function createWalkInForPanelDoctor(page, { fullName, phone, overrideReason }) {
  await page.getByRole('button', { name: 'Add walk-in' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Add walk-in' })).toBeVisible();
  await dialog.getByRole('button', { name: 'New patient', exact: true }).click();
  await dialog.getByLabel(/^Full name/).fill(fullName);
  await dialog.getByLabel(/^Phone number/).fill(phone);
  await selectOptionByText(dialog.getByLabel(/^Department/), 'General Medicine');
  await selectOptionByText(dialog.getByLabel(/^Service/), 'General consultation');
  await selectOptionByText(dialog.getByLabel(/^Doctor/), 'E2E Panel Doctor');
  await dialog.getByLabel(/^Override reason/).fill(overrideReason);
  await dialog.getByRole('button', { name: 'Add walk-in to queue' }).click();

  await expect(dialog.getByText('Walk-in added to the queue', { exact: true })).toBeVisible();
  await expect(dialog.getByText(fullName, { exact: false }).first()).toBeVisible();
  const token = await readTokenFromResult(dialog);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(queueRow(page, fullName)).toBeVisible();
  return token;
}

test('doctor starts a queue consultation, edits the workspace, prescribes, orders labs, completes it, and a nurse reads it back', async ({
  browser,
  page,
}) => {
  test.setTimeout(180_000);
  const patientName = 'E2E Consult Asha';
  const phone = '9847700017';

  // Admin creates the walk-in assigned to the panel doctor.
  await signIn(page, fixtures.admin.email, fixtures.password);
  await openQueueFromOverview(page);
  const token = await createWalkInForPanelDoctor(page, {
    fullName: patientName,
    phone,
    overrideReason: 'Follow-up with E2E Panel Doctor',
  });

  // Doctor calls and starts the queue visit; queue start now opens the
  // clinical workspace for the auto-created consultation.
  const doctorContext = await browser.newContext();
  const doctorPage = await doctorContext.newPage();
  let consultationUrl;
  try {
    await signIn(doctorPage, fixtures.panelDoctor.email, fixtures.password);
    await openQueueFromOverview(doctorPage);
    const row = queueRow(doctorPage, patientName);
    await expect(row).toBeVisible();
    await expect(row).toContainText('E2E Panel Doctor');

    await row.getByRole('button', { name: `Call for ${patientName}, token ${token}` }).click();
    await expect(doctorPage.getByText('Patient called', { exact: true }).last()).toBeVisible();

    await queueRow(doctorPage, patientName)
      .getByRole('button', { name: `Start consultation for ${patientName}, token ${token}` })
      .click();
    await expect(doctorPage).toHaveURL(/\/app\/consultations\/[0-9a-f-]+$/);
    consultationUrl = doctorPage.url();
    await expect(doctorPage.getByRole('heading', { level: 1, name: patientName })).toBeVisible();
    await expect(doctorPage.getByText('Patient context', { exact: true })).toBeVisible();
    await expect(doctorPage.getByText(new RegExp(`Queue token ${token}`))).toBeVisible();
    await expect(doctorPage.getByText('In progress', { exact: true }).first()).toBeVisible();

    const realtimeStrip = doctorPage
      .getByRole('status')
      .filter({ hasText: /Refreshes every 8 seconds/ })
      .first();
    await expect(realtimeStrip).toBeVisible();
    await expect(realtimeStrip).toContainText(/Reconnecting|Offline/);

    // Clinical draft: complaint, diagnosis, notes, preset vitals, and a custom vital.
    await doctorPage.getByLabel(/^Chief complaint/).fill('Fever and sore throat for two days');
    await doctorPage.getByLabel(/^Diagnosis/).fill('Acute viral pharyngitis');
    await doctorPage.getByLabel(/^Consultation notes/).fill(
      'No breathing difficulty. Throat congested without exudate. Advised fluids and follow-up if fever persists.',
    );
    await doctorPage.locator('#vital-bpSystolic').fill('118');
    await doctorPage.locator('#vital-bpDiastolic').fill('76');
    await doctorPage.locator('#vital-pulse').fill('84');
    await doctorPage.locator('#vital-temperatureC').fill('38.1');
    await doctorPage.locator('#vital-spo2').fill('98');
    await doctorPage.getByRole('button', { name: 'Add custom vital' }).click();
    await doctorPage.getByLabel(/^Custom vital 1 name/).fill('bloodGlucose');
    await doctorPage.getByLabel(/^Custom vital 1 value/).fill('96');

    await expect(doctorPage.getByText('Unsaved changes', { exact: true }).first()).toBeVisible();
    await doctorPage.getByRole('button', { name: 'Save draft' }).click();
    await expect(doctorPage.getByText('Consultation saved', { exact: true })).toBeVisible();
    await expect(doctorPage.getByText('Saved as version 2.').first()).toBeVisible();
    await expect(doctorPage.locator('#vital-bpSystolic')).toHaveValue('118');
    await expect(doctorPage.getByLabel(/^Custom vital 1 value/)).toHaveValue('96');

    // Prescription: one medication with all required fields.
    await doctorPage.getByLabel(/^Medication 1 name/).fill('Paracetamol');
    await doctorPage.getByLabel(/^Medication 1 dose/).fill('500 mg');
    await doctorPage.getByLabel(/^Medication 1 route/).fill('Oral');
    await doctorPage.getByLabel(/^Medication 1 frequency/).fill('Three times daily');
    await doctorPage.getByLabel(/^Medication 1 duration/).fill('3 days');
    await doctorPage.getByLabel(/^Medication 1 instructions/).fill('Take after food for fever');
    await doctorPage.getByRole('button', { name: 'Save prescription' }).click();
    await expect(doctorPage.getByText('Prescription saved', { exact: true })).toBeVisible();
    await expect(doctorPage.getByText(/Version 1 saved\./)).toBeVisible();

    // Lab order: create and confirm it appears on the consultation.
    await doctorPage.getByLabel(/^Lab test 1/).fill('Complete blood count');
    await doctorPage.getByLabel(/^Priority/).selectOption('HIGH');
    await doctorPage.getByLabel(/^Notes/).fill('Rule out bacterial infection');
    await doctorPage.getByRole('button', { name: 'Create lab order' }).click();
    await expect(doctorPage.getByText('Lab order created', { exact: true })).toBeVisible();
    await expect(doctorPage.getByText('Complete blood count', { exact: true })).toBeVisible();
    await expect(doctorPage.getByText('High priority', { exact: true })).toBeVisible();
    await expect(doctorPage.getByText('Ordered', { exact: true }).last()).toBeVisible();

    // Completion requires a diagnosis already present; confirm and lock.
    await doctorPage.getByRole('button', { name: 'Complete consultation' }).click();
    const completeDialog = doctorPage.getByRole('dialog');
    await expect(completeDialog.getByRole('heading', { name: 'Complete consultation' })).toBeVisible();
    await expect(completeDialog.getByText('Acute viral pharyngitis', { exact: true })).toBeVisible();
    await completeDialog.getByRole('button', { name: 'Complete consultation' }).click();
    await expect(doctorPage.getByText('Consultation completed', { exact: true })).toBeVisible();
    await expect(doctorPage.getByText('This consultation is completed', { exact: true })).toBeVisible();
    await expect(doctorPage.getByLabel(/^Diagnosis/)).toBeDisabled();
    await expect(doctorPage.getByRole('button', { name: 'Save draft' })).toHaveCount(0);
    await expect(doctorPage.getByRole('button', { name: 'Complete consultation' })).toHaveCount(0);
    await expect(doctorPage.getByLabel(/^Medication 1 name/)).toHaveValue('Paracetamol');
  } finally {
    await doctorContext.close();
  }

  // Nurse: list shows the completed consultation and workspace is read-only.
  const nurseContext = await browser.newContext();
  const nursePage = await nurseContext.newPage();
  try {
    await signIn(nursePage, fixtures.clinicalNurse.email, fixtures.password, '/app/consultations');
    await expect(nursePage.getByRole('heading', { level: 1, name: 'Consultations' })).toBeVisible();
    const listItem = nursePage.getByRole('listitem').filter({ hasText: patientName }).first();
    await expect(listItem).toBeVisible();
    await expect(listItem).toContainText('Completed');
    await listItem.getByRole('link', { name: `Open consultation for ${patientName}` }).click();
    await expect(nursePage).toHaveURL(new RegExp(consultationUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    await expect(nursePage.getByText('Read-only clinical view', { exact: true })).toBeVisible();
    await expect(nursePage.getByLabel(/^Diagnosis/)).toBeDisabled();
    await expect(nursePage.getByLabel(/^Diagnosis/)).toHaveValue('Acute viral pharyngitis');
    await expect(nursePage.getByText('Fever and sore throat for two days', { exact: true })).toBeVisible();
    await expect(nursePage.getByText('Complete blood count', { exact: true })).toBeVisible();
    await expect(nursePage.getByText('Paracetamol', { exact: true })).toHaveCount(0);
    await expect(nursePage.getByRole('button', { name: 'Create lab order' })).toHaveCount(0);
  } finally {
    await nurseContext.close();
  }

  // Linked queue entry is completed once the consultation is completed.
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'Queue' })).toBeVisible();
  await expect(queueRow(page, patientName)).toHaveCount(0);
});
