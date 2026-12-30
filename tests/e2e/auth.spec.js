import { expect, test } from '@playwright/test';
import { clearE2eOutbox, loadE2eFixtures, waitForE2eOutboxMessage } from './helpers.js';

let fixtures;

test.beforeAll(async () => {
  fixtures = await loadE2eFixtures();
});

async function signIn(page, email, password) {
  await page.goto('/login');
  await page.getByLabel(/^Email address \(required\)$/).fill(email);
  await page.getByLabel(/^Password \(required\)$/).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app$/);
}

test('sign in, refuse a wrong password, switch clinic, handle expiry, and sign out', async ({ page }) => {
  await page.goto('/app');
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in to continue' })).toBeVisible();
  await page.getByRole('link', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/login$/);

  // Wrong password shows an inline error and keeps the user on the form.
  await page.getByLabel(/^Email address \(required\)$/).fill(fixtures.switcher.email);
  await page.getByLabel(/^Password \(required\)$/).fill('WrongPassword!2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('The email or password is incorrect.');
  await expect(page).toHaveURL(/\/login$/);

  // Correct password opens the clinic shell with real server context.
  await page.getByLabel(/^Password \(required\)$/).fill(fixtures.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Breadcrumb' }).getByText(fixtures.clinicA.displayName),
  ).toBeVisible();

  // Switch active clinic from the sidebar; the server persists it across reloads.
  const switcherTrigger = page.getByRole('button', {
    name: `Active clinic: ${fixtures.clinicA.displayName}. Change clinic`,
  });
  await expect(switcherTrigger).toBeVisible();
  await switcherTrigger.click();
  await page.getByRole('menuitem', { name: new RegExp(fixtures.clinicB.displayName) }).click();
  await expect(
    page.getByRole('button', { name: `Active clinic: ${fixtures.clinicB.displayName}. Change clinic` }),
  ).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Breadcrumb' }).getByText(fixtures.clinicB.displayName),
  ).toBeVisible();
  await expect(page.getByText('Clinic admin').first()).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('button', { name: `Active clinic: ${fixtures.clinicB.displayName}. Change clinic` }),
  ).toBeVisible();

  // If the session cookie disappears while the tab is active, the guard
  // redirects to sign-in with an honest expiry notice.
  await page.context().clearCookies();
  await page.goto('/app');
  await expect(page).toHaveURL(/\/login\?next=%2Fapp&expired=1$/);
  await expect(page.getByText(/Your session has ended or this tab was signed out/)).toBeVisible();

  // Sign in again and sign out from the sidebar.
  await page.getByLabel(/^Email address \(required\)$/).fill(fixtures.admin.email);
  await page.getByLabel(/^Password \(required\)$/).fill(fixtures.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto('/app');
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in to continue' })).toBeVisible();
});

