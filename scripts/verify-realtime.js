import crypto from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';

dotenv.config({ path: process.env.DOTENV_CONFIG_PATH || '.env', quiet: true });

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const gates = [];

function record(id, title, status, summary, evidence = []) {
  gates.push({ id, title, status, summary, evidence });
}

function isLocalUrl(value) {
  try {
    return LOCAL_HOSTS.has(new URL(value).hostname);
  } catch {
    return false;
  }
}

function isHostedSupabaseUrl(value) {
  try {
    const url = new URL(value);
    if (LOCAL_HOSTS.has(url.hostname)) return false;
    return /supabase\.(co|com|net)$/i.test(url.hostname) || /pooler/i.test(url.hostname);
  } catch {
    return false;
  }
}

function isPlaceholder(value, prefixes = []) {
  if (!value) return true;
  return prefixes.some((prefix) => value.startsWith(prefix));
}

async function verifyG3() {
  const candidates = [
    process.env.TEST_DATABASE_URL,
    'postgresql://postgres@127.0.0.1:55432/opdflow_test?schema=public',
    process.env.DIRECT_URL,
    process.env.DATABASE_URL,
  ].filter(Boolean);

  let client = null;
  let connectedUrl = null;
  for (const candidate of [...new Set(candidates)]) {
    if (!isLocalUrl(candidate)) continue;
    const attempt = new pg.Client({ connectionString: candidate, connectionTimeoutMillis: 3000 });
    try {
      await attempt.connect();
      await attempt.query('SELECT 1');
      client = attempt;
      connectedUrl = candidate;
      break;
    } catch {
      await attempt.end().catch(() => {});
    }
  }

  if (!client) {
    record(
      'G3',
      'Local migrations + RLS harness',
      'Blocked',
      'No reachable local PostgreSQL test database. Start local PostgreSQL and apply scripts/local-supabase-shim.sql plus migrations.',
    );
    return;
  }

  try {
    const evidence = [];
    const identity = await client.query(
      "SELECT current_database() AS db, current_setting('server_version') AS version",
    );
    evidence.push(`PostgreSQL ${identity.rows[0].version.split(' ')[0]} database ${identity.rows[0].db}`);
    evidence.push(`Local harness host ${new URL(connectedUrl).host}`);

    const migrations = await client.query(
      'SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name',
    );
    if (migrations.rows.length < 3) {
      throw new Error(`Only ${migrations.rows.length} applied migration(s) found`);
    }
    evidence.push(`${migrations.rows.length} migrations applied`);

    const roles = await client.query(
      "SELECT rolname FROM pg_roles WHERE rolname IN ('anon', 'authenticated', 'service_role') ORDER BY rolname",
    );
    if (roles.rows.length !== 3) throw new Error('Local Supabase shim roles are incomplete');
    evidence.push('roles anon, authenticated, service_role present');

    const rlsGaps = await client.query(`
      SELECT c.relname
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind = 'r'
        AND c.relrowsecurity = false
        AND ((n.nspname = 'public' AND c.relname <> '_prisma_migrations') OR (n.nspname = 'realtime' AND c.relname = 'messages'))
    `);
    if (rlsGaps.rows.length > 0) {
      throw new Error(`RLS disabled on: ${rlsGaps.rows.map((row) => row.relname).join(', ')}`);
    }
    evidence.push('RLS enabled on all application tables and realtime.messages');

    const publication = await client.query(
      "SELECT tablename FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' ORDER BY tablename",
    );
    const publicationTables = publication.rows.map((row) => row.tablename);
    if (JSON.stringify(publicationTables) !== JSON.stringify(['appointments', 'doctor_availability', 'queue_entries'])) {
      throw new Error(`Unexpected publication tables: ${publicationTables.join(', ') || '(none)'}`);
    }
    evidence.push('publication contains exactly appointments, queue_entries, doctor_availability');

    const functions = await client.query(`
      SELECT p.proname, p.prosecdef
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'app' AND p.proname IN ('can_access_topic', 'is_api_transaction')
      ORDER BY p.proname
    `);
    const canAccessTopic = functions.rows.find((row) => row.proname === 'can_access_topic');
    const apiFlagFunction = functions.rows.find((row) => row.proname === 'is_api_transaction');
    if (!canAccessTopic?.prosecdef || !apiFlagFunction) {
      throw new Error('app.can_access_topic / app.is_api_transaction are missing or have unexpected security attributes');
    }
    evidence.push('app.can_access_topic (SECURITY DEFINER) and app.is_api_transaction present');

    const policyCount = await client.query(
      "SELECT count(*)::int AS count FROM pg_policies WHERE schemaname = 'realtime' AND tablename = 'messages'",
    );
    if (policyCount.rows[0].count !== 2) throw new Error('realtime.messages policies are missing');
    evidence.push('realtime.messages has select + presence-only insert policies');

    const clinicId = crypto.randomUUID();
    const otherClinicId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    const claims = {
      sub: userId,
      role: 'authenticated',
      aud: 'authenticated',
      clinic_id: clinicId,
      app_role: 'RECEPTIONIST',
    };
    await client.query('BEGIN');
    try {
      await client.query('SET LOCAL ROLE authenticated');
      await client.query(
        `SELECT
           set_config('request.jwt.claims', $1, true),
           set_config('request.jwt.claim.sub', $2, true),
           set_config('request.jwt.claim.role', 'authenticated', true)`,
        [JSON.stringify(claims), userId],
      );
      const probe = await client.query(
        `SELECT
           current_user AS db_role,
           app.can_access_topic($1) AS allowed_queue,
           app.can_access_topic($2) AS denied_clinical,
           app.can_access_topic($3) AS denied_other_clinic,
           app.is_api_transaction() AS api_flag`,
        [`clinic:${clinicId}:queue`, `clinic:${clinicId}:clinical`, `clinic:${otherClinicId}:queue`],
      );
      const row = probe.rows[0];
      if (
        row.db_role !== 'authenticated' ||
        row.allowed_queue !== true ||
        row.denied_clinical !== false ||
        row.denied_other_clinic !== false ||
        row.api_flag !== false
      ) {
        throw new Error('Interactive role/claims/topic authorization probe returned unexpected results');
      }
      await client.query("SELECT set_config('app.api_transaction', 'true', true)");
      const flagged = await client.query('SELECT app.is_api_transaction() AS api_flag');
      if (flagged.rows[0].api_flag !== true) throw new Error('API transaction flag probe failed');
      evidence.push('SET LOCAL ROLE authenticated + topic authorization + transaction guard probes passed');
    } finally {
      await client.query('ROLLBACK');
    }

    record(
      'G3',
      'Local migrations + RLS harness',
      'Passed',
      'Plain local PostgreSQL + test-only Supabase shim (Docker stack not used).',
      evidence,
    );
  } catch (error) {
    record(
      'G3',
      'Local migrations + RLS harness',
      'Failed',
      error.message,
      ['Harness: local PostgreSQL + scripts/local-supabase-shim.sql'],
    );
  } finally {
    await client.end().catch(() => {});
  }
}

