import fs from 'node:fs/promises';
import path from 'node:path';
import { E2E_FIXTURES_PATH, E2E_OUTBOX_DIR } from './e2e-env.js';

export async function loadE2eFixtures() {
  const raw = await fs.readFile(path.resolve(process.cwd(), E2E_FIXTURES_PATH), 'utf8');
  return JSON.parse(raw);
}

export async function clearE2eOutbox() {
  await fs.rm(path.resolve(process.cwd(), E2E_OUTBOX_DIR), { recursive: true, force: true });
}

export async function readE2eOutbox() {
  const dir = path.resolve(process.cwd(), E2E_OUTBOX_DIR);
  let names;
  try {
    names = (await fs.readdir(dir)).filter((name) => name.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const messages = [];
  for (const name of names) {
    messages.push(JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')));
  }
  return messages;
}

export async function waitForE2eOutboxMessage(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let messages = await readE2eOutbox();
  while (!messages.some(predicate) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    messages = await readE2eOutbox();
  }
  return messages.find(predicate) || null;
}
