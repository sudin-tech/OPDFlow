# Implementation Status

Last updated: 2026-12-20

## Current state

- **Phase 0 — Discovery, architecture, planning, tooling: Complete** (pending final commit/push).
- **Phase 1 — Full-stack project foundation: Not started** (in progress next).
- Application code: none yet. This is intentional for the Phase 0 boundary.
- Repository: `E:\opd`, branch `main`, remote `origin` = `https://github.com/sudin-tech/OPDFlow.git` (owner-initialized). No commits before Phase 0 commit.

## Completed in Phase 0

- [x] Environment discovery (Node 24.22.1, npm 11.19.1, git 2.48.1, Python 3.12.1, Chrome available; Docker installed but daemon not running; PostgreSQL 17 on 5432 and 18 on 5433 running locally; `E:\opd` initially empty).
- [x] Architecture decisions recorded (`docs/DECISIONS.md`): JavaScript-only Vite/React + Express single function, Prisma, Supabase PostgreSQL + Realtime, Better Auth, R2, Vercel.
- [x] Design contract authored (`DESIGN.md`) and contributor rules (`AGENTS.md`).
- [x] Full docs set created under `docs/`.
- [x] Design skills installed:
  - Hallmark 2.0.0 (MIT), `nutlope/hallmark`, commit `04977e15f3dfd6ee4b74c887dac3eb52665d6c92` → `C:\Users\DELL\.agents\skills\hallmark`
  - Unmistakable 1.2.1 (MIT), `AntonioCardenas/unmistakable`, commit `c65eddbd81bc7611fcc1fbe555d81769d9fd69bb` → `C:\Users\DELL\.agents\skills\unmistakable`
  - agent-design-skill 2.1.2 (Apache-2.0), npm package from `TudeOrangBiasa/design-skill` → `C:\Users\DELL\.agents\skills\design-skill`
- [x] awesome-design-md curated subset vendored (MIT, commit `f263c872e7ca1d41581cfee762df0017ce9018cc`) under `docs/design-references/awesome-design-md/`; provenance in `docs/DESIGN_REFERENCES.md`.
- [x] `.env.example`, `.gitignore` added.
- [x] Skill availability confirmed by the harness (hallmark, unmistakable, design-skill listed).

## Phase 1 checklist (next)

- [ ] `package.json` scripts, install dependencies, lockfile committed.
- [ ] Vite React JS app + Tailwind v4 token entry + lint/test/Playwright configs.
- [ ] Express app, local server, `api/[...path].js`, health endpoint, error handling, env config.
- [ ] Prisma schema + `prisma.config.mjs` + initial migration + raw SQL migration (grants, RLS, publication, exclusion constraint, `app.can_access_topic`).
- [ ] Local test harness (G3: Supabase CLI or PG17 + auth shim).
- [ ] Better Auth configuration, `/api/auth/*`, `/api/me` minimal, seed/bootstrap, `/api/realtime/token`.
- [ ] `verify:realtime` gate script and docs.
- [ ] Tests as listed in `docs/ROADMAP.md` Phase 1.
- [ ] Gate results G1–G4 recorded below.
- [ ] Commit `chore: establish full-stack project foundation`.

## Verification gates

| Gate | Requirement | Status | Evidence / blocker |
|---|---|---|---|
| **G1** | Custom HS256 JWT accepted by target Supabase Realtime (private channel subscribe + broadcast + denial checks) | **Blocked** | Needs Phase 1 code and hosted Supabase credentials in local `.env` (not yet provided). Legacy HS256 JWT secret must exist; if only asymmetric signing keys exist, stop and report |
| **G2** | Prisma interactive transaction through Supavisor pooler with `SET LOCAL ROLE authenticated` + local claims works reliably | **Blocked** | Needs hosted `DATABASE_URL`/`DIRECT_URL` and Phase 1 `withTenant` implementation |
| **G3** | Local migrations + RLS tests run with Docker Supabase stack or plain PostgreSQL 17 + `auth` shim | **Blocked** | Docker daemon not running; local PG17 on 5432 exists but password/test-db setup not yet verified. Plan: build PG17 + auth shim/pg container setup in Phase 1 |
| **G4** | Express + Prisma bundles and runs as single Vercel function (`api/[...path].js`) | **Blocked** | Needs Phase 1 implementation and Vercel preview or local build verification; Vercel credentials/connection not checked |

No realtime feature may be declared working until G1 and G2 are Passed or an owner-approved fallback is documented in `docs/REALTIME.md`/`docs/DECISIONS.md`.

## Environment and credentials status

- `.env` local: does not exist yet. `.env.example` lists every variable. Owner is expected to create a Supabase project `opdflow` (Mumbai `ap-south-1` or Singapore `ap-southeast-1`), put credentials in `.env` only, and never paste secrets into chat.
- Hosted Supabase: not yet verified.
- R2 bucket/credentials: not yet created/verified.
- Vercel: not yet linked/verified.
- Docker: installed, daemon not running (as of discovery).

## Known limitations / risks carried forward

- No production email delivery (development outbox only).
- No virus scanning for documents.
- Hosted production rate limits need platform/shared controls; local limiter only for dev.
- No MFA/SSO/patient portal expansion in MVP.
- Nepal legal review and provider DPAs are tasks before real patient use (see `docs/COMPLIANCE.md`).
- Vercel Hobby limits and Supabase free-tier pause/limits must be verified before relying on them; commercial use needs appropriate plans.
- Tooling quirk: `npx skills add` clone failed via default HTTP/2 with connection reset; shallow HTTP/1.1 clone + manual placement succeeded. `TudeOrangBiasa/design-skill` master contains package 2.1.1; npm `agent-design-skill@2.1.2` was installed manually as v2.1.2.

## Next actions

1. Commit Phase 0 docs and tooling as `chore: establish project architecture and planning`; push if owner confirms/channel available.
2. Begin Phase 1 foundation (toolchain, schema, migrations, auth, gates).
3. Owner creates Supabase project and fills `.env` (see `docs/SUPABASE_SETUP.md`); do not share secrets in chat.
4. Run `npm run verify:realtime` and report G1–G4 before Phase 2.