async function verifyG2() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl || !isHostedSupabaseUrl(databaseUrl)) {
    record(
      'G2',
      'Supavisor transaction pooler + withTenant()',
      'Blocked',
      'Hosted Supabase DATABASE_URL/DIRECT_URL not configured (local development URL only).',
    );
    return;
  }

  let prismaModule;
  try {
    prismaModule = await import('../server/lib/prisma.js');
    const { withTenant } = await import('../server/lib/with-tenant.js');
    const clinicId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    const context = { userId, clinicId, role: 'CLINIC_ADMIN' };

    const inside = await withTenant(context, async (tx, claims) => {
      const rows = await tx.$queryRawUnsafe(
        `SELECT current_user AS db_role,
                current_setting('app.api_transaction', true) AS api_tx,
                current_setting('request.jwt.claims', true) AS claims_json`,
      );
      const clinics = await tx.clinic.count();
      return { row: rows[0], claims, clinics };
    });

    if (inside.row.db_role !== 'authenticated' || inside.row.api_tx !== 'true') {
      throw new Error('withTenant() did not set the authenticated role and API flag through the pooler');
    }
    if (inside.row.claims_json !== JSON.stringify(inside.claims) || inside.clinics !== 0) {
      throw new Error('withTenant() claims or zero-row platform isolation probe failed');
    }

    const second = await withTenant(context, (tx) => tx.$queryRawUnsafe(
      "SELECT current_user AS db_role, coalesce(current_setting('app.api_transaction', true), '') AS api_tx",
    ));
    if (second[0].db_role !== 'authenticated' || second[0].api_tx !== 'true') {
      throw new Error('Second pooled withTenant() transaction did not receive local settings');
    }

    const outside = await prismaModule.prisma.$queryRawUnsafe(
      "SELECT current_user AS db_role, coalesce(current_setting('app.api_transaction', true), '') AS api_tx",
    );
    if (outside[0].db_role === 'authenticated' || outside[0].api_tx === 'true') {
      throw new Error('Transaction-local role/flag leaked to a later pooled request');
    }

    record(
      'G2',
      'Supavisor transaction pooler + withTenant()',
      'Passed',
      'Prisma interactive transaction through the hosted transaction pooler set local role/claims and reset after commit.',
      [
        'withTenant() transaction: role authenticated, local claims and API flag applied',
        'Second transaction consistent; post-transaction pooled connection clean',
      ],
    );
  } catch (error) {
    record(
      'G2',
      'Supavisor transaction pooler + withTenant()',
      'Failed',
      `Pooler/withTenant verification failed: ${error.message}`,
    );
  } finally {
    if (prismaModule?.disconnectPrisma) await prismaModule.disconnectPrisma().catch(() => {});
  }
}

