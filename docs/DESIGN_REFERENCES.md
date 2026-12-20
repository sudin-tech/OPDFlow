# Design References and Tooling Provenance

Phase 0 installed three agent design skills and vendored a curated reference library from a fourth project. This file records provenance, licences, and the rules for using them. `DESIGN.md` at the repository root is always authoritative.

## 1. Installed skills

| Skill | Source | Version | Licence | Commit/package | Location |
|---|---|---|---|---|---|
| Hallmark | `https://github.com/nutlope/hallmark` | 2.0.0 | MIT | commit `04977e15f3dfd6ee4b74c887dac3eb52665d6c92` | `C:\Users\DELL\.agents\skills\hallmark` (`SKILL.md`, `references/`, `scripts/`, `agents/`, `LICENSE`) |
| Unmistakable | `https://github.com/AntonioCardenas/unmistakable` | 1.2.1 | MIT | commit `c65eddbd81bc7611fcc1fbe555d81769d9fd69bb` | `C:\Users\DELL\.agents\skills\unmistakable` (`SKILL.md`, `references/`, `scripts/`, `assets/`, `LICENSE`, `README.md`, `DESIGN.md`) |
| agent-design-skill v2 | npm `agent-design-skill` from `https://github.com/TudeOrangBiasa/design-skill` | 2.1.2 | Apache-2.0 | npm tarball `agent-design-skill-2.1.2.tgz` (repository master at clone time showed 2.1.1; npm 2.1.2 used) | `C:\Users\DELL\.agents\skills\design-skill` (`SKILL.md`, `scripts/`, `reference/`, `plugins/`, `GUIDE.md`, `LICENSE`, `NOTICE.md`) |

Installation note: the `skills` CLI's git clone failed with `RPC failed; curl 56 ... Connection was reset` on default transport. Shallow clones with `git -c http.version=HTTP/1.1 clone --depth 1` succeeded and skill directories were placed into the existing global skills root alongside the pre-existing skills. The harness subsequently listed `hallmark`, `unmistakable`, and `design-skill` as available skills. Restart the agent if a skill does not appear in a session.

### Usage policy

**Precedence:** user brief → root `DESIGN.md` → skill gates/scanners as advisory floor → vendored reference library.

- **Allowed:** run scanners/detectors/audits against our UI as additional verification; use findings to catch contrast, overflow, generic layout, a11y, and honesty issues. Resolve P0/P1 findings or record a reasoned waiver.
- **Prohibited:** running commands that write or replace root `DESIGN.md` (Unmistakable `init`/`system`/`document`; agent-design-skill `shape`/`craft --document`; Hallmark theme dealing). Do not adopt default palettes, fonts, or theme directions from any skill.
- **Recorded conflict:** Unmistakable and agent-design-skill discourage Inter as a training-data default; OPDFlow deliberately pins Inter for UI and DM Sans for display in `DESIGN.md`. This is waived, not a defect.
- **Recorded conflict:** agent-design-skill prefers a grilling/interview planning mode; OPDFlow already has an approved architecture and uses skills only for validation. Do not re-interview the owner per screen.
- **Dependency note:** Hallmark's browser check (`sloplint --render`) uses `puppeteer-core`; it is optional tooling and must not become a runtime dependency of OPDFlow. Unmistakable's scanner uses Python 3.8+ standard library (Python 3.12.1 is available locally). agent-design-skill's detector uses Node 18+ (Node 24 is available locally).

## 2. Vendored reference library: awesome-design-md

- **Source:** `https://github.com/VoltAgent/awesome-design-md`
- **Licence:** MIT (upstream `LICENSE` copied alongside).
- **Commit vendored:** `f263c872e7ca1d41581cfee762df0017ce9018cc` (shallow clone of `main`).
- **Location:** `docs/design-references/awesome-design-md/`
- **What it is:** a collection of `DESIGN.md` files extracted from public brand websites, used as study references for how design systems are documented. **It is not an agent skill** (no `SKILL.md`), so it was vendored as reference material rather than installed as a skill.
- **Vendored subset (12 brands):** `linear.app`, `stripe`, `raycast`, `supabase`, `notion`, `vercel`, `prisma`, `cal`, `wise`, `ramp`, `mercury`, `retool` (each folder contains the upstream `DESIGN.md` and `README.md`). Excluded: the remaining ~122 brand folders, site/app assets, and upstream repository tooling.
- **Approximate size:** 0.36 MB.

### Usage policy for references

1. Reference only. Never copy a brand's palette, typefaces, logo, copy, layout, or identity into OPDFlow.
2. Use them to study structure and documentation quality (tokens, states, accessibility notes), not as visual directions. OPDFlow's teal clinical palette and Flow Rail are fixed in root `DESIGN.md`.
3. If a future contributor wants to vendor the full catalogue, treat it as a separate documentation change and keep licence/provenance updated; do not let reference material override `DESIGN.md`.
