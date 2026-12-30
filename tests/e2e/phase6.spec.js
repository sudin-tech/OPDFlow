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

async function createWalkInWithNewPatient(page, { fullName, phone, priority = 'NORMAL', overrideReason }) {
  await page.getByRole('button', { name: 'Add walk-in' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Add walk-in' })).toBeVisible();
  await dialog.getByRole('button', { name: 'New patient', exact: true }).click();
  await dialog.getByLabel(/^Full name/).fill(fullName);
  await dialog.getByLabel(/^Phone number/).fill(phone);
  await dialog.getByLabel(/^Priority/).selectOption(priority);
  await selectOptionByText(dialog.getByLabel(/^Department/), 'General Medicine');
  await selectOptionByText(dialog.getByLabel(/^Service/), 'General consultation');
  await selectOptionByText(dialog.getByLabel(/^Doctor/), 'E2E Panel Doctor');
  await dialog.getByLabel(/^Override reason/).fill(overrideReason);
  await dialog.getByRole('button', { name: 'Add walk-in to queue' }).click();

  await expect(dialog.getByText('Walk-in added to the queue', { exact: true })).toBeVisible();
  await expect(dialog.getByText(fullName, { exact: false }).first()).toBeVisible();
  await expect(dialog.getByText('Manual override', { exact: false })).toBeVisible();
  const token = await readTokenFromResult(dialog);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(queueRow(page, fullName)).toBeVisible();
  return token;
}

async function createWalkInWithExistingPatient(page, { fullName, phone, overrideReason }) {
  await page.getByRole('link', { name: 'Patients', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/patients$/);
  await page.getByRole('button', { name: 'Register patient' }).first().click();
  const registerDialog = page.getByRole('dialog');
  await expect(registerDialog.getByRole('heading', { name: 'Register patient' })).toBeVisible();
  await registerDialog.getByLabel(/^Full name/).fill(fullName);
  await registerDialog.getByLabel(/^Phone number/).fill(phone);
  await registerDialog.getByRole('button', { name: 'Register patient' }).click();
  await expect(page.getByText('Patient registered', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await openQueueFromOverview(page);
  await page.getByRole('button', { name: 'Add walk-in' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Add walk-in' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'New patient', exact: true })).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  await dialog.getByLabel(/^Find patient/).fill(fullName);
  await dialog.getByRole('button', { name: new RegExp(fullName) }).click();
  await expect(dialog.getByText(fullName, { exact: true })).toBeVisible();
  await selectOptionByText(dialog.getByLabel(/^Doctor/), 'E2E Panel Doctor');
  await dialog.getByLabel(/^Override reason/).fill(overrideReason);
  await dialog.getByRole('button', { name: 'Add walk-in to queue' }).click();

  await expect(dialog.getByText('Walk-in added to the queue', { exact: true })).toBeVisible();
  const token = await readTokenFromResult(dialog);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(queueRow(page, fullName)).toBeVisible();
  return token;
}

async function openRowMenuAction(page, patientName, token, label) {
  const row = queueRow(page, patientName);
  await row.getByRole('button', { name: `More actions for ${patientName}, token ${token}` }).click();
  await page.getByRole('menuitem', { name: label, exact: true }).click();
}

async function tokenForRow(page, patientName) {
  const button = queueRow(page, patientName).getByRole('button', {
    name: new RegExp(`^Open details for token \\d+, ${patientName}$`),
  });
  const label = await button.getAttribute('aria-label');
  const match = /token (\d+)/.exec(label || '');
  expect(match, `token label for ${patientName}`).toBeTruthy();
  return Number(match[1]);
}

test('clinic admin runs a walk-in through the queue: manual allocation, detail flow rail, call, start, and complete', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const patientName = 'E2E Queue Maya';
  const overrideReason = 'Patient is a follow-up of E2E Panel Doctor';

  await signIn(page, fixtures.admin.email, fixtures.password);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open queue board' })).toBeVisible();
  await openQueueFromOverview(page);

  // The local E2E environment has no hosted Realtime server, so the board must
  // show the polling fallback instead of claiming a live connection.
  const statusStrip = page.getByRole('status').filter({ hasText: /Refreshes every 8 seconds/ });
  await expect(statusStrip).toBeVisible();
  await expect(statusStrip).toContainText(/Reconnecting|Offline/);

  const token = await createWalkInWithNewPatient(page, {
    fullName: patientName,
    phone: '9847700001',
    overrideReason,
  });

  await expect(page.getByText(`Last token issued ${token}`)).toBeVisible();

  let row = queueRow(page, patientName);
  await expect(row).toContainText(`Token${token}`);
  await expect(row).toContainText('Normal');
  await expect(row).toContainText('Waiting');
  await expect(row).toContainText('E2E Panel Doctor');
  await expect(row).toContainText('General Medicine | General consultation');

  // Detail dialog: real Flow Rail stages, honest insufficient-history estimate,
  // stored allocation explanation, and queue history.
  await row.getByRole('button', { name: `Details for token ${token}`, exact: true }).click();
  const detailDialog = page.getByRole('dialog');
  await expect(
    detailDialog.getByRole('heading', { name: `Token ${token} | ${patientName}` }),
  ).toBeVisible();
  const journey = detailDialog.getByRole('list', {
    name: `Queue journey for token ${token}, ${patientName}`,
  });
  await expect(journey).toBeVisible();
  await expect(journey).toContainText('Registered');
  await expect(journey).toContainText('Waiting');
  await expect(journey).toContainText('Called');
  await expect(journey).toContainText('Consult');
  await expect(journey).toContainText('Done');

  await expect(detailDialog.getByRole('heading', { name: 'Waiting-time estimate' })).toBeVisible();
  await expect(detailDialog.getByText('Not enough consultation history to estimate')).toBeVisible();

  await expect(detailDialog.getByRole('heading', { name: 'Doctor allocation' })).toBeVisible();
  await expect(detailDialog.getByText('Manual override').first()).toBeVisible();
  await expect(detailDialog.getByText(overrideReason)).toBeVisible();
  await expect(detailDialog.getByText(/Load formula: waiting/)).toBeVisible();
  await expect(detailDialog.getByText(/E2E Panel Doctor/).first()).toBeVisible();

  await expect(detailDialog.getByRole('heading', { name: 'Queue history' })).toBeVisible();
  await expect(detailDialog.getByText('Added to queue')).toBeVisible();
  await expect(detailDialog.getByText('Doctor allocated')).toBeVisible();
  await detailDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Manual reassignment from the queue board requires a recorded override reason.
  await openRowMenuAction(page, patientName, token, 'Assign doctor');
  const allocateDialog = page.getByRole('dialog');
  await expect(allocateDialog.getByRole('heading', { name: 'Assign doctor manually' })).toBeVisible();
  await allocateDialog.getByRole('button', { name: 'Assign doctor manually' }).click();
  await expect(allocateDialog.getByText('Choose a doctor.')).toBeVisible();
  await expect(allocateDialog.getByText('Add a reason for the manual allocation.')).toBeVisible();
  await selectOptionByText(allocateDialog.getByLabel(/^Doctor/), 'E2E Panel Doctor');
  await allocateDialog
    .getByLabel(/^Override reason/)
    .fill('Reassigned after triage review by the clinic admin');
  await allocateDialog.getByRole('button', { name: 'Assign doctor manually' }).click();
  await expect(page.getByText('Doctor assigned', { exact: true }).last()).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(queueRow(page, patientName)).toContainText('E2E Panel Doctor');

  // Call -> Start -> Complete.
  row = queueRow(page, patientName);
  await row.getByRole('button', { name: `Call for ${patientName}, token ${token}` }).click();
  await expect(page.getByText('Patient called', { exact: true }).last()).toBeVisible();
  await expect(queueRow(page, patientName)).toContainText('Called');

  await queueRow(page, patientName)
    .getByRole('button', { name: `Start consultation for ${patientName}, token ${token}` })
    .click();
  await expect(page.getByText('Consultation started', { exact: true }).last()).toBeVisible();
  await expect(queueRow(page, patientName)).toContainText('In consultation');

  await queueRow(page, patientName)
    .getByRole('button', { name: `Complete for ${patientName}, token ${token}` })
    .click();
  await expect(page.getByText('Consultation completed', { exact: true }).last()).toBeVisible();
  await expect(queueRow(page, patientName)).toHaveCount(0);

  // The completed entry is reachable through the status filter and retains a
  // working detail view.
  await page.locator('#queue-status-filter').selectOption('COMPLETED');
  await expect(queueRow(page, patientName)).toBeVisible();
  await expect(queueRow(page, patientName)).toContainText('Completed');
  await queueRow(page, patientName)
    .getByRole('button', { name: `Details for token ${token}`, exact: true })
    .click();
  const completedDialog = page.getByRole('dialog');
  await expect(completedDialog.getByRole('heading', { name: `Token ${token} | ${patientName}` })).toBeVisible();
  await expect(completedDialog.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
  await completedDialog.getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('#queue-status-filter').selectOption('');
});

test('reception adds an existing patient, changes priority, skips, re-enters, and cancels with recorded reasons', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const patientName = 'E2E Queue Ramesh';

  await signIn(page, fixtures.reception.email, fixtures.password);
  const token = await createWalkInWithExistingPatient(page, {
    fullName: patientName,
    phone: '9847700002',
    overrideReason: 'Patient asked for E2E Panel Doctor',
  });
  await expect(queueRow(page, patientName)).toContainText('Waiting');

  // Priority change requires a reason.
  await openRowMenuAction(page, patientName, token, 'Change priority');
  const priorityDialog = page.getByRole('dialog');
  await expect(priorityDialog.getByRole('heading', { name: 'Change priority' })).toBeVisible();
  await priorityDialog.getByLabel(/^New priority/).selectOption('HIGH');
  await priorityDialog.getByLabel(/^Reason/).fill('Patient reports worsening pain');
  await priorityDialog.getByRole('button', { name: 'Change priority' }).click();
  await expect(page.getByText('Priority changed', { exact: true }).last()).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(queueRow(page, patientName)).toContainText('High');

  // Skip, filter to skipped, then re-enter with carried wait credit.
  await openRowMenuAction(page, patientName, token, 'Skip patient');
  const skipDialog = page.getByRole('dialog');
  await expect(skipDialog.getByRole('heading', { name: 'Skip patient' })).toBeVisible();
  await skipDialog.locator('#queue-skip-reason').selectOption('PATIENT_REQUESTED');
  await skipDialog.getByRole('button', { name: 'Skip patient' }).click();
  await expect(page.getByText('Patient skipped', { exact: true }).last()).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(queueRow(page, patientName)).toHaveCount(0);

  await page.locator('#queue-status-filter').selectOption('SKIPPED');
  await expect(queueRow(page, patientName)).toBeVisible();
  await expect(queueRow(page, patientName)).toContainText('Skipped');
  await openRowMenuAction(page, patientName, token, 'Re-enter queue');
  const reenterDialog = page.getByRole('dialog');
  await expect(reenterDialog.getByRole('heading', { name: 'Re-enter skipped patient' })).toBeVisible();
  await expect(reenterDialog.getByText('Waiting credit carried forward')).toBeVisible();
  await reenterDialog.getByRole('button', { name: 'Re-enter patient' }).click();
  await expect(page.getByText('Patient re-entered queue', { exact: true }).last()).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.locator('#queue-status-filter').selectOption('');
  await expect(queueRow(page, patientName)).toBeVisible();
  const reenteredRow = queueRow(page, patientName);
  await expect(reenteredRow).toContainText('Re-entered today');
  await expect(reenteredRow).toContainText('High');
  const reenteredToken = await tokenForRow(page, patientName);
  expect(reenteredToken).not.toBe(token);

  // Cancel requires a reason and keeps the entry visible under Cancelled.
  await openRowMenuAction(page, patientName, reenteredToken, 'Cancel entry');
  const cancelDialog = page.getByRole('dialog');
  await expect(cancelDialog.getByRole('heading', { name: 'Cancel queue entry' })).toBeVisible();
  await cancelDialog.getByRole('button', { name: 'Cancel queue entry' }).click();
  await expect(cancelDialog.getByText('Add a reason for cancelling this queue entry.')).toBeVisible();
  await cancelDialog.getByLabel(/^Cancellation reason/).fill('Patient left before consultation');
  await cancelDialog.getByRole('button', { name: 'Cancel queue entry' }).click();
  await expect(page.getByText('Queue entry cancelled', { exact: true }).last()).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.locator('#queue-status-filter').selectOption('CANCELLED');
  await expect(queueRow(page, patientName)).toBeVisible();
  await expect(queueRow(page, patientName)).toContainText('Cancelled');
  await page.locator('#queue-status-filter').selectOption('');
});

test('polling fallback updates a second context and a stale action explains the conflict before refreshing', async ({
  browser,
  page,
}) => {
  test.setTimeout(120_000);
  const patientName = 'E2E Queue Sunita';

  await signIn(page, fixtures.admin.email, fixtures.password);
  await openQueueFromOverview(page);
  const token = await createWalkInWithNewPatient(page, {
    fullName: patientName,
    phone: '9847700003',
    overrideReason: 'Patient requested E2E Panel Doctor',
  });

  const secondContext = await browser.newContext();
  const secondPage = await secondContext.newPage();
  try {
    await signIn(secondPage, fixtures.reception.email, fixtures.password);
    await openQueueFromOverview(secondPage);
    await expect(queueRow(secondPage, patientName)).toBeVisible();
    await expect(queueRow(secondPage, patientName)).toContainText('Waiting');

    const pollingStatus = secondPage.getByRole('status').filter({
      hasText: /Refreshes every 8 seconds/,
    });
    await expect(pollingStatus).toBeVisible();
    await expect(pollingStatus).toContainText(/Reconnecting|Offline/);

    // Freeze the second context's queue polling so its action is deterministic
    // for a version conflict.
    const blockQueueFetch = (route) => route.abort();
    await secondPage.route(/\/api\/queue\?/, blockQueueFetch);

    // First context calls the patient.
    await queueRow(page, patientName)
      .getByRole('button', { name: `Call for ${patientName}, token ${token}` })
      .click();
    await expect(page.getByText('Patient called', { exact: true }).last()).toBeVisible();
    await expect(queueRow(page, patientName)).toContainText('Called');

    // Second context still shows the stale Waiting row and now conflicts.
    await expect(queueRow(secondPage, patientName)).toContainText('Waiting');
    await queueRow(secondPage, patientName)
      .getByRole('button', { name: `Call for ${patientName}, token ${token}` })
      .click();
    await expect(secondPage.getByText('Patient could not be called', { exact: true }).last()).toBeVisible();
    await expect(
      secondPage.getByText(/updated by someone else.*refreshed with the latest state/).last(),
    ).toBeVisible();

    // Restoring the network and refreshing shows the latest state.
    await secondPage.unroute(/\/api\/queue\?/, blockQueueFetch);
    await secondPage.getByRole('button', { name: 'Refresh queue now' }).click();
    await expect(queueRow(secondPage, patientName)).toContainText('Called');

    // Without any manual refresh in the second context, polling picks up the
    // next change within one fallback interval.
    await queueRow(page, patientName)
      .getByRole('button', { name: `Start consultation for ${patientName}, token ${token}` })
      .click();
    await expect(page.getByText('Consultation started', { exact: true }).last()).toBeVisible();
    await expect(queueRow(secondPage, patientName)).toContainText('In consultation', {
      timeout: 15_000,
    });

    await queueRow(page, patientName)
      .getByRole('button', { name: `Complete for ${patientName}, token ${token}` })
      .click();
    await expect(page.getByText('Consultation completed', { exact: true }).last()).toBeVisible();
  } finally {
    await secondContext.close();
  }
});

test('doctor sees the limited doctor view and can call, start, and complete their own assigned patient', async ({
  browser,
  page,
}) => {
  test.setTimeout(120_000);
  const patientName = 'E2E Queue Kiran';

  await signIn(page, fixtures.admin.email, fixtures.password);
  await openQueueFromOverview(page);
  const token = await createWalkInWithNewPatient(page, {
    fullName: patientName,
    phone: '9847700004',
    overrideReason: 'Booked follow-up with E2E Panel Doctor',
  });

  const doctorContext = await browser.newContext();
  const doctorPage = await doctorContext.newPage();
  try {
    await signIn(doctorPage, fixtures.panelDoctor.email, fixtures.password);
    await openQueueFromOverview(doctorPage);
    await expect(doctorPage.getByText(/Doctor view:/)).toBeVisible();
    await expect(doctorPage.getByRole('button', { name: 'Add walk-in' })).toHaveCount(0);
    await expect(doctorPage.getByRole('link', { name: 'Check in appointment' })).toHaveCount(0);

    const row = queueRow(doctorPage, patientName);
    await expect(row).toBeVisible();
    await expect(row).toContainText('E2E Panel Doctor');
    await expect(row).toContainText('Waiting');

    await row.getByRole('button', { name: `Call for ${patientName}, token ${token}` }).click();
    await expect(doctorPage.getByText('Patient called', { exact: true }).last()).toBeVisible();
    await expect(queueRow(doctorPage, patientName)).toContainText('Called');

    await queueRow(doctorPage, patientName)
      .getByRole('button', { name: `Start consultation for ${patientName}, token ${token}` })
      .click();
    await expect(doctorPage).toHaveURL(/\/app\/consultations\/[0-9a-f-]+$/);
    await expect(doctorPage.getByRole('heading', { level: 1, name: patientName })).toBeVisible();

    await openQueueFromOverview(doctorPage);
    await expect(queueRow(doctorPage, patientName)).toContainText('In consultation');
    await queueRow(doctorPage, patientName)
      .getByRole('button', { name: `Complete for ${patientName}, token ${token}` })
      .click();
    await expect(doctorPage.getByText('Consultation completed', { exact: true }).last()).toBeVisible();
    await expect(queueRow(doctorPage, patientName)).toHaveCount(0);
  } finally {
    await doctorContext.close();
  }
});