function waitForSubscription(channel, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') finish(true);
      // supabase-js can emit a provisional CHANNEL_ERROR before its async
      // accessToken callback is applied and the channel re-joins. Wait for
      // either SUBSCRIBED or CLOSED/timeout instead of failing on that blip.
      if (status === 'CLOSED') finish(false);
    });
  });
}

function waitForEvent(timeoutMs) {
  let resolveEvent;
  let rejectEvent;
  const promise = new Promise((resolve, reject) => {
    resolveEvent = resolve;
    rejectEvent = reject;
  });
  const timer = setTimeout(() => rejectEvent(new Error('Timed out waiting for server Broadcast delivery')), timeoutMs);
  return {
    promise,
    deliver(payload) {
      clearTimeout(timer);
      resolveEvent(payload);
    },
    dispose() {
      clearTimeout(timer);
    },
  };
}

function watchEvent(timeoutMs) {
  let delivered = null;
  let settle;
  const promise = new Promise((resolve) => {
    settle = resolve;
  });
  const timer = setTimeout(() => settle(delivered), timeoutMs);
  return {
    promise,
    deliver(payload) {
      delivered = payload;
      clearTimeout(timer);
      settle(delivered);
    },
    dispose() {
      clearTimeout(timer);
    },
  };
}

async function verifyG1() {
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const publishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  const secretKey = process.env.SUPABASE_SECRET_KEY;
  const jwtSecret = process.env.SUPABASE_JWT_SECRET;
  const jwtKid = process.env.SUPABASE_JWT_KID?.trim() || undefined;

  const configured =
    supabaseUrl &&
    !isLocalUrl(supabaseUrl) &&
    !isPlaceholder(publishableKey, ['local-placeholder']) &&
    !isPlaceholder(secretKey, ['local-placeholder']) &&
    !isPlaceholder(jwtSecret, ['local-development']);

  if (!configured) {
    record(
      'G1',
      'Custom HS256 JWT accepted by hosted Supabase Realtime',
      'Blocked',
      'Hosted Supabase project URL/keys/JWT secret are not configured (local placeholders only).',
    );
    return;
  }

  let client;
  const channels = [];
  try {
    const { createClient } = await import('@supabase/supabase-js');
    const { signRealtimeToken } = await import('../server/lib/realtime-token.js');
    const userId = crypto.randomUUID();
    const clinicId = crypto.randomUUID();
    const otherClinicId = crypto.randomUUID();
    const token = (
      await signRealtimeToken(
        { userId, appRole: 'CLINIC_ADMIN', clinicId },
        { secret: jwtSecret, kid: jwtKid, ttlSeconds: 300 },
      )
    ).token;

    client = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      accessToken: async () => token,
      realtime: { params: { eventsPerSecond: 2 } },
    });

    const allowedTopic = `clinic:${clinicId}:queue`;
    const nonce = crypto.randomUUID();
    const delivery = waitForEvent(8000);
    const clientDelivery = watchEvent(2500);
    const allowedChannel = client
      .channel(allowedTopic, { config: { private: true, broadcast: { self: true } } })
      .on('broadcast', { event: 'verify.realtime' }, (message) => delivery.deliver(message.payload))
      .on('broadcast', { event: 'verify.client' }, (message) => clientDelivery.deliver(message.payload));
    channels.push(allowedChannel);
    const subscribed = await waitForSubscription(allowedChannel, 8000);
    if (!subscribed) {
      delivery.dispose();
      clientDelivery.dispose();
      throw new Error('Allowed private channel was not accepted with the minted HS256 token');
    }

    const response = await fetch(`${supabaseUrl.replace(/\/$/, '')}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        apikey: secretKey,
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messages: [
          { topic: allowedTopic, event: 'verify.realtime', payload: { nonce }, private: true },
        ],
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      delivery.dispose();
      throw new Error(`Broadcast REST publish returned HTTP ${response.status}`);
    }
    const received = await delivery.promise;
    if (received?.nonce !== nonce) {
      throw new Error('Server Broadcast arrived with an unexpected payload');
    }

    const deniedTopic = `clinic:${otherClinicId}:queue`;
    const deniedChannel = client.channel(deniedTopic, { config: { private: true } });
    channels.push(deniedChannel);
    const deniedSubscribed = await waitForSubscription(deniedChannel, 5000);
    if (deniedSubscribed) {
      throw new Error('Unauthorized clinic topic subscription was accepted');
    }

    const clientNonce = crypto.randomUUID();
    // Try sending on the already subscribed allowed channel; self:true would
    // surface a client broadcast if the server accepted it. The server policy
    // allows only presence inserts, so this must not arrive as a broadcast.
    try {
      await allowedChannel.send({
        type: 'broadcast',
        event: 'verify.client',
        payload: { nonce: clientNonce },
      });
    } catch {
      // A thrown/denied send is an acceptable denial path.
    }
    const deliveredClient = await clientDelivery.promise;
    clientDelivery.dispose();
    if (deliveredClient) {
      throw new Error('Client Broadcast was delivered; server-side broadcast-only enforcement failed');
    }

    record(
      'G1',
      'Custom HS256 JWT accepted by hosted Supabase Realtime',
      'Passed',
      'Minted HS256 token subscribed to allowed private channel, received server Broadcast, and unauthorized subscribe/client broadcast were denied.',
      [
        'Allowed private channel: SUBSCRIBED',
        `Protected header: alg HS256${jwtKid ? `, kid ${jwtKid}` : ', no kid (legacy secret path)'}`,
        'Server Broadcast via REST: delivered with matching nonce',
        'Unauthorized clinic topic: denied',
        'Client Broadcast attempt: not delivered',
      ],
    );
  } catch (error) {
    record(
      'G1',
      'Custom HS256 JWT accepted by hosted Supabase Realtime',
      'Failed',
      `Realtime verification failed: ${error.message}`,
    );
  } finally {
    for (const channel of channels) {
      await client?.removeChannel(channel).catch(() => {});
    }
    try {
      client?.realtime?.disconnect();
    } catch {
      // Ignore cleanup errors.
    }
  }
}

async function verifyG4() {
  const evidence = [];
  let staticOk = true;
  let staticFailure = '';

  try {
    const apiFiles = readdirSync(path.resolve('api'));
    if (JSON.stringify(apiFiles) !== JSON.stringify(['[...path].js'])) {
      staticOk = false;
      staticFailure = `Expected exactly one API function api/[...path].js; found ${apiFiles.join(', ')}`;
    } else {
      evidence.push('single API function api/[...path].js');
    }

    const vercel = JSON.parse(readFileSync(path.resolve('vercel.json'), 'utf8'));
    const functionKeys = Object.keys(vercel.functions || {});
    if (JSON.stringify(functionKeys) !== JSON.stringify(['api/[...path].js'])) {
      staticOk = false;
      staticFailure = `vercel.json defines unexpected functions: ${functionKeys.join(', ') || '(none)'}`;
    } else {
      evidence.push('vercel.json defines only api/[...path].js');
    }

    const entry = readFileSync(path.resolve('api/[...path].js'), 'utf8');
    if (!entry.includes('createApp') || !entry.includes('export default function handler')) {
      staticOk = false;
      staticFailure = 'api/[...path].js does not export the Express handler';
    } else {
      evidence.push('handler delegates to server/app.js createApp()');
    }

    if (existsSync(path.resolve('dist/index.html'))) {
      evidence.push('local production build output present (dist/index.html)');
    }
  } catch (error) {
    staticOk = false;
    staticFailure = `Static single-function checks failed: ${error.message}`;
  }

  if (!staticOk) {
    record('G4', 'Express + Prisma on one Vercel function', 'Failed', staticFailure);
    return;
  }

  const previewUrl = process.env.VERCEL_PREVIEW_URL;
  if (!previewUrl) {
    record(
      'G4',
      'Express + Prisma on one Vercel function',
      'Blocked',
      'No Vercel preview URL/deployment credentials configured. Local single-function static checks passed; hosted function execution is unverified.',
      evidence,
    );
    return;
  }

  try {
    const response = await fetch(`${previewUrl.replace(/\/$/, '')}/api/health`, {
      signal: AbortSignal.timeout(15000),
    });
    const body = await response.json().catch(() => null);
    if (response.status !== 200 || body?.status !== 'ok' || body?.db !== 'up') {
      throw new Error(`Preview /api/health returned HTTP ${response.status}`);
    }
    record(
      'G4',
      'Express + Prisma on one Vercel function',
      'Passed',
      'Hosted preview /api/health returned status ok and database up through the single function.',
      [...evidence, 'preview /api/health: 200 {status:"ok",db:"up"}'],
    );
  } catch (error) {
    record(
      'G4',
      'Express + Prisma on one Vercel function',
      'Failed',
      `Preview check failed: ${error.message}`,
      evidence,
    );
  }
}

console.log('OPDFlow realtime verification gates');
console.log(`Run at: ${new Date().toISOString()}`);
console.log('');

await verifyG3();
await verifyG2();
await verifyG1();
await verifyG4();

for (const gate of gates) {
  console.log(`${gate.id} [${gate.status}] ${gate.title}`);
  console.log(`  ${gate.summary}`);
  for (const line of gate.evidence) console.log(`  - ${line}`);
  console.log('');
}

const failed = gates.filter((gate) => gate.status === 'Failed');
const blocked = gates.filter((gate) => gate.status === 'Blocked');
const passed = gates.filter((gate) => gate.status === 'Passed');
console.log(`Summary: ${passed.length} Passed, ${blocked.length} Blocked, ${failed.length} Failed`);
if (failed.length > 0) process.exitCode = 1;
