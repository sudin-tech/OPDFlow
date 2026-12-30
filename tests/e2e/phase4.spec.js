import { expect, test } from '@playwright/test';
import {
  clearE2eOutbox,
  loadE2eFixtures,
  waitForE2eOutboxMessage,
} from './helpers.js';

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

async function waitForInvitationLink(to) {
  await expect
    .poll(async () => {
      const message = await waitForE2eOutboxMessage(
        (item) => item.kind === 'clinic_invitation' && item.to === to,
      );
      return Boolean(message?.link);
    }, { timeout: 8000 })
    .toBe(true);
  const message = await waitForE2eOutboxMessage(
    (item) => item.kind === 'clinic_invitation' && item.to === to,
  );
  return message.link;
}

test('platform admin creates a clinic, follows onboarding, suspends with confirmation, and reactivates', async ({ page }) => {
  test.setTimeout(60_000);
  await clearE2eOutbox();
  const clinicEmail = 'platform-clinic-admin@e2e.opdflow.local';

  await signIn(page, fixtures.platformAdmin.email, fixtures.password, '/platform');
  await expect(page.getByRole('heading', { level: 1, name: 'Clinics' })).toBeVisible();
  await expect(page.getByText('No patient-level rows are shown on platform pages.')).toBeVisible();

  await page.getByRole('button', { name: 'New clinic' }).click();
  const createDialog = page.getByRole('dialog');
  await expect(createDialog.getByRole('heading', { name: 'Create a clinic' })).toBeVisible();
  await createDialog.getByLabel(/^Legal clinic name/).fill('E2E Platform Clinic');
  await createDialog.getByLabel(/^Display name/).fill('E2E Platform Clinic');
  await expect(createDialog.getByLabel(/^URL slug/)).toHaveValue('e2e-platform-clinic');
  await createDialog.getByLabel(/^Phone/).fill('01-5550100');
  await createDialog.getByRole('button', { name: 'Review clinic' }).click();
  await expect(createDialog.getByRole('heading', { name: 'Review and create clinic' })).toBeVisible();
  await createDialog.getByRole('button', { name: 'Create clinic' }).click();

  await expect(page).toHaveURL(/\/platform\/clinics\/[0-9a-f-]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'E2E Platform Clinic' })).toBeVisible();
  await expect(page.getByText('This clinic is in onboarding.')).toBeVisible();
  await expect(page.getByText('/display/e2e-platform-clinic')).toBeVisible();

  await page.getByLabel(/^Work email/).fill(clinicEmail);
  await page.getByLabel(/^Name$/).fill('Platform Clinic Admin');
  await page.getByRole('button', { name: 'Create admin invitation' }).click();
  const invitationTable = page.getByRole('table', { name: 'Clinic admin invitations' });
  await expect(invitationTable.getByText(clinicEmail)).toBeVisible();
  await expect(invitationTable.getByText('Pending')).toBeVisible();
  const invitationLink = await waitForInvitationLink(clinicEmail);
  expect(new URL(invitationLink).pathname).toBe('/accept-invitation');

  await page.getByLabel('Current step').selectOption('COMPLETE');
  await expect(page.getByText(/Saving with Complete activates this clinic/)).toBeVisible();
  await page.getByRole('button', { name: 'Save onboarding step' }).click();
  await expect(page.getByText(/Onboarding is complete/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Suspend clinic' })).toBeVisible();

  await page.getByRole('button', { name: 'Suspend clinic' }).click();
  const suspendDialog = page.getByRole('dialog');
  await expect(suspendDialog.getByRole('heading', { name: 'Suspend E2E Platform Clinic' })).toBeVisible();
  await expect(suspendDialog.getByText('What stops working immediately')).toBeVisible();
  const confirmSuspend = suspendDialog.getByRole('button', { name: 'Suspend clinic' });
  await expect(confirmSuspend).toBeDisabled();
  await suspendDialog
    .getByLabel(/Type "E2E Platform Clinic" to confirm/)
    .fill('E2E Platform Clinic');
  await expect(confirmSuspend).toBeEnabled();
  await confirmSuspend.click();

  await expect(page.getByRole('alert').filter({ hasText: 'Clinic suspended' })).toBeVisible();
  await expect(page.getByText(/Staff API access and realtime token minting are blocked/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reactivate clinic' })).toBeVisible();

  await page.getByRole('button', { name: 'Reactivate clinic' }).click();
  const reactivateDialog = page.getByRole('dialog');
  await expect(reactivateDialog.getByRole('heading', { name: 'Reactivate E2E Platform Clinic' })).toBeVisible();
  await reactivateDialog.getByRole('button', { name: 'Reactivate clinic' }).click();
  await expect(page.getByRole('button', { name: 'Suspend clinic' })).toBeVisible();
  await expect(page.getByText(/Staff API access and realtime token minting are blocked/)).toHaveCount(0);

  await page.getByRole('link', { name: 'View audit' }).click();
  await expect(page).toHaveURL(/\/platform\/audit\?clinicId=/);
  await expect(page.getByRole('heading', { level: 1, name: 'Platform audit' })).toBeVisible();
  const auditTable = page.getByRole('table', { name: 'Platform audit log' });
  for (const label of ['Clinic created', 'Invitation created', 'Clinic activated', 'Clinic suspended', 'Clinic reactivated']) {
    await expect(auditTable.getByText(label, { exact: true }), label).toBeVisible();
  }
  await expect(auditTable.getByText('E2E Platform Clinic').first()).toBeVisible();
});

test('clinic admin invites a doctor, the doctor accepts and manages profile and availability', async ({ page }) => {
  test.setTimeout(60_000);
  await clearE2eOutbox();
  const doctorEmail = 'e2e-doctor@e2e.opdflow.local';
  const doctorPassword = 'Phase4Doctor!2026';

  await signIn(page, fixtures.admin.email, fixtures.password);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await page.getByRole('link', { name: 'Staff' }).click();
  await expect(page).toHaveURL(/\/app\/staff$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Staff' })).toBeVisible();

  await page.getByRole('button', { name: 'Invite staff' }).click();
  const inviteDialog = page.getByRole('dialog');
  await expect(inviteDialog.getByRole('heading', { name: 'Invite staff' })).toBeVisible();
  await inviteDialog.getByLabel(/^Work email/).fill(doctorEmail);
  await inviteDialog.getByLabel(/^Role/).selectOption('DOCTOR');
  await inviteDialog.getByLabel(/^Title/).fill('Cardiologist');
  await inviteDialog.getByLabel(/^Name$/).fill('E2E Doctor');
  await inviteDialog.getByRole('button', { name: 'Create invitation' }).click();
  await expect(page).toHaveURL(/\/app\/staff\?tab=invitations$/);
  await expect(page.getByRole('table', { name: 'Clinic invitations' }).getByText(doctorEmail)).toBeVisible();

  const invitationLink = await waitForInvitationLink(doctorEmail);
  const inviteeContext = await page.context().browser().newContext();
  const inviteePage = await inviteeContext.newPage();
  try {
    await inviteePage.goto(invitationLink);
    await expect(inviteePage.getByRole('heading', { level: 1, name: 'Accept invitation' })).toBeVisible();
    await expect(inviteePage.getByText(fixtures.clinicA.displayName)).toBeVisible();
    await expect(inviteePage.getByText(/^Doctor/).first()).toBeVisible();
    await expect(inviteePage.getByText(/Cardiologist/).first()).toBeVisible();
    await inviteePage.getByLabel(/^Full name \(required\)$/).fill('E2E Doctor');
    await inviteePage.getByLabel(/^Password \(required\)$/).fill(doctorPassword);
    await inviteePage.getByLabel(/^Confirm password \(required\)$/).fill(doctorPassword);
    await inviteePage.getByRole('button', { name: 'Create account and accept' }).click();
    await expect(inviteePage).toHaveURL(/\/login\?next=%2Fapp&invited=1$/);
    await expect(inviteePage.getByText('Your account is ready. Sign in to open your clinic.')).toBeVisible();

    await inviteePage.getByLabel(/^Email address \(required\)$/).fill(doctorEmail);
    await inviteePage.getByLabel(/^Password \(required\)$/).fill(doctorPassword);
    await inviteePage.getByRole('button', { name: 'Sign in' }).click();
    await expect(inviteePage).toHaveURL(/\/app$/);
    await expect(
      inviteePage.getByRole('navigation', { name: 'Breadcrumb' }).getByText(fixtures.clinicA.displayName),
    ).toBeVisible();
    await expect(inviteePage.locator('#main-content').getByText(/, Doctor$/)).toBeVisible();

    await inviteePage.getByRole('link', { name: 'Doctor settings' }).click();
    await expect(inviteePage).toHaveURL(/\/app\/doctor$/);
    await expect(inviteePage.getByRole('heading', { level: 1, name: 'Doctor settings' })).toBeVisible();
    await inviteePage.getByLabel(/^Specialty/).fill('Cardiology');
    await inviteePage.getByLabel(/^Registration number/).fill('NMC-E2E-1');
    await inviteePage.getByLabel(/^Consultation duration \(minutes\)/).fill('20');
    await inviteePage.getByLabel('Accepting new queue allocations').uncheck();
    await inviteePage.getByRole('button', { name: 'Save doctor profile' }).click();
    await expect(inviteePage.getByText('Not accepting queue')).toBeVisible();

    await inviteePage.getByLabel(/^Day/).selectOption('1');
    await inviteePage.getByLabel(/^Starts/).fill('09:00');
    await inviteePage.getByLabel(/^Ends/).fill('13:00');
    await inviteePage.getByLabel(/^Slot minutes/).fill('20');
    await inviteePage.getByRole('button', { name: 'Add block' }).click();
    const availabilityTable = inviteePage.getByRole('table', { name: 'Doctor availability blocks' });
    await expect(availabilityTable.getByText('Monday')).toBeVisible();
    await expect(availabilityTable.getByText('09:00 to 13:00')).toBeVisible();
    await expect(availabilityTable.getByText('20 min')).toBeVisible();
  } finally {
    await inviteeContext.close();
  }

  await page.reload();
  await page.getByRole('tab', { name: 'Team members' }).click();
  const staffTable = page.getByRole('table', { name: 'Clinic staff' });
  await expect(staffTable.getByText('E2E Doctor')).toBeVisible();
  await expect(staffTable.getByText(doctorEmail)).toBeVisible();
  await expect(staffTable.getByText('Cardiologist')).toBeVisible();
  await expect(staffTable.getByText('Cardiology')).toBeVisible();
});

test('clinic admin updates profile and opening hours, then sees audit entries', async ({ page }) => {
  await signIn(page, fixtures.admin.email, fixtures.password);
  await page.goto('/app/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'Clinic settings' })).toBeVisible();

  await page.getByLabel(/^Phone/).fill('01-5550100');
  await page.getByRole('button', { name: 'Save clinic profile' }).click();
  await expect(page.getByText('Clinic profile saved', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'Opening hours' }).click();
  await expect(page.getByRole('button', { name: 'Save opening hours' })).toBeVisible();
  await page.getByLabel('Sunday closes at').fill('16:30');
  await page.getByRole('button', { name: 'Save opening hours' }).click();
  await expect(page.getByText('Opening hours saved', { exact: true })).toBeVisible();

  await page.getByRole('tab', { name: 'Audit log' }).click();
  await expect(page.getByRole('heading', { name: 'Clinic audit log' })).toBeVisible();
  const clinicAuditTable = page.getByRole('table', { name: 'Clinic audit log' });
  await expect(clinicAuditTable.getByText('clinic.updated', { exact: true })).toBeVisible();
  await expect(clinicAuditTable.getByText('clinic.hours_updated', { exact: true })).toBeVisible();
  await expect(clinicAuditTable.getByText('E2E Admin').first()).toBeVisible();
});

test('switching clinic clears clinic-scoped staff data and re-evaluates role access', async ({ page }) => {
  test.setTimeout(60_000);
  await signIn(page, fixtures.switcher.email, fixtures.password);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();

  const activeClinicButton = () =>
    page.getByRole('button', { name: /Active clinic: .*\. Change clinic$/ });
  let activeName = await activeClinicButton().getAttribute('aria-label');
  if (!activeName.includes(fixtures.clinicA.displayName)) {
    await activeClinicButton().click();
    await page.getByRole('menuitem', { name: new RegExp(fixtures.clinicA.displayName) }).click();
    await expect(
      page.getByRole('button', {
        name: `Active clinic: ${fixtures.clinicA.displayName}. Change clinic`,
      }),
    ).toBeVisible();
  }

  // Receptionist in clinic A does not see staff management.
  await expect(page.getByRole('link', { name: 'Staff' })).toHaveCount(0);
  await page.goto('/app/staff');
  await expect(page.getByText('Staff management is limited to clinic admins')).toBeVisible();

  await page.goto('/app');
  await activeClinicButton().click();
  await page.getByRole('menuitem', { name: new RegExp(fixtures.clinicB.displayName) }).click();
  await expect(
    page.getByRole('button', { name: `Active clinic: ${fixtures.clinicB.displayName}. Change clinic` }),
  ).toBeVisible();
  await page.getByRole('link', { name: 'Staff' }).click();
  await expect(page).toHaveURL(/\/app\/staff$/);
  const clinicBTable = page.getByRole('table', { name: 'Clinic staff' });
  await expect(clinicBTable.getByText(fixtures.switcher.email)).toBeVisible();
  await expect(clinicBTable.getByText(fixtures.admin.email)).toHaveCount(0);

  // Switch back to clinic A while on the staff route: the cached clinic B roster
  // must disappear and the receptionist gate must render for the new clinic.
  await activeClinicButton().click();
  await page.getByRole('menuitem', { name: new RegExp(fixtures.clinicA.displayName) }).click();
  await expect(
    page.getByRole('button', { name: `Active clinic: ${fixtures.clinicA.displayName}. Change clinic` }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Staff' })).toBeVisible();
  await expect(page.getByText('Staff management is limited to clinic admins')).toBeVisible();
  await expect(page.getByRole('table', { name: 'Clinic staff' })).toHaveCount(0);
});
