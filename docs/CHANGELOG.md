# Changelog

All notable changes to OPDFlow are recorded here. The project follows phase-based releases during the academic build and Conventional Commits in git.

## [Unreleased]

### Planned
- Phase 1 foundation: toolchain, Express/Vercel API function skeleton, Prisma schema and migrations, RLS, Better Auth, realtime token endpoint, local test harness, gates G1–G4.

## [0.1.0-phase0] — 2026-12-20

### Added
- Project architecture and contributor guide: `AGENTS.md`, `DESIGN.md`, `README.md`.
- Specification, architecture, realtime design of record, database design, database migration guide, Supabase setup, Vercel deployment, storage, API design, security, compliance notes, roadmap, decisions, testing strategy, implementation status, and changelog under `docs/`.
- `.env.example` documenting every environment variable and `.gitignore` protecting secrets, dependencies, build output, and local data.
- Phase 0 tooling:
  - Hallmark 2.0.0 installed globally under `~/.agents/skills/hallmark`.
  - Unmistakable 1.2.1 installed globally under `~/.agents/skills/unmistakable`.
  - agent-design-skill 2.1.2 installed globally under `~/.agents/skills/design-skill`.
  - Curated 12-brand subset of `VoltAgent/awesome-design-md` vendored under `docs/design-references/awesome-design-md/` with provenance in `docs/DESIGN_REFERENCES.md`.

### Decisions
- JavaScript-only stack with Vite/React, Express single Vercel function, Prisma ORM, Supabase PostgreSQL + Realtime, Better Auth, and Cloudflare R2.
- Supabase Realtime design: private channels, server-minted 5-minute HS256 JWT, RLS on `realtime.messages` via `app.can_access_topic`, limited Postgres Changes publication, allowlisted non-PHI payload envelope, transactional `realtime_events` + post-commit Broadcast REST publish, admin drain with no worker/cron.
- Full multi-clinic console in MVP with server-resolved active clinic and a Super Admin constrained to aggregate/metadata-only platform access.
- Design system fixed on teal palette, Inter + DM Sans, Flow Rail signature, light-first with dark display surface only; external design skills used as advisory floor/auditors with `DESIGN.md` authoritative.

### Security
- `.env` excluded from git; no secrets or credentials present in the repository.
- Compliance documentation explicitly avoids compliance/certification claims.
