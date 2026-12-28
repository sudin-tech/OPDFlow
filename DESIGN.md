# DESIGN.md — OPDFlow Design Contract

This document is the canonical visual and interaction contract for OPDFlow. It applies to every surface: public landing, authentication, the clinic app, the waiting-room display, documents, charts, and the platform console. External design skills do not override this document; see section 17.

Design intent in one line: **a calm, precise clinical operations instrument — dense enough for a working OPD, quiet enough to trust with a patient's day, with one unmistakable idea, the Flow Rail.**

OPDFlow is not a lifestyle brand, a fintech landing page, or a generic admin template. It is used by receptionists under time pressure, doctors between patients, lab staff handling orders, clinic owners reviewing the day, and platform operators onboarding clinics. Every visual decision serves clarity, speed, and trust.

## 1. Design principles

1. **Work opens into work.** App surfaces begin with the task, not a welcome banner or a hero. A doctor lands on today's list; a receptionist lands on check-in and the queue.
2. **One idea per screen.** Every screen has one dominant job and one signature visual anchor, normally the Flow Rail or a single structured data region. Nothing competes with it.
3. **Real state, visibly.** Status is always text plus shape or token colour; never colour alone. Empty, loading, error, pending, and success are designed states, not afterthoughts.
4. **Calm density.** Clinical operations need many rows and facts. Use precise spacing, tabular numerals, hairline borders, and surface steps instead of heavy cards, shadows, and decoration.
5. **Honest surfaces.** No gradients, glass, neon, or fabricated proof. No invented metrics anywhere, including sample dashboards and landing pages.
6. **Reachable on a clinic PC and a phone.** Primary flows work at 1440×900, 1280×800, tablet, and 390×844. Touch targets are at least 44×44 px. Nothing essential is hover-only.
7. **Light first, dark display only.** The app ships in light theme. The only dark surface in the MVP is the waiting-room display. A full dark app theme and custom clinic themes are deferred.
8. **Branding is restrained.** Clinics may set a logo and display name only. Palette, type, spacing, and layout do not change per clinic.

## 2. Visual language

The reference world is the outpatient flow itself: a token number moving from arrival to triage to consultation to pharmacy or lab, and the clinic day moving through time. The visual motifs that come from that world:

- **Flow Rail** — a thin horizontal or vertical rail with ordered nodes representing a patient's place in the OPD journey (Registered → Waiting → Called → In consultation → Done, with branches for Lab and Follow-up). It is the signature element.
- **Token numerals** — large, tabular numerals used for queue tokens on screens and displays.
- **Time rules** — fine 1px rules that separate schedule blocks, like ruled clinic registers. They are quiet and functional.
- **Clinical status chips** — compact text chips with a leading marker, never decorative pills.

Do not introduce unrelated illustration styles, stock art, emoji iconography, neon/tech-cyan gradients, frosted cards, floating orbs, or a second signature device.

## 3. Colour tokens

All colours come from these tokens. Components and pages must reference tokens (CSS custom properties / Tailwind `@theme` utilities), never raw hex values. There is no dark app palette in the MVP; the display surface uses its own declared dark token set.

### 3.1 Light app and public surfaces

| Token | Value | Use |
|---|---|---|
| `--color-brand-600` | `#0D9488` | Non-text brand accents, focus rings, icons, Flow Rail active node |
| `--color-brand-700` | `#0F766E` | Primary button fills (white text, AA), emphasis on small brand text, links |
| `--color-brand-800` | `#115E59` | Hover/pressed primary, hover on brand text and links |
| `--color-brand-100` | `#CCFBF1` | Selected nav background, subtle brand fills, rail completed track |
| `--color-bg` | `#F8FAFC` | App and public page background (Clinical White, 60%) |
| `--color-surface` | `#FFFFFF` | Cards, panels, tables, inputs, modals |
| `--color-surface-muted` | `#F1F5F9` | Table headers, secondary bands, disabled fields, sidebars |
| `--color-text` | `#0F172A` | Primary text, headings, token numerals (Midnight Navy, 30%) |
| `--color-text-muted` | `#64748B` | Secondary text, labels, metadata, placeholders |
| `--color-text-subtle` | `#94A3B8` | Disabled text, decorative separators text, tertiary hints (not body copy) |
| `--color-border` | `#E2E8F0` | Hairline borders, dividers, table rules, input borders |
| `--color-success` | `#15803D` | Completed, paid, active, present (paired with text/icon) |
| `--color-warning` | `#D97706` | Waiting long, pending confirmation, attention needed |
| `--color-danger` | `#DC2626` | Errors, destructive actions, emergency priority, suspended state |
| `--color-info` | `#2563EB` | Informational, in-progress, scheduled status |
| `--color-display` | `#0F172A` | Waiting-room display background and brand dark surfaces |