test('forgot password sends an outbox link and reset password signs in with the new password', async ({ page }) => {
  await clearE2eOutbox();
  const email = fixtures.resetUser.email;
  const newPassword = 'ResetNursePass!2026';

  await page.goto('/login');
  await page.getByRole('link', { name: 'Forgot password?' }).click();
  await expect(page).toHaveURL(/\/forgot-password$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Forgot password' })).toBeVisible();

  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText('Enter your email address.')).toBeVisible();

  await page.getByLabel(/^Email address \(required\)$/).fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText(/a reset link has been sent/)).toBeVisible();

  await expect
    .poll(async () => {
      const message = await waitForE2eOutboxMessage(
        (item) => item.kind === 'password_reset' && item.to === email,
      );
      return Boolean(message?.link);
    }, { timeout: 8000 })
    .toBe(true);
  const message = await waitForE2eOutboxMessage(
    (item) => item.kind === 'password_reset' && item.to === email,
  );
  const resetUrl = new URL(message.link);

  await page.goto(`${resetUrl.pathname}${resetUrl.search}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Reset password' })).toBeVisible();

  await page.getByLabel(/^New password \(required\)$/).fill('short');
  await page.getByLabel(/^Confirm new password \(required\)$/).fill('short');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByText('Use at least 12 characters for your password.')).toBeVisible();

  await page.getByLabel(/^New password \(required\)$/).fill(newPassword);
  await page.getByLabel(/^Confirm new password \(required\)$/).fill('DifferentPass!2026');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByText('Passwords do not match.')).toBeVisible();

  await page.getByLabel(/^Confirm new password \(required\)$/).fill(newPassword);
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page).toHaveURL(/\/login\?reset=1$/);
  await expect(page.getByText('Password updated. Sign in with your new password.')).toBeVisible();

  // The old password is rejected; the new one opens the clinic shell.
  await page.getByLabel(/^Email address \(required\)$/).fill(email);
  await page.getByLabel(/^Password \(required\)$/).fill(fixtures.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert')).toContainText('The email or password is incorrect.');

  await page.getByLabel(/^Password \(required\)$/).fill(newPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
});

test('reset password rejects a bad token and offers a new link', async ({ page }) => {
  await page.goto('/reset-password?token=not-a-real-reset-token-0123456789');
  await page.getByLabel(/^New password \(required\)$/).fill('ValidPassword!2026');
  await page.getByLabel(/^Confirm new password \(required\)$/).fill('ValidPassword!2026');
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page.getByRole('alert')).toContainText('This reset link is invalid or has expired.');
  await expect(page.getByRole('link', { name: 'Request a new link' })).toBeVisible();
});

test('new invitee sees clinic and role, creates an account, and signs in', async ({ page }) => {
  const { invitee } = fixtures;
  await page.goto(`/accept-invitation?token=${encodeURIComponent(invitee.token)}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Accept invitation' })).toBeVisible();
  await expect(page.getByText(fixtures.clinicA.displayName)).toBeVisible();
  await expect(page.getByText('Nurse')).toBeVisible();
  await expect(page.getByText('Triage nurse')).toBeVisible();
  await expect(page.getByText(invitee.email, { exact: true })).toBeVisible();

  await page.getByLabel(/^Full name \(required\)$/).fill(invitee.name);
  await page.getByLabel(/^Password \(required\)$/).fill(invitee.password);
  await page.getByLabel(/^Confirm password \(required\)$/).fill(invitee.password);
  await page.getByRole('button', { name: 'Create account and accept' }).click();

  await expect(page).toHaveURL(/\/login\?next=%2Fapp&invited=1$/);
  await expect(page.getByText('Your account is ready. Sign in to open your clinic.')).toBeVisible();

  await page.getByLabel(/^Email address \(required\)$/).fill(invitee.email);
  await page.getByLabel(/^Password \(required\)$/).fill(invitee.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(
    page.getByRole('navigation', { name: 'Breadcrumb' }).getByText(fixtures.clinicA.displayName),
  ).toBeVisible();
  await expect(page.getByText('Triage nurse').or(page.getByText('Nurse')).first()).toBeVisible();
});

test('signed-in existing user joins a second clinic without a password', async ({ page }) => {
  await signIn(page, fixtures.joiner.email, fixtures.password);
  await page.goto(`/accept-invitation?token=${encodeURIComponent(fixtures.joiner.token)}`);
  await expect(page.getByText(`You are signed in as ${fixtures.joiner.email}.`)).toBeVisible();
  await page.getByRole('button', { name: `Join ${fixtures.clinicB.displayName}` }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(
    page.getByRole('button', { name: `Active clinic: ${fixtures.clinicB.displayName}. Change clinic` }),
  ).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Breadcrumb' }).getByText(fixtures.clinicB.displayName),
  ).toBeVisible();
  await expect(page.getByText('Receptionist').first()).toBeVisible();
});

test('signed-in user with a different email is stopped before accepting', async ({ page }) => {
  await signIn(page, fixtures.admin.email, fixtures.password);
  await page.goto(`/accept-invitation?token=${encodeURIComponent(fixtures.mismatchInvite.token)}`);
  await expect(
    page.getByText(
      `You are signed in as ${fixtures.admin.email}, but this invitation was sent to ${fixtures.mismatchInvite.email}.`,
    ),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Join / })).toHaveCount(0);
});

test('inactive membership shows the limited-access notice and blocks clinic APIs', async ({ page }) => {
  await signIn(page, fixtures.suspendedUser.email, fixtures.password);
  const notice = page.getByRole('alert').filter({ hasText: 'Clinic access is limited' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Your membership at this clinic is not active.');

  const tokenResponse = await page.request.get('/api/realtime/token');
  expect(tokenResponse.status()).toBe(403);
  const tokenBody = await tokenResponse.json();
  expect(tokenBody.error.code).toBe('MEMBERSHIP_INACTIVE');
});

test('invalid invitation link explains the problem', async ({ page }) => {
  await page.goto('/accept-invitation?token=invalid-token-0123456789abcdef');
  await expect(page.getByRole('heading', { level: 1, name: 'Accept invitation' })).toBeVisible();
  await expect(page.getByText('Invitation not valid')).toBeVisible();

  await page.goto('/accept-invitation');
  await expect(page.getByText('Invitation link incomplete')).toBeVisible();
});
