import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { getEnv } from '../config/env.js';
import { writeAuditLog } from './audit.js';
import { sendPasswordResetEmail } from './email.js';
import { logger } from './logger.js';
import { getAllowedOrigins } from './origins.js';
import { prisma } from './prisma.js';
import { hashPassword, verifyPassword } from './password.js';

/**
 * Better Auth is the only identity system. Accounts are invitation-only:
 * email/password sign-up is disabled and the seed/bootstrap provisions accounts.
 * Sessions are database-backed with HttpOnly/SameSite=Lax cookies, Secure in production.
 */
export function createAuth() {
  const env = getEnv();
  const isProduction = env.NODE_ENV === 'production';
  const isTest = env.NODE_ENV === 'test';

  return betterAuth({
    appName: 'OPDFlow',
    baseURL: env.BETTER_AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: getAllowedOrigins(env),
    database: prismaAdapter(prisma, { provider: 'postgresql' }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      password: {
        hash: hashPassword,
        verify: verifyPassword,
      },
      resetPasswordTokenExpiresIn: 60 * 30,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        try {
          await writeAuditLog({
            actorUserId: user.id,
            action: 'password_reset.requested',
            entityType: 'User',
            entityId: user.id,
            metadata: { delivery: 'outbox' },
          });
          await sendPasswordResetEmail({ to: user.email, name: user.name, token });
        } catch (error) {
          // Do not reveal delivery failures to the requester; log without tokens.
          logger.error(
            { event: 'password_reset.send_failed', errorName: error?.name || 'Error' },
            'Failed to queue password reset email',
          );
        }
      },
      onPasswordReset: async ({ user }) => {
        try {
          await writeAuditLog({
            actorUserId: user.id,
            action: 'password_reset.completed',
            entityType: 'User',
            entityId: user.id,
          });
        } catch (error) {
          logger.error(
            { event: 'password_reset.audit_failed', errorName: error?.name || 'Error' },
            'Failed to write password reset audit log',
          );
        }
      },
    },
    session: {
      expiresIn: 60 * 60 * 8,
      updateAge: 60 * 15,
    },
    advanced: {
      database: { generateId: 'uuid' },
      cookiePrefix: 'opdflow',
      useSecureCookies: isProduction,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        secure: isProduction,
        path: '/',
      },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: {
        // Tests sign in repeatedly from one loopback address; keep the limiter
        // active but high enough not to be the thing under test here.
        '/sign-in/email': { window: 60, max: isTest ? 1000 : 10 },
        '/sign-out': { window: 60, max: isTest ? 1000 : 30 },
        '/request-password-reset': { window: 300, max: isTest ? 1000 : 5 },
        '/reset-password': { window: 300, max: isTest ? 1000 : 10 },
      },
    },
  });
}

export const auth = createAuth();