### 3.2 Tints and states

Tints are derived only from the semantic tokens and used at low strength for backgrounds: success tint `#DCFCE7`, warning tint `#FEF3C7`, danger tint `#FEE2E2`, info tint `#DBEAFE`, neutral hover `#F1F5F9`, active/pressed brand tint `#CCFBF1`. Text on tints remains `#0F172A` or the darker semantic shade (`#15803D`, `#B45309`, `#B91C1C`, `#1D4ED8`) to meet contrast. Do not introduce additional hues.

### 3.3 Waiting-room display surface

The display is the only dark surface in the MVP. Declared tokens: background Midnight Navy `#0F172A`, raised panel `#14213A`, primary text Clinical White `#F8FAFC`, secondary text `#CBD5E1`, accent Medical Teal `#0D9488` (used sparsely for the current token and active rail), warning `#FCD34D`, danger `#FCA5A5`. Token numerals are very large and tabular; no patient names ever appear on the public display. Layout is designed for 16:9 TVs at 1920×1080 and remains legible at 1280×720.

### 3.4 Colour rules

- Never use Tailwind default indigo/violet/purple as accent, never gradients on text, buttons, cards, or backgrounds, never coloured glow shadows.
- Primary buttons are solid `brand-700` (`#0F766E`) with white text to meet AA; hover/pressed `brand-800` (`#115E59`). `brand-600` (`#0D9488`) is the brand accent for non-text marks, focus rings, and rails; small text/links use `brand-700` and hover to `brand-800`. Secondary buttons are white with a `1px` border and `text`; ghost buttons use text/brand with hover tint.
- Emergency priority uses danger tokens plus the text "Emergency"; High uses warning plus "High"; Normal uses neutral/info plus "Normal". Priority is never signalled by colour alone.
- Chart series use a fixed token sequence: brand-600, info, warning, success, brand-700, text-muted. Patterns/labels or direct labels accompany series so identity is not colour-only.
- Text contrast: body text is `#0F172A` on white or `#F8FAFC`; muted text `#64748B` is for secondary copy on white or `#F8FAFC` (not on dark display). `#94A3B8` is not used for essential copy. Minimum contrast is WCAG 2.2 AA (4.5:1 normal text, 3:1 large text and UI boundaries).

## 4. Typography

| Role | Family | Tokens |
|---|---|---|
| UI and body | **Inter** (self-hosted or `@fontsource/inter`, weights 400/500/600/700) | `--font-ui` |
| Wordmark and display headings | **Manrope** (weights 600/700, `@fontsource/manrope`) | `--font-display` |
| Data numerals | Inter with `font-variant-numeric: tabular-nums` | utility `.tabular` |

Only these two families ship. Do not add a third typeface or a monospace family. Inter is a deliberate decision recorded in `docs/DECISIONS.md`; external skills that flag it as a default do not override this contract.

### 4.1 Scale

| Token | Size / line-height | Weight | Use |
|---|---|---|---|
| `display-lg` | 48 / 56 px (mobile 36/44) | Manrope 700 | Landing hero only |
| `display-sm` | 32 / 40 px | Manrope 700 | Page titles on public/display surfaces |
| `title` | 24 / 32 px | Inter 600 | App page titles, modal titles |
| `section` | 18 / 28 px | Inter 600 | Section headers, card titles |
| `body` | 15 / 24 px | Inter 400 | Default UI text |
| `body-sm` | 13 / 20 px | Inter 400 | Metadata, helper text, table cells |
| `label` | 12 / 16 px | Inter 600 | Form labels, table headers, compact chips (sentence case, not tracked caps) |
| `token-xl` | 72–160 px depending on surface | Inter 700, tabular | Queue token numerals |
| `mono-data` | inherits | Inter, tabular | Tokens, times, counts, currency, IDs in tables |

