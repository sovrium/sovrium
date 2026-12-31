# Dev Mode Notice

> **Feature Area**: CLI - Development loop — env-gated dev-mode chrome
> **Schema**: _N/A — the panel is driven by env vars (`SOVRIUM_DEV_*`), not by any AppSchema field. See "Why env and not schema" below._
> **Env Model**: `src/domain/models/process-env/dev-notice.ts`
> **Renderer**: `src/presentation/render/page/dev-notice.tsx`
> **E2E Specs**: `specs/cli/commands/dev-notice.spec.ts`
> **Turned on by**: [`sovrium dev`](dev.md) (`US-CLI-COMMANDS-DEV`), which sets every variable below on every run

---

## Overview

Dev mode is a small persistent panel fixed to the bottom-left of every page an app serves. It says the instance runs in development mode, that its data is disposable, which account to sign in with, and links to a page that explains more. On a sign-in page it fills the shown account into the login form in one click, without submitting.

`sovrium dev` turns it on for every run and fills the variables itself, so an AI agent driving a browser (Playwright MCP, Claude in Chrome, or any other) — or a person — opens the printed URL, sees the account, and signs in to verify a change in one step. A hosted demo turns it on through the same variables at deploy time.

### Why env and not schema

The panel describes the **environment an app runs in**, not the app. The same `app.yaml` runs under `sovrium dev` on a laptop, behind a hosted demo, and in production. Baking the panel into the config would ship "sign in with this pair" into every production app built from it. So it lives in env vars that `sovrium dev` (or a demo host) sets, and there is deliberately **no `app.dev.*` schema field**.

### Env contract

