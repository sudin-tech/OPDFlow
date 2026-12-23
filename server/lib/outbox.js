import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getEnv } from '../config/env.js';
import { logger } from './logger.js';

function safeFileSegment(value) {
  return String(value).replace(/[^a-z0-9_-]/gi, '_').slice(0, 60) || 'message';
}

function normalizeHeaderValue(value) {
  return String(value).replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Development email outbox: writes each message as a JSON file in OUTBOX_DIR.
 * This is the only email driver in the MVP (no production provider is wired).
 * Links are logged in development only; production logs carry no tokens or PII.
 */
export async function writeOutboxEmail({ kind, to, subject, text, link = null }) {
  if (!kind || !to || !subject || !text) {
    throw new Error('Outbox email requires kind, to, subject, and text');
  }
  const env = getEnv();
  if (env.EMAIL_DRIVER !== 'outbox') {
    throw new Error(`Unsupported email driver: ${env.EMAIL_DRIVER}`);
  }

  const dir = path.resolve(process.cwd(), env.OUTBOX_DIR);
  await fs.mkdir(dir, { recursive: true });

  const createdAt = new Date().toISOString();
  const id = crypto.randomUUID();
  const filename = `${createdAt.replace(/[:.]/g, '-')}-${safeFileSegment(kind)}-${id}.json`;
  const message = {
    id,
    kind: normalizeHeaderValue(kind),
    to: normalizeHeaderValue(to),
    subject: normalizeHeaderValue(subject),
    text,
    ...(link ? { link } : {}),
    createdAt,
  };

  await fs.writeFile(path.join(dir, filename), `${JSON.stringify(message, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });

  if (env.NODE_ENV === 'development' && link) {
    logger.info(
      { event: 'email.outbox.written', kind: message.kind, id, file: filename, previewUrl: link },
      'Development outbox email written (link preview)',
    );
  } else {
    logger.info(
      { event: 'email.outbox.written', kind: message.kind, id, file: filename },
      'Outbox email written',
    );
  }

  return { id, file: filename, createdAt };
}