Rules:

- No more than three body-level size steps on one screen (15, 13, 12). Display sizes are reserved for public hero/page title and the waiting-room token numerals.
- Body measure on public pages is 60–72 characters; in-app text wraps naturally within panels.
- Numerals in tokens, queue positions, wait times, timestamps, prices, and table columns are tabular.
- Headings start sections directly. No eyebrow labels above headings, no tracked-capital kicker labels, no decorative numbering such as "01 — Queue" outside the Flow Rail, and no one italic word inside a heading.
- The wordmark "OPDFlow" uses the outlined Manrope 700 logo lockup at `-0.04em` tracking, paired with the medical-plus S-curve symbol; never set the wordmark in Inter italics or with a gradient.

## 5. Spacing, layout, and radii

- Base spacing unit is 4 px. Use the 4, 8, 12, 16, 20, 24, 32, 40, 48, 64 px scale. No arbitrary margins to "make it fit".
- Container widths: public content max 1200 px centred; app content max 1440 px with 24 px desktop gutters (16 px mobile); reading content 680–760 px.
- App shell: desktop sidebar 248 px with clinic switcher at the top and icon+label navigation; compact rail below 1024 px; mobile top bar with a 44 px menu button opening a sheet. Top bar height 56 px. Page header holds title, context (clinic, date), and at most two primary actions; it is not a marketing hero.
- Grids use `minmax(0, 1fr)` for media-bearing columns and `min-width: 0` on flex/grid children so tables and charts do not force overflow. `overflow-x: clip` on `html` and `body`; never `hidden` on the root.
- Radii tokens: `--radius-sm: 4px` (inputs, chips, small controls), `--radius-md: 6px` (buttons, nav items, table wrappers), `--radius-lg: 8px` (cards, panels, dialogs on compact screens), `--radius-xl: 12px` (large dialogs, display panels, landing feature panels). Do not use `rounded-full` except avatars, status dots, and count badges.
- Elevation: resting surfaces have no shadow; depth is `1px solid var(--color-border)` plus surface tint. Only floating layers (popover, dropdown, dialog, toast, mobile sheet) use `--shadow-overlay: 0 12px 32px rgba(15, 23, 42, 0.12), 0 2px 6px rgba(15, 23, 42, 0.06)`. No stacked card shadows.

## 6. The Flow Rail

The Flow Rail is OPDFlow's one signature visual element and the only structural motif that may appear across public, app, and display surfaces.

- **What it is:** a single 2 px rail with ordered nodes at fixed spacing. Completed segments use `brand-600`; the current node is a filled ring with a soft `brand-100` halo (a 1px border/tint, not a glow); upcoming nodes are hollow with `border` colour. Labels sit under or beside nodes in 12 px Inter 500/600.
- **Where it appears:**
  - Public landing: a compact, real illustration of the OPD day as the hero's primary visual (no fake statistics or screenshots of invented dashboards).
  - Queue and patient detail: the patient journey with timestamps for arrived, waiting, called, in consultation, completed, plus Lab branch when ordered.
  - Appointment and consultation headers: a slim progress strip for the current stage.
  - Waiting-room display: a large, legible current-stage indicator above the token number.
  - Auth screens and footer: a minimal 3-node brand mark only.
- **What it must not become:** a decorative progress bar that shows invented progress, a second navigation system, or an animated loop. Nodes represent real states derived from the database; if state is unknown, show the last confirmed step and a neutral pending indicator.
- **Behaviour:** state transitions animate the active node/segment with a 180 ms transform/opacity change and respect reduced motion. Completed and current stages are distinguishable without colour (filled vs ring shape and label text).
- **Accessibility:** implement as an ordered list with accessible labels (for example "Stage 3 of 5: In consultation, started 10:42"), not just a visual SVG.

## 7. Component standards

### 7.1 Buttons and links

- Variants: primary (solid brand), secondary (bordered white), ghost (transparent), danger (solid danger for destructive confirmation only), link. Sizes: sm 32 px height, md 40 px, lg 44 px (primary mobile action always ≥44 px). Minimum touch target 44×44 px including padding.
- Every button has a visible hover, active, focus-visible, loading (spinner plus unchanged label or explicit progress verb), and disabled state. Destructive actions require an explicit confirmation naming the object and consequence.
- Icon-only buttons carry `aria-label` and tooltips; icons are 16/20 px from Lucide only, stroke 1.75–2 px, using `currentColor`.
- Links look like links and navigate to real routes. No `href="#"` and no button that does nothing.