| Variable               | Purpose                                                                                                                                                                                                                                      |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOVRIUM_DEV_MODE`     | Master switch; `on`, `true`, `1` or `yes` turns it on. Unset, empty or anything else leaves it off — off by default                                                                                                                          |
| `SOVRIUM_DEV_NAME`     | Optional app display name. Sets the panel title to `<name> — development` / `<name> — développement`; unset falls back to `Dev mode`                                                                                                         |
| `SOVRIUM_DEV_URL`      | Target of the "Learn more" link                                                                                                                                                                                                              |
| `SOVRIUM_DEV_EMAIL`    | Display-only sign-in email                                                                                                                                                                                                                   |
| `SOVRIUM_DEV_PASSWORD` | Display-only sign-in password                                                                                                                                                                                                                |
| `SOVRIUM_DEV_PUBLIC`   | `on`, `true`, `1` or `yes` says this dev-mode instance is reachable at a public address on purpose: silences the public-origin boot warning and keeps every page out of search indexes. Ignored while dev mode is off; empty counts as unset |

`sovrium dev` sets all five on every run (an ambient value wins key by key); the email and password only when the app declares `auth`. The `SOVRIUM_DEMO_*` names are not read.

**Critical platform properties**:

- **Opt-in polarity — the inverse of the badge.** The badge shows unless `badge: false`; this panel is off unless dev mode is explicitly turned on. A panel showing by default would publish a sign-in pair on real production deployments.
- **Credential separation is a security boundary.** `SOVRIUM_DEV_EMAIL` / `SOVRIUM_DEV_PASSWORD` are display-only strings, separate from the real `AUTH_ADMIN_EMAIL` / `AUTH_ADMIN_PASSWORD` bootstrap credentials. The renderer reads only the `SOVRIUM_DEV_*` pair, so turning dev mode on never publishes a production admin password. `sovrium dev` creates its account through `sovrium admin create` and does not set `AUTH_ADMIN_*` at all.
- **Warned, not refused, on a public origin.** Dev mode behind a public origin is allowed — a hosted demo is exactly that — but the boot banner prints one `⚠` line naming the exposed email and saying to unset `SOVRIUM_DEV_MODE` before launch. The public origin is `BASE_URL`'s host when it is set, else the bind host; a loopback host prints nothing. `SOVRIUM_DEV_PUBLIC=on` is the explicit acknowledgement that the public address is on purpose: it silences the warning and keeps the instance out of search indexes — every response carries `X-Robots-Tag: noindex`, every page a `noindex` robots meta, and `/robots.txt` disallows the whole site. Without it nothing changes, and it is ignored (never refused) when dev mode is off.
- **Near-zero JavaScript, with one scoped exception.** Collapse and expand use a native `<details>`/`<summary>` element. The **only** client script is a small inline SSR `<script>` that powers the prefill button; it is a deliberate, scoped exception, not a hydrated island.
- **Prefill is progressive enhancement, fill-only.** The prefill button lives inside the credentials block and ships `hidden`. The inline script unhides it **only** on a page carrying `form[data-action-type="auth"]` with `input[name="email"]` and `input[name="password"]`. Clicking it copies the pair from the button's `data-dev-email`/`data-dev-password` into the two inputs, dispatches bubbling `input`+`change`, and focuses the submit button — it **never** submits.
- **Graceful degradation, no per-app special-casing.** An app without `auth` has no account to show: `sovrium dev` sets no pair, and the panel renders its name and link only.

### Placement and copy

Fixed `bottom-3 left-3 z-40 print:hidden`. The badge occupies bottom-**right**, so the two never collide. Starts **expanded**.

| Slot              | English                                                  | French                                                             |
| ----------------- | -------------------------------------------------------- | ------------------------------------------------------------------ |
| Collapsed summary | `Dev`                                                    | `Dev`                                                              |
| Title (named)     | `<name> — development`, for example `CRM — development`  | `<name> — développement`, for example `CRM — développement`        |
| Title (fallback)  | `Dev mode`                                               | `Mode dev`                                                         |
| Body              | `Development mode. Data on this instance is disposable.` | `Mode développement. Les données de cette instance sont jetables.` |
| Credentials label | `Sign in with`                                           | `Connexion`                                                        |
| Prefill button    | `Fill sign-in form`                                      | `Remplir le formulaire`                                            |
| Call to action    | `Learn more →`                                           | `En savoir plus →`                                                 |

The body names no reset cadence: how often a hosted instance resets is said on the page `SOVRIUM_DEV_URL` links to. Labels resolve through an internal platform map with an English fallback for unmapped locales, exactly like the badge label; the `<name>` value is substituted into the localized title but never translated. Every text element renders at 14px (`text-sm`, shadcn/ui's small text), the body `<p>` pinned explicitly so the CSS base layer's own paragraph size cannot override it.

---

## US-CLI-COMMANDS-DEV-NOTICE: Dev mode shows the sign-in account on every page

**As a** developer running `sovrium dev`, or the AI agent working beside me,
**I want to** see on every page that the instance runs in dev mode, with the account to sign in with and a one-click fill on the login form,
**so that** I (or the agent driving a browser) can sign in and verify a change without looking anything up — and without that panel ever reaching a production app built from the same config.

### GIVEN — an instance booted in dev mode

`sovrium dev` sets these on every run; a hosted demo sets the same variables per app:

| Variable               | Example                               |
| ---------------------- | ------------------------------------- |
| `SOVRIUM_DEV_MODE`     | `on`                                  |
| `SOVRIUM_DEV_NAME`     | `CRM` (the app's name)                |
| `SOVRIUM_DEV_URL`      | the manual article on the dev session |
| `SOVRIUM_DEV_EMAIL`    | `admin@crm.local`                     |
| `SOVRIUM_DEV_PASSWORD` | the password `sovrium dev` printed    |

The same binary with `SOVRIUM_DEV_MODE` unset — every `sovrium start`, every production deployment — renders no panel at all.

### WHEN — a visitor requests any page

Every injection point resolves visibility through `isDevModeEnabled(parseDevNoticeEnvConfig())`, at each surface where the "Built with Sovrium" badge is injected (app pages, the default homepage, the static error fallbacks, standalone and closed form pages). The `/_admin` operator console and the design-system specimen frames are excluded.

### THEN — the panel renders as pure SSR chrome

`<details open data-testid="dev-notice">` with the summary, the title, the body, the credentials block (`data-testid="dev-notice-credentials"`, both values as monospace chips, and the hidden `data-testid="dev-notice-prefill"` button carrying `data-dev-email`/`data-dev-password`), and the `data-testid="dev-notice-cta"` link.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                                                                                          | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-COMMANDS-DEV-NOTICE-001        | With `SOVRIUM_DEV_MODE=on`, the panel renders on the homepage as a `<details>` element fixed bottom-left, starting expanded, carrying the title (the app name when set) and the disposable-data body, every text element rendered at 14px                                                                                                                                                                          | ✅     |
| CLI-COMMANDS-DEV-NOTICE-002        | With `SOVRIUM_DEV_MODE` unset, the panel is **completely absent** from the served HTML: no element, no copy fragment, and no `SOVRIUM_DEV_*` value anywhere in the response body                                                                                                                                                                                                                                   | ✅     |
| CLI-COMMANDS-DEV-NOTICE-003        | The credentials block is omitted when `SOVRIUM_DEV_EMAIL`/`SOVRIUM_DEV_PASSWORD` are absent (an app without `auth`) and present with both values when they are set                                                                                                                                                                                                                                                 | ✅     |
| CLI-COMMANDS-DEV-NOTICE-004        | The renderer never reads `AUTH_ADMIN_EMAIL`/`AUTH_ADMIN_PASSWORD`: with a real admin bootstrapped and the dev display vars unset, the panel renders with no credentials block and the real password appears nowhere in the HTML                                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-DEV-NOTICE-005        | The "Learn more" link's `href` equals `SOVRIUM_DEV_URL` exactly, and the link is omitted when that variable is unset                                                                                                                                                                                                                                                                                               | ✅     |
| CLI-COMMANDS-DEV-NOTICE-006        | The panel collapses and re-expands via the native `<details>`/`<summary>` control with zero client JavaScript, and is reachable and operable by keyboard alone                                                                                                                                                                                                                                                     | ✅     |
| CLI-COMMANDS-DEV-NOTICE-007        | The panel renders on all four distinct injection paths: a normal app page, a standalone form page, a closed form page, and the static 404 error fallback                                                                                                                                                                                                                                                           | ✅     |
| CLI-COMMANDS-DEV-NOTICE-008        | The panel never renders on the `/_admin` operator console, even in dev mode and even while the console shell is confirmed present                                                                                                                                                                                                                                                                                  | ✅     |
| CLI-COMMANDS-DEV-NOTICE-009        | Labels follow the page's active locale (English and French per the copy table) and fall back to English for an unmapped locale                                                                                                                                                                                                                                                                                     | ✅     |
| CLI-COMMANDS-DEV-NOTICE-010        | The title uses `SOVRIUM_DEV_NAME` (`CRM — development` / `CRM — développement`) when set and falls back to `Dev mode` / `Mode dev` when unset; the empty string counts as unset                                                                                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-DEV-NOTICE-011        | On a sign-in page (a `form[data-action-type="auth"]` with `email` + `password` inputs) the prefill button becomes visible; clicking it fills both inputs WITHOUT submitting, and the visitor's own submit then signs in                                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-DEV-NOTICE-012        | On a page with no auth form the prefill button remains in the DOM but stays hidden (asserted hidden, not absent)                                                                                                                                                                                                                                                                                                   | ✅     |
| CLI-COMMANDS-DEV-NOTICE-013        | With dev mode on, credentials set and a public origin (`BASE_URL` on a non-loopback host), the boot banner prints exactly one `⚠` line naming the host and the exposed email and saying to unset `SOVRIUM_DEV_MODE`; the instance still serves; on loopback nothing is printed                                                                                                                                     | ✅     |
| CLI-COMMANDS-DEV-NOTICE-014        | With dev mode on, credentials set, a public `BASE_URL` and `SOVRIUM_DEV_PUBLIC=on`, the boot banner prints no dev-mode `⚠` line; every response carries `X-Robots-Tag: noindex`; the homepage HTML carries a `noindex` robots meta; `/robots.txt` answers `Disallow: /`                                                                                                                                            | ✅     |
| CLI-COMMANDS-DEV-NOTICE-015        | With dev mode on and `SOVRIUM_DEV_PUBLIC` unset, none of the three noindex effects appear (no `X-Robots-Tag: noindex`, no `noindex` robots meta, no `Disallow: /` in `/robots.txt`) and the public-origin `⚠` warning still prints exactly once                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-DEV-NOTICE-016        | A reader who closes the panel finds it closed on the next page and after a reload; once she opens it again it stays open across navigation; a browser that never chose sees it open                                                                                                                                                                                                                                | ✅     |
| CLI-COMMANDS-DEV-NOTICE-017        | A closed panel is never drawn open first: on the next page it is closed from the first paint, and a page served without dev mode carries no panel and nothing that keeps its state                                                                                                                                                                                                                                 | ✅     |
| CLI-COMMANDS-DEV-NOTICE-REGRESSION | Full journey: a bilingual dev-mode instance shows its title, body, credentials and link on `/`, collapses and expands, fills the sign-in form without submitting and keeps the button hidden elsewhere, speaks French, shows on forms and the 404 fallback, stays off `/_admin`, disappears when dev mode is off, warns once behind a public origin unless `SOVRIUM_DEV_PUBLIC=on` silences it and closes indexing | ✅     |

### Implementation Notes

- **Env-var, not schema.** Do NOT introduce an `app.dev.*` AppSchema namespace. See "Why env and not schema".
- **Mirror the badge end to end.** Pure SSR, no island, no telemetry, `z-40`, `print:hidden`, neutral design-token scale, labels through a `getDevNoticeLabels(lang)` map with an English fallback.
- **Shared predicates, one source of truth.** Every injection point resolves visibility through `isDevModeEnabled` and the credentials block through `hasDevCredentials`, so polarity never drifts across surfaces. Not to be confused with the `NODE_ENV` predicates in `process-env/dev-mode.ts`, which are unrelated.
- **Empty string means off.** The E2E harness forwards every `SOVRIUM_*` variable of the parent shell to the spawned server, so absence specs pass `SOVRIUM_DEV_MODE: ''` and the name-fallback spec `SOVRIUM_DEV_NAME: ''`.
- **AC-004 is the anti-leak guard.** If a future refactor "helpfully" falls back to `AUTH_ADMIN_*` when the dev pair is missing, this spec fails.
- **The boot warning** is a `StartupPhase { type: 'warning' }` from a `collectDevModePhases` collector spread into `buildStartupPhases`, after the security-posture warnings. No `✓` line in dev mode on loopback. `SOVRIUM_DEV_PUBLIC` is parsed beside the other dev variables in `src/domain/models/process-env/dev-notice.ts` (empty = off, meaningful only with dev mode on, never a boot refusal); when on, the collector prints no warning (a `✓` posture line naming it is acceptable), and the noindex effects reuse the preview gate's admitted-traffic path (`src/infrastructure/server/middleware/preview-gate.ts`: the header, the robots-meta rewrite, the closed `/robots.txt`).
- **Read once.** The render tree captures the panel's configuration at module load, which is why `sovrium dev` sets the variables before it loads the server, and why every spec here boots a spawned server for its env.

### Implementation References

- **Env model**: `src/domain/models/process-env/dev-notice.ts` (+ `dev-notice.test.ts`)
- **Renderer**: `src/presentation/render/page/dev-notice.tsx`, `dev-notice-labels.ts`, `dev-notice-config.ts`
- **Boot warning**: `src/infrastructure/server/dev-mode-phases.ts`, spread into `buildStartupPhases` (`src/infrastructure/server/startup-degradation-phases.ts`)
- **Badge precedent**: `src/presentation/render/page/sovrium-badge.tsx`, `src/presentation/render/page/badge-labels.ts`
- **Auth-form precedent (prefill target)**: `src/presentation/render/elements/auth-form-renderer.tsx`

---

## Regression Tests

| Spec ID                              | Workflow                                                                                                                                                                                                                                                                                                       | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `CLI-COMMANDS-DEV-NOTICE-REGRESSION` | Bilingual dev-mode instance: title, body, credentials and link on `/`, collapse and expand, prefill fills the sign-in form without submitting and stays hidden elsewhere, French labels, forms and the 404 fallback, absent on `/_admin`, absent when off, public-origin warning, `SOVRIUM_DEV_PUBLIC` posture | ✅     |

---

## Coverage Summary

| User Story                 | Title                                            | Spec Count               | Status   |
| -------------------------- | ------------------------------------------------ | ------------------------ | -------- |
| US-CLI-COMMANDS-DEV-NOTICE | Dev mode shows the sign-in account on every page | 17 @spec + 1 @regression | Complete |
| **Total**                  |                                                  | **18 tests**             |          |
