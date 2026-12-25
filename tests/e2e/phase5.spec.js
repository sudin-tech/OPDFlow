import { expect, test } from '@playwright/test';
import { loadE2eFixtures } from './helpers.js';

let fixtures;

test.beforeAll(async () => {
  fixtures = await loadE2eFixtures();
});

const CLINIC_TIME_ZONE = 'Asia/Kathmandu';
const PANEL_DOCTOR = 'E2E Panel Doctor';

function clinicDateKey(daysAhead = 0) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000));
  const value = (type) => parts.find((part) => part.type === type)?.value || '';
  return `${value('year')}-${value('month')}-${value('day')}`;
}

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

async function registerPatient(page, { fullName, phone, allergies }) {
  await page.getByRole('button', { name: 'Register patient' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Register patient' })).toBeVisible();
  await dialog.getByLabel(/^Full name/).fill(fullName);
  await dialog.getByLabel(/^Phone number/).fill(phone);
  if (allergies !== undefined) {
    await dialog.getByLabel(/^Allergy summary/).fill(allergies);
  }
  await dialog.getByRole('button', { name: 'Register patient' }).click();
  await expect(page.getByText('Patient registered', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

async function bookAppointment(page, { patientName, dateKey, slotName, serviceText, reason }) {
  await page.getByRole('button', { name: 'Book appointment' }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Book appointment' })).toBeVisible();

  await dialog.getByLabel('Search registered patients').fill(patientName);
  const result = dialog.getByRole('button', { name: new RegExp(patientName) });
  await result.waitFor();
  await result.click();

  await selectOptionByText(dialog.getByLabel(/^Doctor \(required\)$/), PANEL_DOCTOR);
  if (serviceText) {
    await selectOptionByText(dialog.getByLabel(/^Service/), serviceText);
  }
  await dialog.getByLabel(/^Date \(required\)$/).fill(dateKey);
  await dialog.getByRole('button', { name: new RegExp(`^${slotName}`) }).click();
  if (reason) {
    await dialog.getByLabel(/^Reason for visit/).fill(reason);
  }
  await dialog.getByRole('button', { name: 'Book appointment' }).click();
  await expect(page.getByText('Appointment booked', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
}

function dayAgendaRow(page, patientName) {
  return page
    .getByRole('table', { name: 'Appointments for the selected day' })
    .getByRole('row')
    .filter({ hasText: patientName });
}

test('clinic admin registers, searches, edits, and opens a role-shaped patient record', async ({ page }) => {
  test.setTimeout(60_000);
  await signIn(page, fixtures.admin.email, fixtures.password);
  await page.getByRole('link', { name: 'Patients', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/patients$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Patients' })).toBeVisible();
  await expect(page.getByText('No patients registered yet')).toBeVisible();

  await registerPatient(page, {
    fullName: 'E2E Sita Sharma',
    phone: '9800011111',
    allergies: 'Penicillin',
  });

  const table = page.getByRole('table', { name: 'Registered patients' });
  await expect(table.getByText('E2E Sita Sharma')).toBeVisible();
  await expect(table.getByText('CLN-000001')).toBeVisible();
  await expect(table.getByText('9800011111')).toBeVisible();

  const search = page.locator('#patient-directory-search');
  await search.fill('Sita');
  await expect(table.getByText('E2E Sita Sharma')).toBeVisible();
  await expect(table.getByText('CLN-000001')).toBeVisible();

  await search.fill('no-such-patient-xyz');
  await expect(page.getByText('No patients match "no-such-patient-xyz"')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).first().click();
  await expect(table.getByText('E2E Sita Sharma')).toBeVisible();

  await table.getByRole('link', { name: 'E2E Sita Sharma', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/patients\/[0-9a-f-]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'E2E Sita Sharma' })).toBeVisible();
  await expect(page.getByText('CLN-000001').first()).toBeVisible();
  await expect(page.getByText('Penicillin', { exact: true })).toBeVisible();
  await expect(page.getByText('Recorded', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Activity timeline' })).toBeVisible();
  await expect(page.getByText('No patient activity yet')).toBeVisible();

  await page.getByRole('button', { name: 'Edit details' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Edit patient' })).toBeVisible();
  await expect(dialog.getByLabel(/^Full name/)).toHaveValue('E2E Sita Sharma');
  await dialog.getByLabel(/^Phone number/).fill('9800022222');
  await dialog.getByLabel(/^Address/).fill('Lakeside, Pokhara');
  await dialog.getByLabel(/^Allergy summary/).fill('Penicillin, dust');
  await dialog.getByRole('button', { name: 'Save changes' }).click();

  await expect(page.getByText('Patient record updated', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('9800022222', { exact: true })).toBeVisible();
  await expect(page.getByText('Lakeside, Pokhara', { exact: true })).toBeVisible();
  await expect(page.getByText('Penicillin, dust', { exact: true })).toBeVisible();
});

test('receptionist registers a patient without allergy fields and manages booking, reschedule, and cancellation', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await signIn(page, fixtures.reception.email, fixtures.password);
  await page.getByRole('link', { name: 'Patients', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/patients$/);

  await page.getByRole('button', { name: 'Register patient' }).first().click();
  const registerDialog = page.getByRole('dialog');
  await expect(registerDialog.getByRole('heading', { name: 'Register patient' })).toBeVisible();
  await expect(registerDialog.getByLabel(/^Allergy summary/)).toHaveCount(0);
  await expect(
    registerDialog.getByText(
      'Allergy notes are recorded by a doctor, nurse, or clinic admin. You can register the patient without them.',
    ),
  ).toBeVisible();
  await registerDialog.getByLabel(/^Full name/).fill('E2E Hari Thapa');
  await registerDialog.getByLabel(/^Phone number/).fill('9811100000');
  await registerDialog.getByRole('button', { name: 'Register patient' }).click();
  await expect(page.getByText('Patient registered', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  const table = page.getByRole('table', { name: 'Registered patients' });
  await table.getByRole('link', { name: 'E2E Hari Thapa', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'E2E Hari Thapa' })).toBeVisible();
  await expect(
    page.getByText(
      'Allergy information is visible to doctors, nurses, and clinic admins. Reception accounts do not receive allergy details.',
    ),
  ).toBeVisible();

  await page.getByRole('link', { name: 'Appointments', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/appointments$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Appointments' })).toBeVisible();

  const bookedDate = clinicDateKey(2);
  await bookAppointment(page, {
    patientName: 'E2E Hari Thapa',
    dateKey: bookedDate,
    slotName: '09:00 to 09:30',
    serviceText: 'General consultation',
    reason: 'Blood pressure review',
  });

  let row = dayAgendaRow(page, 'E2E Hari Thapa');
  await expect(row).toBeVisible();
  await expect(row.getByText('General consultation')).toBeVisible();
  await expect(row.getByText('Scheduled', { exact: true })).toBeVisible();
  await expect(row.getByText('Blood pressure review')).toBeVisible();

  await row.getByRole('button', { name: 'Reschedule appointment for E2E Hari Thapa' }).click();
  const rescheduleDialog = page.getByRole('dialog');
  await expect(rescheduleDialog.getByRole('heading', { name: 'Reschedule appointment' })).toBeVisible();
  await rescheduleDialog.getByRole('button', { name: /^10:00 to 10:30/ }).click();
  await rescheduleDialog.getByRole('button', { name: 'Save new slot' }).click();
  await expect(page.getByText('Appointment rescheduled', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  row = dayAgendaRow(page, 'E2E Hari Thapa');
  await expect(row).toBeVisible();
  await expect(row.getByText('10:00 AM')).toBeVisible();

  await row.getByRole('button', { name: 'Cancel appointment for E2E Hari Thapa' }).click();
  const cancelDialog = page.getByRole('dialog');
  await expect(cancelDialog.getByRole('heading', { name: 'Cancel appointment' })).toBeVisible();
  await cancelDialog.getByRole('button', { name: 'Cancel appointment' }).click();
  await expect(cancelDialog.getByText('Add a reason for cancelling this appointment.')).toBeVisible();

  await cancelDialog.getByLabel(/^Reason for cancellation/).fill('Patient asked to move to next week');
  await cancelDialog.getByRole('button', { name: 'Cancel appointment' }).click();
  await expect(page.getByText('Appointment cancelled', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  row = dayAgendaRow(page, 'E2E Hari Thapa');
  await expect(row).toBeVisible();
  await expect(row.getByText('Cancelled', { exact: true })).toBeVisible();
});

test('staff book an appointment, check the patient in once, and see the token in the calendar and timeline', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await signIn(page, fixtures.admin.email, fixtures.password);
  await page.getByRole('link', { name: 'Patients', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/patients$/);

  await registerPatient(page, {
    fullName: 'E2E Bimala Rai',
    phone: '9822200000',
    allergies: 'Dust allergy',
  });

  await page.getByRole('link', { name: 'Appointments', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/appointments$/);

  const bookedDate = clinicDateKey(2);
  await bookAppointment(page, {
    patientName: 'E2E Bimala Rai',
    dateKey: bookedDate,
    slotName: '11:00 to 11:15',
    reason: 'New cough',
  });

  let row = dayAgendaRow(page, 'E2E Bimala Rai');
  await expect(row).toBeVisible();
  await expect(row.getByText('Scheduled', { exact: true })).toBeVisible();

  await row.getByRole('button', { name: 'Check in E2E Bimala Rai' }).click();
  const checkInDialog = page.getByRole('dialog');
  await expect(checkInDialog.getByRole('heading', { name: 'Check in patient' })).toBeVisible();
  await expect(checkInDialog.getByText(/scheduled for a different day/)).toBeVisible();
  await checkInDialog.getByRole('button', { name: 'Check in patient' }).click();

  await expect(checkInDialog.getByText('Patient checked in', { exact: true })).toBeVisible();
  await expect(
    checkInDialog.getByText("is now in today's queue", { exact: false }),
  ).toBeVisible();
  await expect(checkInDialog.locator('span.tabular.font-bold')).toHaveText('1');
  await expect(checkInDialog.getByText('Waiting', { exact: true })).toBeVisible();
  await checkInDialog.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  row = dayAgendaRow(page, 'E2E Bimala Rai');
  await expect(row).toBeVisible();
  await expect(row.getByText('Checked in', { exact: true })).toBeVisible();
  await expect(row.getByText('Token 1', { exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: 'Check in E2E Bimala Rai' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Week', exact: true }).click();
  const weekChip = page.locator('button').filter({ hasText: 'E2E Bimala Rai' });
  await expect(weekChip).toBeVisible();
  await weekChip.click();
  const detailDialog = page.getByRole('dialog');
  await expect(detailDialog.getByRole('heading', { name: 'Appointment details' })).toBeVisible();
  await expect(detailDialog.getByText('Queue token 1')).toBeVisible();
  await detailDialog.getByRole('link', { name: 'Open patient record' }).click();
  await expect(page).toHaveURL(/\/app\/patients\/[0-9a-f-]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'E2E Bimala Rai' })).toBeVisible();

  const timelineCard = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Activity timeline' }) });
  await expect(timelineCard.getByRole('heading', { name: 'Appointments' })).toBeVisible();
  await expect(timelineCard.getByText('Checked in', { exact: true }).first()).toBeVisible();
  await expect(timelineCard.getByRole('heading', { name: 'Queue visits' })).toBeVisible();
  await expect(timelineCard.getByText(/^Token 1 \|/).first()).toBeVisible();
  await expect(timelineCard.getByText('Waiting', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('No patient activity yet')).toHaveCount(0);
});

test('doctor sees only panel patients, edits only allergies, and manages own appointment statuses', async ({ page }) => {
  test.setTimeout(90_000);
  await signIn(page, fixtures.admin.email, fixtures.password);
  await page.getByRole('link', { name: 'Patients', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/patients$/);
  await registerPatient(page, {
    fullName: 'E2E Gita Karki',
    phone: '9833300000',
    allergies: 'None recorded yet',
  });

  await page.getByRole('link', { name: 'Appointments', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/appointments$/);
  const appointmentDate = clinicDateKey(3);
  await bookAppointment(page, {
    patientName: 'E2E Gita Karki',
    dateKey: appointmentDate,
    slotName: '09:00 to 09:15',
    reason: 'Skin rash',
  });
  await expect(dayAgendaRow(page, 'E2E Gita Karki')).toBeVisible();

  const doctorContext = await page.context().browser().newContext();
  const doctorPage = await doctorContext.newPage();
  try {
    await signIn(doctorPage, fixtures.panelDoctor.email, fixtures.password, '/app');
    await expect(doctorPage.getByRole('link', { name: 'Patients', exact: true })).toBeVisible();
    await expect(doctorPage.getByRole('link', { name: 'Appointments', exact: true })).toBeVisible();
    await expect(doctorPage.getByRole('link', { name: 'Staff', exact: true })).toHaveCount(0);

    await doctorPage.getByRole('link', { name: 'Patients', exact: true }).click();
    await expect(doctorPage).toHaveURL(/\/app\/patients$/);
    const doctorTable = doctorPage.getByRole('table', { name: 'Registered patients' });
    await expect(doctorTable.getByText('E2E Gita Karki')).toBeVisible();

    const search = doctorPage.locator('#patient-directory-search');
    await search.fill('Sita');
    await expect(doctorPage.getByText('No patients match "Sita"')).toBeVisible();
    await doctorPage.getByRole('button', { name: 'Clear search' }).first().click();
    await expect(doctorTable.getByText('E2E Gita Karki')).toBeVisible();

    await doctorTable.getByRole('link', { name: 'E2E Gita Karki', exact: true }).click();
    await expect(doctorPage.getByRole('heading', { level: 1, name: 'E2E Gita Karki' })).toBeVisible();
    await expect(doctorPage.getByRole('button', { name: 'Edit details' })).toHaveCount(0);
    await doctorPage.getByRole('button', { name: 'Edit allergies' }).click();
    const allergyDialog = doctorPage.getByRole('dialog');
    await expect(allergyDialog.getByRole('heading', { name: 'Edit patient' })).toBeVisible();
    await expect(
      allergyDialog.getByText(/Doctors can update the allergy summary for patients in their panel/),
    ).toBeVisible();
    await expect(allergyDialog.getByLabel(/^Full name/)).toHaveCount(0);
    await allergyDialog.getByLabel(/^Allergy summary/).fill('Sulfa drugs');
    await allergyDialog.getByRole('button', { name: 'Save allergy summary' }).click();
    await expect(doctorPage.getByText('Allergy summary updated', { exact: true })).toBeVisible();
    await expect(doctorPage.getByRole('dialog')).toHaveCount(0);
    await expect(doctorPage.getByText('Sulfa drugs', { exact: true })).toBeVisible();

    await doctorPage.getByRole('link', { name: 'Appointments', exact: true }).click();
    await expect(doctorPage).toHaveURL(/\/app\/appointments$/);
    await expect(doctorPage.getByText(/Your booked appointments/)).toBeVisible();
    await expect(doctorPage.getByRole('button', { name: 'Book appointment' })).toHaveCount(0);
    await expect(doctorPage.locator('#appointments-doctor')).toHaveCount(0);

    await doctorPage.locator('#appointments-date').fill(appointmentDate);
    let doctorRow = dayAgendaRow(doctorPage, 'E2E Gita Karki');
    await expect(doctorRow).toBeVisible();
    await expect(doctorRow.getByText('Scheduled', { exact: true })).toBeVisible();
    await expect(doctorRow.getByRole('button', { name: /Check in/ })).toHaveCount(0);

    await doctorRow.getByRole('button', { name: 'Confirm appointment for E2E Gita Karki' }).click();
    await expect(doctorPage.getByText('Appointment confirmed', { exact: true })).toBeVisible();
    doctorRow = dayAgendaRow(doctorPage, 'E2E Gita Karki');
    await expect(doctorRow.getByText('Confirmed', { exact: true })).toBeVisible();

    await doctorRow.getByRole('button', { name: 'Mark no-show for E2E Gita Karki' }).click();
    await expect(doctorPage.getByText('Appointment marked no-show', { exact: true })).toBeVisible();
    doctorRow = dayAgendaRow(doctorPage, 'E2E Gita Karki');
    await expect(doctorRow.getByText('No-show', { exact: true })).toBeVisible();
    await expect(doctorRow.getByText(/No actions available while this appointment is no show/)).toBeVisible();
  } finally {
    await doctorContext.close();
  }
});