### 7.2 Forms

- Labels above inputs, sentence case. Required fields marked in text, not only an asterisk. Helper text explains format (for example "10-digit mobile number"). Errors are placed under the field in danger colour with text, connected by `aria-describedby`, and focus moves to the first error on submit. The form-level error summarises when needed.
- Inputs: 40 px height (44 px on mobile), 1px border, 4 px radius, white surface, focus ring 2 px brand-600 with 2 px offset. Selects use the same styling; do not hide native semantics without a fully keyboard-accessible replacement.
- Multi-step flows (clinic onboarding, patient registration) use the Flow Rail as a step indicator and keep each step to one topic. Preserve entered values when moving back. Do not lose data on refresh without warning.

### 7.3 Tables and lists

- Tables are the primary dense view for queues, appointments, staff, and records. Header row uses `surface-muted` and 12 px Inter 600 labels. Row height 44–52 px. Hairline separators `border`. Row actions are inline buttons or a clearly labelled menu. Horizontal overflow is contained in a labelled scroll region, never the page body.
- On mobile, switch to stacked list rows with the same priority of information (name, token/status, time, primary action), not a squeezed desktop table.
- Queue rows show token, patient name (app-only; never in realtime events), priority label, wait time, assigned doctor if any, and stage. The row is keyboard activatable.

### 7.4 Dialogs, sheets, menus, toasts

- Use Radix primitives or shadcn-style components built on Radix. Dialogs trap focus, close on Escape, restore focus, and label themselves with a title. Mobile uses a bottom sheet for navigation and clinic switching.
- Menus and popovers use `--shadow-overlay`, 8 px radius, and keyboard navigation.
- Toasts confirm completed actions and errors; they never carry PHI beyond what the user just acted on and never serve as the only place an error is shown in a form.

### 7.5 Status and priority chips

- A chip is text with a 6 px marker or icon, 4 px radius, 12 px Inter 600 text, and a semantic tint. Examples: "Waiting 14 min", "In consultation", "Emergency", "High", "Confirmed", "No-show".
- Never show a chip for decoration or use an unlabelled coloured dot as the only indicator.

### 7.6 Empty, loading, error states

- **Loading:** skeletons that match the final layout for lists/cards; inline spinners for actions. Do not show a full-page spinner for section loads.
- **Empty:** state the fact, its cause if known, and the next action. Example: "No patients in the queue yet. Check in an appointment or add a walk-in to assign the first token." Never show a zero-filled chart as if it were data; for analytics, explain the minimum data needed.
- **Error:** plain description of what failed, what was preserved, and a retry action. Distinguish validation errors from connectivity and permission errors.
- **Offline/reconnecting:** a persistent but quiet status strip (Live / Reconnecting / Offline) with polling active while disconnected. Actions that cannot be completed offline are disabled with an explanation; do not pretend they succeeded.

### 7.7 Avatars and identity

- Initials avatars only (no stock photos, no generated faces), 28–36 px, neutral brand tint. Patient identity always includes the clinic patient code where two patients could share a name.

## 8. Surface-specific direction

### 8.1 Public landing page

- Mode: Persuade. One committed idea, teal-on-paper clinical clarity, with the Flow Rail as the hero's working diagram of a patient's OPD journey, not a decorative underline.
- First viewport at 1280×800 and 390×844 must show the wordmark/header, headline, one-sentence value proposition, primary action ("Open OPDFlow" / "Sign in"), and the Flow Rail illustration with real label text. No scroll required to understand the product.
- A 50/50 split hero with a fake dashboard screenshot, invented customer logos, testimonial cards, star ratings, "Trusted by" strips, or feature-tile grids is prohibited. Product explanation uses actual capabilities (queue, allocation, records, documents, analytics) presented as a structured specification/benefit list, plus one honest note that OPDFlow is currently an academic project with commercial intent if shown publicly.
- No email capture that goes nowhere. Calls to action go to the real sign-in route or an existing walkthrough route.

### 8.2 Authentication

