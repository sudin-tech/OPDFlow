#!/usr/bin/env node
/**
 * Fail the build check when server-only environment names or secret values
 * reach the browser bundle in dist/. Vite only exposes VITE_* variables, so
 * this guards against accidental VITE_ prefixes, direct process.env usage,
 * or server code imported into a client module.
 *
 * Usage: node scripts/check-client-bundle.js [distDir]
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SERVER_ONLY_ENV_NAMES = Object.freeze([
  'BETTER_AUTH_SECRET',
  'BETTER_AUTH_URL',
  'DATABASE_URL',
  'DIRECT_URL',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_JWT_SECRET',
  'SUPABASE_JWT_KID',
  'SUPABASE_URL',
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_BUCKET',
  'R2_ENDPOINT',
  'R2_PUBLIC_ENDPOINT',
  'STORAGE_DRIVER',
  'LOCAL_STORAGE_DIR',
  'EMAIL_DRIVER',
  'OUTBOX_DIR',
  'ALLOW_DEMO_SEED',
  'REALTIME_TOKEN_TTL_SECONDS',
]);

/** Env vars whose values are legitimately present in the client bundle. */
export const PUBLIC_ENV_NAMES = Object.freeze([
  'VITE_SUPABASE_URL',
  'VITE_SUPABASE_PUBLISHABLE_KEY',
]);

/** Only credential-like values are scanned; non-secret switches add noise. */
const SECRET_VALUE_NAMES = Object.freeze([
  'BETTER_AUTH_SECRET',
  'DATABASE_URL',
  'DIRECT_URL',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_JWT_SECRET',
  'R2_ACCOUNT_ID',
  'R2_ACCESS_KEY_ID',
  'R2_SECRET_ACCESS_KEY',
  'R2_ENDPOINT',
  'R2_PUBLIC_ENDPOINT',
]);

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.pdf',
  '.zip',
  '.gz',
]);

const MIN_SECRET_VALUE_LENGTH = 8;
const MAX_SCANNED_FILE_BYTES = 10 * 1024 * 1024;

function parseDotEnv(contents) {
  const values = {};
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const index = line.indexOf('=');
    const key = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[key] = value;
  }
  return values;
}

async function readEnvForScan(envFilePath = '.env') {
  let fileEnv = {};
  try {
    fileEnv = parseDotEnv(await fs.readFile(envFilePath, 'utf8'));
  } catch {
    // A missing .env is fine; production values come from the process env.
  }
  return { ...fileEnv, ...process.env };
}

/**
 * Build the marker list for one env snapshot. Server-only variable names are
 * always checked; secret values are checked only when they are long enough
 * and are not identical to an intentional public VITE_* value.
 */
export function buildMarkers(env = {}) {
  const publicValues = new Set(
    PUBLIC_ENV_NAMES.map((name) => env[name]).filter((value) => typeof value === 'string' && value.length > 0),
  );
  const nameMarkers = SERVER_ONLY_ENV_NAMES.map((name) => ({ kind: 'name', key: name }));
  const valueMarkers = [];
  for (const name of SECRET_VALUE_NAMES) {
    const value = env[name];
    if (typeof value !== 'string') continue;
    if (value.length < MIN_SECRET_VALUE_LENGTH) continue;
    if (publicValues.has(value)) continue;
    valueMarkers.push({ kind: 'value', key: name, value });
  }
  return [...nameMarkers, ...valueMarkers];
}

function redactValue(value) {
  if (value.length <= 8) return '********';
  return `${value.slice(0, 3)}...${value.slice(-3)}`;
}

function containsName(content, name) {
  if (name === 'SUPABASE_URL') {
    // Never match the intentional public VITE_SUPABASE_URL reference.
    return /(?<![A-Za-z0-9_])SUPABASE_URL(?![A-Za-z0-9_])/.test(content);
  }
  return content.includes(name);
}

export function findFindingsInContent(content, markers) {
  const findings = [];
  for (const marker of markers) {
    if (marker.kind === 'name') {
      if (containsName(content, marker.key)) {
        findings.push({ kind: 'name', key: marker.key, detail: `server-only env name ${marker.key}` });
      }
    } else if (content.includes(marker.value)) {
      findings.push({
        kind: 'value',
        key: marker.key,
        detail: `value of ${marker.key} (${redactValue(marker.value)})`,
      });
    }
  }
  return findings;
}

async function listFiles(root) {
  const entries = await fs.readdir(root, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(fullPath)));
    } else if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

/**
 * Scan every text asset under distDir. Returns { filesScanned, findings }.
 * Binary assets are skipped by extension; each finding names the file and
 * marker without printing a full secret value.
 */
export async function scanDirectory(distDir, markers) {
  let stat;
  try {
    stat = await fs.stat(distDir);
  } catch {
    throw new Error(`Bundle directory not found: ${distDir}. Run "npm run build" first.`);
  }
  if (!stat.isDirectory()) {
    throw new Error(`Bundle path is not a directory: ${distDir}.`);
  }

  const files = await listFiles(distDir);
  const findings = [];
  let filesScanned = 0;
  for (const file of files) {
    if (BINARY_EXTENSIONS.has(path.extname(file).toLowerCase())) continue;
    const fileStat = await fs.stat(file);
    if (fileStat.size > MAX_SCANNED_FILE_BYTES) continue;
    const content = await fs.readFile(file, 'utf8');
    filesScanned += 1;
    const relativePath = path.relative(distDir, file) || path.basename(file);
    for (const finding of findFindingsInContent(content, markers)) {
      findings.push({ file: relativePath, ...finding });
    }
  }
  return { filesScanned, findings };
}

async function main() {
  const distDir = path.resolve(process.argv[2] || 'dist');
  const env = await readEnvForScan();
  const markers = buildMarkers(env);
  const { filesScanned, findings } = await scanDirectory(distDir, markers);
  if (findings.length > 0) {
    console.error(`Client bundle scan failed: ${findings.length} server-only marker(s) found in ${distDir}`);
    for (const finding of findings) {
      console.error(`- ${finding.file}: ${finding.detail}`);
    }
    process.exitCode = 1;
    return;
  }
  console.log(
    `Client bundle scan passed: ${filesScanned} text assets scanned, no server-only env names or secret values found.`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
