import { getEnv } from '../config/env.js';
import { writeOutboxEmail } from './outbox.js';

/**
 * Build the browser reset link from the invited/owning app origin. The token is
 * carried in the query string of the email link only; it is never logged in
 * production and never included in audit metadata.
 */
export function buildPasswordResetLink(token) {
  const origin = getEnv().APP_ORIGIN.replace(/\/+$/, '');
  return `${origin}/reset-password?token=${encodeURIComponent(token)}`;
}

export async function sendPasswordResetEmail({ to, name, token, expiresMinutes = 30 }) {
  const link = buildPasswordResetLink(token);
  const greetingName = name && name.trim() ? name.trim() : 'there';
  const text = [
    `Hello ${greetingName},`,
    '',
    `We received a request to reset the password for your OPDFlow account (${to}).`,
    `Open this link within ${expiresMinutes} minutes to choose a new password:`,
    link,
    '',
    'If you did not request this, you can ignore this email. Your password will not change.',
    '',
    'OPDFlow',
  ].join('\n');

  return writeOutboxEmail({
    kind: 'password_reset',
    to,
    subject: 'Reset your OPDFlow password',
    text,
    link,
  });
}