- Centred card (max 400 px) on `#F8FAFC`, small brand mark, one clear task per page (sign in, accept invitation, reset), no marketing copy inside the card. Errors appear inline and rate limits are explained in plain language. Invitation acceptance shows the clinic name and role before the user commits.

### 8.3 App shell and navigation

- Sidebar: clinic switcher at top (clinic name, onboarding/suspended indicator when relevant, chevron), then role-appropriate navigation with one active item in `brand-100` with a 2 px brand rail at the left edge. Bottom section: user summary and sign out.
- Top bar: current page context/breadcrumb, date/time context where useful, realtime status chip, and global "Add patient" or equivalent primary action appropriate to role. No dead search field; if search is added, it must search real scoped records.
- Clinic switcher: lists only memberships the user holds, shows role, supports keyboard, and calls the server to persist the active clinic before data refetches and realtime resubscribes. Switching must show a clear loading state and must never show the previous clinic's data under the new clinic name.
- Super Admin has a distinct `/platform` shell (same tokens, different navigation) and no clinical patient navigation. Platform pages never embed patient records.

### 8.4 Queue and reception

- The queue board is the operational centre: a header with clinic day, counts derived from actual entries (waiting, in consultation, completed, skipped), and one primary "Add walk-in" or "Check in" action. The queue list is ordered by effective score (with a visible manual-override control that requires a reason).
- Each row shows effective priority, wait time updated from `enqueuedAt`, assigned doctor, and next valid action (Call, Start, Skip, Re-enter, Complete). Actions are transactional; on conflict (someone else acted first) the row refreshes with an explanatory message rather than failing silently.
- The Flow Rail on a patient row/detail shows real timestamps only.

### 8.5 Doctor and consultation

- Doctor home is today's schedule and assigned queue, not a stat-card wall. A consultation workspace has patient context (identity, code, age, priority, token), the Flow Rail, structured notes, vitals, diagnosis, prescription items, lab orders, and documents, saved with explicit pending/saved/error states.
- Clinical free text is never sent through realtime payloads; other open tabs refresh via API invalidation using ID/version-only events.
- Critical fields (allergies) are shown prominently as plain text, not hidden in a tooltip.

### 8.6 Waiting-room display

- Full-screen dark display, no interactive controls visible to patients. Shows clinic name/logo, current token being served and room/doctor display label (no patient name), up to five upcoming tokens, and a clear clock in clinic local time. Optional voice calling is out of MVP scope unless added explicitly with consent and accessibility considerations.
- Must remain useful without realtime connectivity: show a connection indicator and refresh via polling. Never show stale data as current without a timestamp.

### 8.7 Documents and lab

- Document lists show type, date, uploader, and state, never raw storage keys. Upload uses a clear picker/drop zone with size/type guidance, progress, and server confirmation. Share actions show expiry and access limits and produce a one-time copyable link; the link is never placed in browser history by the app and tokens are never logged.
- Lab lists show order, patient (app only), test, priority, status, and ordered time, with transitions recorded through the API.

### 8.8 Analytics and forecasting

- Analytics are computed from real records in the selected clinic and date range. Every chart shows its date range, sample size (for example, "Based on 184 completed consultations"), and empty/insufficient-data states. No default sample metrics on fresh clinics.
- Charts are hand-built accessible SVG with direct labels, tabular summaries, legends where more than one series, and an accessible table equivalent. Avoid 3D, gradients, animated chart drawing, and decorative sparklines.
- Forecasts use Holt/SES only with at least 14 days of data and are labelled "Projection" with the method and data window. No confidence theatre or precise single-number predictions presented as fact.

### 8.9 Platform console

- `/platform` speaks the same visual language with an operational tone: clinic list (name, locale, status, onboarding step, created), create-clinic wizard, clinic detail with suspend/reactivate and aggregate-only metrics (counts of active memberships, appointments, queue entries per period — never patient-level rows), and platform audit log.
- Suspension is a serious action: confirmation dialog explains exactly what will stop working and requires typing the clinic name or an explicit checkbox; the resulting state is visible in the list and detail.

## 9. Motion

- Use Motion (`motion` package) only where motion explains a change: dialog/sheet entry, toast entry/exit, Flow Rail active step change, list item insertion highlight, and navigation state. Durations: fast 120 ms (hover/press feedback), base 180 ms (popovers, chips, step transitions), slow 240 ms (dialogs, sheets). Easing: standard `cubic-bezier(0.2, 0, 0, 1)`; exit `cubic-bezier(0.4, 0, 1, 1)`.
- Animate only `transform` and `opacity` (and small colour token transitions for hover/focus). Never animate `width`, `height`, `top`, or `left`; never use `transition: all`.
- No idle animation loops, glowing pulses, marquees, parallax, or count-up numbers that obscure real values.
- `prefers-reduced-motion: reduce` removes transforms and reduces durations to near zero while preserving state visibility.
- Content must render and be operable without animation and with JavaScript-driven motion disabled.

## 10. Iconography and micrographics

- One icon family: **Lucide** via `lucide-react`, stroke width 1.75 or 2 consistently per context, sizes 16/20/24 px only, colour via `currentColor`. No emoji as icons, no mixed icon packs, no custom stock illustrations.
- The Flow Rail, token badge, status marker, and chart primitives are the allowed custom micrographics; they must use tokens and match the stroke language.
- Logos: OPDFlow uses the medical-plus symbol split by a smooth S-shaped negative-space curve, paired with the Manrope 700 wordmark (upper plus + "OPD" in Midnight Navy `#0F172A`, lower plus + "Flow" in Medical Teal `#0D9488`; dark variant swaps navy for Clinical White). Use the `Logo` component from `src/components/ui/Logo.jsx` (`size`, `variant`, `className`, `iconOnly`; variants `light`, `dark`, `monochrome`). Production assets live in `public/`: `logo.svg`, `logo-icon.svg`, `logo-dark.svg`, `logo-monochrome.svg`, `favicon.svg`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`. Clinic logos are uploaded images with a neutral fallback showing initials; never invent clinic logos in demo data beyond clearly synthetic placeholder marks.

## 11. Copy and content

- Plain, specific, calm. Buttons name their action ("Check in", "Save consultation", "Send invitation", "Suspend clinic"), not "Submit" or "Get started" where a concrete verb exists.
- Use the product's domain vocabulary consistently: patient, appointment, walk-in, token, queue, priority, doctor, consultation, prescription, lab order, document, clinic, membership. Nepali context in formats (NPR, +977 phone, Asia/Kathmandu time, Devanagari names where appropriate) and demo data must be clearly labelled demo.
- No filler words ("seamless", "supercharge", "elevate", "revolutionise", "unlock"), no exclamation marks in UI chrome, no fake urgency, no emoji. No em dashes in interface copy; use full stops or commas.
- Errors name the problem and the recovery ("That token has already been called. Refresh the queue to see the latest state."). Permission errors explain which role can do the action without leaking other tenants' data.
- Dates: `20 Dec 2026` and `10:42` in the clinic timezone; relative times only for waiting durations with the absolute time available (tooltip/label). Use 12-hour or 24-hour consistently per locale; default `h:mm AM/PM` with a space and no lowercase am/pm styling tricks.

## 12. Accessibility

- WCAG 2.2 AA as the working target. Semantic landmarks (`header`, `nav`, `main`, `aside`, `footer`), one `h1` per page, logical heading order. Skip link to main content in the app shell and public pages.
- Keyboard: all interactive elements reachable in order; visible `:focus-visible` outline (2 px `brand-600`, 2 px offset); dialogs/menus/sheets trap focus and restore it; no keyboard traps.
- Forms: labels, descriptions, error announcements (`aria-live` for async errors), autocomplete attributes on identity/contact fields. Inputs are at least 16 px font on mobile to avoid zoom.
- Live regions for queue/token updates are polite and non-spammy; critical alerts use assertive only for errors requiring action. Do not announce every background event.
- Motion and contrast rules from sections 3, 4, and 9. Status is never colour-only. Charts have accessible names, summaries, and tables.
- Touch targets at least 44×44 px; spacing prevents accidental destructive taps. Hover-only actions are forbidden; menus are button-triggered and keyboard-operable.
- The waiting-room display meets contrast for distance viewing and avoids rapid flashing.

## 13. Responsive behaviour

- Breakpoints follow Tailwind defaults: `sm` 640, `md` 768, `lg` 1024, `xl` 1280. Test primary flows at 390×844, 768×1024, 1280×800, 1440×900, and the display at 1920×1080 / 1280×720.
- Mobile: sidebar becomes a sheet; tables become stacked lists; primary actions sit in a sticky but non-obscuring bottom bar or header; dialogs become bottom sheets if tall. No horizontal page scroll at any width.
- Long names, Nepali/Devanagari text, long clinic names, and large token numbers wrap or truncate with a title/accessible full text as appropriate. Never clip a primary action.

## 14. Content surfaces and modes

Each route has one dominant mode; do not mix marketing into operations:

| Route group | Mode | Opening |
|---|---|---|
| `/` public landing | Persuade | Headline, one-sentence proposition, primary sign-in action, Flow Rail |
| `/login`, `/accept-invitation`, `/reset` | Operate (focused) | One task, no marketing |
| `/app/*` queue, appointments, patients, clinical, lab, documents | Operate | Live work controls and data |
| `/app/analytics` | Read + Operate | Date range, sample size, charts/tables |
| `/app/settings/*` | Operate | Settings forms with saved state |
| `/display/:clinicSlug` | Experience (public room) | Token numerals, Flow Rail, clock |
| `/platform/*` | Operate | Clinic list, wizard, aggregate metrics, audit |

## 15. Loading and performance perception

- Avoid layout shift: reserve space for charts, tables, and token numerals; set width/height or aspect-ratio on media and logos; font-display swap with fallback metrics.
- Route-level code splitting for app, platform, and display; landing stays lightweight. Do not ship Tesseract.js, PDF.js, OpenCV.js, or jsPDF on initial loads; load them only in the document workspace when needed.
- Images are compressed and served from the right origin; clinic logos use size limits. No autoplay video, no heavy animation libraries on the landing page beyond the Motion features used.
- Perceived speed: optimistic UI only for reversible, low-risk inputs; queue/clinical mutations wait for server confirmation and render pending states. Never fake success.

## 16. What not to ship

- Purple/indigo/violet accents, gradients, glows, glassmorphism, blurred decorative blobs, neon dark dashboards.
- Fake dashboards, invented statistics, sample "happy customers", ratings, logos, testimonials, or stock medical photos of models in white coats.
- Marketing hero banners inside the app, giant stat-card walls with no operational value, nested cards, icon-topped feature tiles on the landing page.
- Emoji icons, mixed icon families, drop shadows on resting cards, six different radii, arbitrary z-index values (`z-[9999]`), `href="#"`.
- Raw hex colours or font families in components, `transition: all`, width/height animations, idle pulsing dots, or animation that ignores reduced motion.
- Dead controls, placeholder-only pages, and charts filled with generated data.

## 17. Quality gates

These gates are non-negotiable for every screen. Skill scanners are advisory validators for them; this document is authoritative.

- Every colour and font comes from tokens declared at `:root` / `@theme`; no literal hex or `font-family` after the token block.
- Never `transition: all`; never animate `width`, `height`, `top`, or `left`; only `transform`, `opacity`, and colour tokens.
- Every animation has a `prefers-reduced-motion: reduce` fallback; content is visible and operable without motion or scripting-driven reveal.
- `overflow-x: clip` on `html` and `body`; media-bearing grids use `minmax(0, 1fr)`; no page-level horizontal scroll at 390 px.
- Every interactive element has an instant `:focus-visible` outline and a ≥44×44 px touch target where it is a primary control.
- No invented metric, testimonial, logo wall, rating, customer count, or case study. No pre-filled sample data in a real clinic.
- No eyebrow labels, tracked-capital labels, decorative numbering, or pre-heading badges above headings. Status markers only encode real state and always pair with text.
- No card-inside-a-card, emoji icons, purple-to-blue gradients, decorative browser chrome, resting-card shadows, or one italic word in a heading.
- Public landing hero shows headline, one-sentence proposition, and primary action within 1280×800 and 390×844 without scroll.
- The Flow Rail remains the single signature idea. No second decorative motif competes with it.
- Every data surface implements loading, empty, error, and populated states, and every button either performs its labelled action or is absent.
- The waiting-room display never contains patient names or other PHI. Realtime payloads pass the forbidden-key snapshot.

Where Hallmark's theme instincts, Unmistakable's default type bans, or agent-design-skill's grilling workflow conflict with this document (Inter, teal palette, clinic density, approved plan), this document wins. Record any waiver in `docs/DECISIONS.md` and the phase report. Never run a skill command that overwrites this file.
