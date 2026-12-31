# Server Logging

> **Feature Area**: CLI - Server Logging (Startup + Runtime)
> **Schema**: `src/infrastructure/logging/logger.ts`
> **E2E Specs**: `specs/cli/server-logging/` (split by concern)

---

## Overview

Clean, structured startup output inspired by Vite/Next.js/Astro. Treats logs as a DX product feature with clear phases, timing, and warnings.

This feature is split into five cohesive concerns, each with its own spec file under `specs/cli/server-logging/`:

- **Startup output banner** (`startup-output-banner.spec.ts`) — the app-identity header (name, version, and the Sovrium version as its qualifier), the optional description row, completed-phase lines, timing, URL, CSS size, database phase, and the `✓ Mode:` banner line.
- **Warning display & security gating** (`warning-display-and-security-gating.spec.ts`) — the `⚠` warning phase lines, their ordering before success phases, and the "silent in dev, loud in prod via banner" security-warning gating.
- **Verbose mode & DEBUG cleanup** (`verbose-mode-and-debug-cleanup.spec.ts`) — `LOG_LEVEL=debug` diagnostics, default-level suppression, the migration/checksum trace at debug level, and no `DEBUG`-prefixed dump line at any level.
- **Silent runtime, access log & errors** (`silent-runtime-access-log-and-errors.spec.ts`) — the silent static-asset runtime, the optional request access log, and structured error logging.
- **Development journal format** (`development-journal-format.spec.ts`) — everything printed **after** the banner closes: the `[watch]` loop and the structured runtime lines, unified into one flush-left `HH:MM:SS [tag] Sentence` stream in development, with the `[ISO] [LEVEL] msg` shape in production.

### Target Output (minimal app, no DB/auth)

```
  my-app v1.0.0 (Sovrium v0.2.0)

  ✓ Mode: development
  ✓ CSS compiled (90 KB)
  ✓ Server ready in 320ms

  → http://localhost:3000
```

### Target Output (production app with a missing security prerequisite)

```
  my-app v1.0.0 (Sovrium v0.2.0)

  ⚠ NODE_ENV is set to production but SOVRIUM_ENCRYPTION_KEY is not set
  ⚠ Email sending disabled — SMTP not configured (set SMTP_HOST to enable)

  ✓ Mode: production
  ✓ CSS compiled (90 KB)
  ✓ Server ready in 320ms

  → http://localhost:3000
```

> In **development** (or when `NODE_ENV` is unset) the `⚠️ NODE_ENV is not set…` insecure-env warning
> is **suppressed** to keep local output clean. It appears only when `NODE_ENV=production` exposes a
> real risk, as a structured `⚠` banner phase line rather than a raw pre-banner `console.warn`.
>
> A missing `SOVRIUM_ENCRYPTION_KEY` is **provisioned** rather than refused, so there is no warning
> about it: the banner reports the key's provenance on a success line.

### Target Output (development journal — `--watch` boot followed by two hot saves)

```
  maison-vernet v1.0.0 (Sovrium v0.24.0)

  ⚠ Email sending disabled — SMTP not configured (set SMTP_HOST to enable)

  ✓ Mode: development
  ✓ Encryption key: from ./apps/shop/.sovrium/encryption-key
  ✓ Database: SQLite (./apps/shop/.sovrium/database.db)
  ✓ Admin: admin@shop.local
  ✓ Storage: Local (./apps/shop/.sovrium/storage)
  ✓ Public directory: ./apps/shop/public
  ✓ CSS compiled (276 KB)
  ✓ Server ready in 517ms

  → http://localhost:5002
  → Admin console: http://localhost:5002/_admin/login

13:18:52 [server] listening on http://localhost:5002
13:18:52 [watch] Watching apps/shop/app.ts and 52 linked files for changes
13:19:04 [watch] Config changed — reloading… (config/i18n/home.ts)
13:19:04 [watch] Server reloaded in 247ms
13:19:31 [watch] Config changed — reloading… (config/i18n/home.ts)
13:19:31 [watch] Server reloaded in 69ms
```

> The banner keeps its two-space indent (T12: indentation is a property of the
> **banner**, not of the CLI). Everything below the `→` locator is **stream** mode and is therefore flush left. The single blank line above `13:18:52 [server] listening on …` is the banner's own closing blank (T13); the journal itself contains **zero** blank lines, so a boot plus any number of saves reads as one uninterrupted block.

---

## US-CLI-SERVER-LOGGING-STARTUP-OUTPUT: Startup Output Banner

**As a** developer using Sovrium CLI,
**I want to** see a clean, structured startup banner that opens with the app's name and version, the Sovrium version as its qualifier, and the app description, followed by only completed phases, human-readable timing, the server URL, CSS size, the database phase, and a `✓ Mode:` line,
**so that** I can quickly see which application just booted, its server status, and the active environment posture at a glance without internal step-by-step noise.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                               | Status |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-LOG-OUTPUT-001                | Displays `Sovrium v{version}` header on startup                                                                                                                                                                         | ✅     |
| CLI-LOG-OUTPUT-002                | Shows only completed phases (not internal step-by-step details)                                                                                                                                                         | ✅     |
| CLI-LOG-OUTPUT-003                | Displays total startup time in human-readable format (ms or s)                                                                                                                                                          | ✅     |
| CLI-LOG-OUTPUT-004                | Shows server URL as final prominent line with `→` prefix                                                                                                                                                                | ✅     |
| CLI-LOG-OUTPUT-005                | Shows CSS size in KB (not raw bytes)                                                                                                                                                                                    | ✅     |
| CLI-LOG-OUTPUT-006                | Minimal app (no DB, no auth) shows only relevant phases                                                                                                                                                                 | ✅     |
| CLI-LOG-OUTPUT-007                | The startup banner shows the database phase: PostgreSQL when `DATABASE_URL` is set, the zero-config SQLite default when it is not                                                                                       | ✅     |
| CLI-LOG-OUTPUT-008                | Banner shows a `✓ Mode:` line (development or production) reflecting `NODE_ENV`                                                                                                                                         | ✅     |
| CLI-LOG-OUTPUT-009                | No migration / checksum / schema-storage `[INFO]` spam at default level                                                                                                                                                 | ✅     |
| CLI-LOG-OUTPUT-010                | No `[ensureBetterAuthUsersTable]` `[INFO]` trace at default level; the trace re-appears when `LOG_LEVEL=debug`                                                                                                          | ✅     |
| CLI-LOG-OUTPUT-011                | Banner shows `✓ Admin: <email>` when an admin user exists                                                                                                                                                               | ✅     |
| CLI-LOG-OUTPUT-012                | Banner stays silent on the admin line when the app has no `auth` block                                                                                                                                                  | ✅     |
| CLI-LOG-OUTPUT-013                | Banner shows `→ Admin console: http://localhost:{port}/_admin/login` on the row immediately under the server URL, when the console is served AND the app declares `auth`                                                | ✅     |
| CLI-LOG-OUTPUT-014                | Banner omits the admin-console locator when the console is not served: `admin: false` in the config, or `SOVRIUM_ADMIN=off` in the environment                                                                          | ✅     |
| CLI-LOG-OUTPUT-015                | Banner omits the admin-console locator when the app declares no `auth`, since the console is mounted but nobody can sign in                                                                                             | ✅     |
| CLI-LOG-OUTPUT-016                | Banner shows the `✓ Storage: <provider>` phase when the config uses storage (a bucket, an attachment field, or a file-upload form field)                                                                                | ✅     |
| CLI-LOG-OUTPUT-017                | Banner omits the storage phase entirely (success line and "Not configured" warning alike) when the config uses no storage                                                                                               | ✅     |
| CLI-LOG-OUTPUT-018                | banner opens with "<app name> v1.0.0 (Sovrium v<engine>)" when the config declares no version                                                                                                                           | ✅     |
| CLI-LOG-OUTPUT-019                | banner shows the declared app version before the Sovrium version instead of the v1.0.0 default                                                                                                                          | ✅     |
| CLI-LOG-OUTPUT-020                | banner shows the app description on its own row directly under the header row, never joined to it by an em dash                                                                                                         | ✅     |
| CLI-LOG-OUTPUT-021                | a boot that renders runs the database startup chain once per start, not once per render                                                                                                                                 | ✅     |
| CLI-LOG-OUTPUT-022                | a boot that renders runs deferred startup maintenance once per start, not once per render                                                                                                                               | ✅     |
| CLI-LOG-OUTPUT-023                | a boot that renders binds no listener for the render pass: one start opens one socket                                                                                                                                   | ✅     |
| CLI-LOG-OUTPUT-024                | A start whose AUTH_ADMIN_EMAIL names no account, while other accounts exist, warns naming the variable, why it was ignored and the command that creates it                                                              | ✅     |
| CLI-LOG-OUTPUT-025                | A start whose app has hourly maintenance logs the minute of each hour at which it runs: the same minute on every start of an app, and spread across apps with different names                                           | ✅     |
| CLI-LOG-OUTPUT-026                | A sweep that deleted nothing prints nothing: a start of an app with a `saveAndResume` form and an appointment question prints no `[form-drafts]` and no `[booking-links]` line at boot, `NODE_ENV=development` included | ✅     |
| CLI-LOG-OUTPUT-027                | The hourly-maintenance line names only the jobs the app has (form drafts for a `saveAndResume` form, failure roll-up for `automations`, account purge for `auth`) and is absent from an app with none                   | ✅     |
| CLI-LOG-STARTUP-OUTPUT-REGRESSION | Regression test covering the full startup-output-banner workflow                                                                                                                                                        | ✅     |

### Implementation References

- Logger types: `src/infrastructure/logging/logger.ts` (StartupPhase, StartupSummary, formatDuration)
- Server startup: `src/infrastructure/server/server.ts` (createServer, collectInfraPhases, createHonoApp)
- CSS compiler: `src/infrastructure/css/compiler.ts` (CSS size reported in the `✓ CSS compiled (N KB)` phase)
- Mode banner phase: `src/infrastructure/server/server.ts` (CLI-LOG-OUTPUT-008 — emit a `✓ Mode: {development|production}` StartupPhase derived from `getNodeEnv()`; `NODE_ENV` unset displays as `development`)
- Migration audit trail: `src/infrastructure/database/schema/migration-audit-trail.ts` (CLI-LOG-OUTPUT-009 — the migration/checksum/schema-storage trace is logged at debug level)

- App-identity header: `src/infrastructure/logging/startup-summary.ts` (CLI-LOG-OUTPUT-018/019/020 — `summaryBlocks` builds the header block from a `BannerAppIdentity` (`name`, optional `version`, optional `description`), substituting `BANNER_DEFAULT_APP_VERSION` when the config declares no `version`, and emitting the description as its own glyph-less row only when it is non-empty. The two callers that supply it are `renderStartup` in `src/infrastructure/server/server.ts` and `renderBuildSummary` in `src/cli/commands/build.ts`, so `sovrium start` and `sovrium build` print byte-identical headers. The default is **banner chrome only, not a schema default** — `app.version` stays absent in `/api/admin/config`, in the published JSON Schema, and in every `$app.version` binding; see DEC-138.)
- Better Auth users-table validator: `src/infrastructure/database/auth/auth-validation.ts` (CLI-LOG-OUTPUT-010 — the two `[ensureBetterAuthUsersTable] …` traces are logged at debug level, so the happy path is silent by default and still readable with `LOG_LEVEL=debug`; a missing or incompatible users table throws)
- Admin banner phase: `collectAdminPhases` in `src/infrastructure/server/startup-degradation-phases.ts` (CLI-LOG-OUTPUT-011 — rendered after the database phase, so the operator sees the admin and the data location together)
- Admin lookup port: `src/application/ports/repositories/auth/auth-repository.ts` (CLI-LOG-OUTPUT-011 — the lowest-`id` admin, for a stable display across reboots)

- Admin-console locator: `src/infrastructure/server/startup-degradation-phases.ts` + `src/infrastructure/logging/startup-summary.ts` (CLI-LOG-OUTPUT-013/014/015 — emit a second `→` locator row directly under the server URL, `→ Admin console: <base>/_admin/login`. Two conditions, both required: the console is MOUNTED (config `admin` absent or `true`, and `SOVRIUM_ADMIN` not `off` — see `src/domain/models/app/admin/index.ts` and `src/application/use-cases/admin/embedded-app-mount.ts`) and the app declares `auth`. The base path is fixed at `/_admin` and the sign-in page is `src/admin/config/pages/login.ts` (`path: '/login'`), so the address is `/_admin/login` and is not configurable. Adjacency matters: the two addresses are one block, and the locator must never drift below the CSS or timing rows)
- Storage phase gating: `src/infrastructure/server/startup-degradation-phases.ts` (CLI-LOG-OUTPUT-016/017 — `collectStoragePhases` takes the resolved `App` and returns `[]` when nothing in the config can put a byte in storage: no `buckets[]`, no `single-attachment` / `multiple-attachments` field on any table, no file-upload form field. Both branches are gated, the `✓ Storage: …` success line and the `⚠ Storage: Not configured …` warning alike — an app that cannot store a file has nothing to be warned about. When the config DOES use storage the existing three-provider label is unchanged)

## US-CLI-SERVER-LOGGING-WARNINGS: Warning Display And Security Gating

**As a** developer using Sovrium CLI,
**I want to** see clear `⚠` warnings about missing configuration grouped before success phases, with the two non-fatal security warnings suppressed in development and surfaced loud as a structured banner line in production,
**so that** I understand fallback modes during local development without noise, yet never miss a real security gap when running in production.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                                         | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-LOG-WARNINGS-001        | Email-disabled warning appears with ⚠ prefix ONLY when email is LOAD-BEARING (magic-link or email-OTP sign-in, `requireEmailVerification: true`, or an `email` automation action) and SMTP is unconfigured                                                                                        | ✅     |
| CLI-LOG-WARNINGS-002        | DATABASE_URL not set warning appears when no DB configured                                                                                                                                                                                                                                        | ✅     |
| CLI-LOG-WARNINGS-003        | Warnings appear before success phases (structured order)                                                                                                                                                                                                                                          | ✅     |
| CLI-LOG-WARNINGS-004        | NODE_ENV insecure-env warning absent when NODE_ENV unset/development                                                                                                                                                                                                                              | ✅     |
| CLI-LOG-WARNINGS-005        | A keyless boot runs on a provisioned key with no key warning, and `SOVRIUM_ALLOW_DEV_KEY` changes nothing                                                                                                                                                                                         | ✅     |
| CLI-LOG-WARNINGS-006        | A keyless server provisions its own key and boots; the production banner surfaces other non-fatal prerequisites loudly                                                                                                                                                                            | ✅     |
| CLI-LOG-WARNINGS-007        | Email-disabled warning is omitted when the app declares no email-sending capability (e.g. OAuth-only auth), even without SMTP_HOST                                                                                                                                                                | ✅     |
| CLI-LOG-WARNINGS-008        | Email-disabled warning is omitted for a bare `emailAndPassword` app. Passwords still work without SMTP and the recovery links are already pruned, so nothing is degraded                                                                                                                          | ✅     |
| CLI-LOG-WARNINGS-009        | `⚠ AI disabled — AI_PROVIDER not set (agents are inert, ai-* fields fall back to their baseline)` appears when the config uses AI and `AI_PROVIDER` is unset; the app still boots                                                                                                                 | ✅     |
| CLI-LOG-WARNINGS-010        | The AI-disabled warning is omitted when the config declares no AI surface: no agent, no `ai-*` field, no `ai` automation action, no AI page component                                                                                                                                             | ✅     |
| CLI-LOG-WARNINGS-011        | The ephemeral-encryption-key warning appears only when the config declares `connections[]` and the data lives in an external database. Without a stored token, or with the database in the same data directory as the key, there is nothing a regenerated key can make unreadable on its own      | ✅     |
| CLI-LOG-WARNINGS-012        | On a first boot with `AUTH_ADMIN_EMAIL` and `AUTH_ADMIN_PASSWORD` set, in an app that declares its own roles, the banner names the admin the boot just created (`✓ Admin: <email>`) and prints no `No admin user` warning; without those variables the same first boot still says no admin exists | ✅     |
| CLI-LOG-WARNINGS-013        | When sign-up is open (`auth.allowSignUp: true`) and at least one table lets the role new accounts receive read, create, update or delete records, the banner prints `⚠ Open sign-up` naming that role and each such table with the operations it grants, e.g. `documents (read)`                  | ✅     |
| CLI-LOG-WARNINGS-014        | The open-sign-up warning is absent when `auth.allowSignUp` is `false` or omitted, for the same tables that produce it when sign-up is open                                                                                                                                                        | ✅     |
| CLI-LOG-WARNINGS-015        | The open-sign-up warning is absent when no table grants the new-account role any operation (every table reserved to `admin` or to roles a new account does not receive), for the same app that produces it once one table grants that role `read`                                                 | ✅     |
| CLI-LOG-WARNINGS-016        | The open-sign-up warning names the two ways to close it: set `auth.allowSignUp: false`, or restrict the named tables' permissions to roles a new account does not receive                                                                                                                         | ✅     |
| CLI-LOG-WARNINGS-017        | The `Email sending disabled` warning appears when an agent is granted `email.send` and SMTP is not configured, and the server still starts                                                                                                                                                        | ✅     |
| CLI-LOG-WARNINGS-018        | A loopback server behind a declared reverse proxy (`TRUSTED_PROXY_HOPS` set) with no `BASE_URL` warns once at startup, naming `BASE_URL` and `TRUSTED_PROXY_HOPS`, and still starts                                                                                                               | ✅     |
| CLI-LOG-WARNINGS-019        | On a public origin, an app with password sign-in and no mail transport shows the `Email sending disabled` warning naming `SMTP_HOST`, even when no other feature makes email load-bearing                                                                                                         | ✅     |
| CLI-LOG-WARNINGS-020        | An `https` `BASE_URL` with `TRUSTED_PROXY_HOPS` unset warns once that every visitor shares one rate-limit address; the line is gone once a proxy is declared                                                                                                                                      | ✅     |
| CLI-LOG-WARNINGS-021        | A `start` of a multi-language app with no `BASE_URL` prints the missing-`BASE_URL` hreflang advice as one `⚠` row of the banner, never as a stamped `Warning: [seo]` line above it                                                                                                                | ✅     |
| CLI-LOG-WARNINGS-REGRESSION | Regression test covering the full warning-display-and-security-gating workflow                                                                                                                                                                                                                    | ✅     |

### Implementation References

- Email config: `src/infrastructure/email/email-config.ts` (`isEmailConfigured` — drives the email-disabled ⚠ warning, gated by `appRequiresEmail` in `src/domain/models/app/requires-email.ts`, CLI-LOG-WARNINGS-001)
- Load-bearing email predicate: `src/domain/models/app/requires-email.ts` (CLI-LOG-WARNINGS-001/-008 — `appRequiresEmail` answers "email is load-bearing": `magicLink`, email OTP (`auth.emailTemplates.emailOtp` present), `emailAndPassword` with `requireEmailVerification: true`, or an `email` automation action — including inside a `path` / `loop` wrapper, which `collectActionTypes` descends. A bare `emailAndPassword` strategy returns `false`)
- AI-disabled warning: `src/infrastructure/server/startup-degradation-phases.ts` + `src/infrastructure/server/server.ts` (CLI-LOG-WARNINGS-009/-010 — emit `⚠ AI disabled — AI_PROVIDER not set (agents are inert, ai-* fields fall back to their baseline)` when `AI_PROVIDER` is unset/empty AND the config uses AI: any `ai-*` compute field type (`isAiComputeFieldType`), a non-empty `agents[]`, an `ai` automation action, or an `ai-chat` page component. It is a degradation notice and never a refusal — DEC-057 keeps declared agents booting inert and DEC-030 keeps `ai-*` columns on their deterministic baseline, so the app comes up either way)
- Eco local-only gate: `src/application/use-cases/ai/validate-eco-ai-routing.ts` (the same config gate on the OTHER side — `ECO_AI_PROVIDER_PRECEDENCE=local-only` over an unreachable Ollama refuses boot only for an app that USES AI. `ECO_*` is a host-wide env var, so a plain marketing site sharing a host with an AI app must not inherit its refusal. See `ai/eco-routing.md` APP-AI-ECO-ROUTING-004/-006)
- Ephemeral-key warning gating: `src/infrastructure/server/startup-degradation-phases.ts` (CLI-LOG-WARNINGS-011 — `collectRootSecretPhases` additionally requires a non-empty `connections[]`. The warning's whole subject is stored connection tokens becoming unreadable after a restart; with no connection declared, nothing durable was sealed with the old key, so a regenerated key costs the operator nothing and the row is noise)
- IP-hash salt: `src/infrastructure/forms/ip-hash.ts` (`resolveIpHashSalt` derives the salt from the install's root secret via `deriveSubkey`, so there is nothing to configure and nothing to warn about)
- Server startup: `src/infrastructure/server/server.ts` (warning phases collected and emitted before success phases, CLI-LOG-WARNINGS-002 / 003)
- Insecure-env warning gating: `src/infrastructure/process/env.ts` (`warnIfInsecureEnv` — CLI-LOG-WARNINGS-004 suppresses the dev/unset warning; CLI-LOG-WARNINGS-006 surfaces the production-risk case as a structured `⚠` banner phase via the StartupPhase pipeline, not a raw pre-banner `console.warn`)
- Root-secret resolution: `src/infrastructure/crypto/root-secret.ts` + `token-encrypt.ts` (CLI-LOG-WARNINGS-005/006 — a missing key is PROVISIONED, not refused: the env var wins, else `<dataDir>/encryption-key` is read, else 32 random bytes are generated and persisted at mode 0600, else the boot fails loud)
- Encryption-key boot step: `src/infrastructure/crypto/root-secret.ts` (CLI-LOG-WARNINGS-006 — for a **server**, the key is resolved at startup beside the other env gates, before the port binds, and the banner reports its source. `token-encrypt.ts` resolves lazily on first use, so importing it demands no secret and keyless CLI verbs work on a pristine install — CLI-ZEROCONF-001..009)

## US-CLI-SERVER-LOGGING-VERBOSITY: Verbose Mode And Debug Cleanup

**As a** developer using Sovrium CLI,
**I want to** opt into a verbose `LOG_LEVEL=debug` mode that reveals diagnostics and the migration/checksum trace while the default level stays quiet, with no `DEBUG`-prefixed dump line at any level,
**so that** I can debug startup issues on demand without those raw dumps ever leaking, even at the loudest level.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                 | Status |
| ---------------------------- | ------------------------------------------------------------------------- | ------ |
| CLI-LOG-VERBOSE-001          | LOG_LEVEL=debug shows CSS compiler diagnostics                            | ✅     |
| CLI-LOG-VERBOSE-002          | LOG_LEVEL=debug shows schema initializer step details                     | ✅     |
| CLI-LOG-VERBOSE-003          | LOG_LEVEL=debug shows bootstrap admin details                             | ✅     |
| CLI-LOG-VERBOSE-004          | Default log level hides debug messages                                    | ✅     |
| CLI-LOG-VERBOSE-005          | LOG_LEVEL=debug reveals the demoted migration/checksum trace              | ✅     |
| CLI-LOG-CLEANUP-001          | No `DEBUG`-prefixed leftover dump lines at any log level (incl. debug)    | ✅     |
| CLI-LOG-VERBOSITY-REGRESSION | Regression test covering the full verbose-mode-and-debug-cleanup workflow | ✅     |

### Implementation References

- Logger: `src/infrastructure/logging/logger.ts` (`logDebug` checks `LOG_LEVEL=debug` or `NODE_ENV=development`)
- CSS compiler: `src/infrastructure/css/compiler.ts` (CLI-LOG-VERBOSE-001 — `[CSS] Compiled and cached` / `[CSS] Cache hit` at debug level)
- Schema init: `src/infrastructure/database/schema/schema-initializer.ts` (CLI-LOG-VERBOSE-002 — debug level)
- Bootstrap admin: `src/application/use-cases/auth/bootstrap-admin.ts` (CLI-LOG-VERBOSE-003 — debug level)
- Migrations: `src/infrastructure/database/drizzle/migrate.ts` (logged at debug level)
- Migration audit trail: `src/infrastructure/database/schema/migration-audit-trail.ts` (CLI-LOG-VERBOSE-005 / CLI-LOG-CLEANUP-001 — the migration/checksum/schema-storage trace is logged at debug level, and no raw checksum or JSON dump is printed at any level)

## US-CLI-SERVER-LOGGING-RUNTIME: Silent Runtime Access Log And Errors

**As a** developer using Sovrium CLI,
**I want to** keep the terminal silent during normal browsing, opt into a request access log at debug level, and get structured error logs that include the failing request,
**so that** the terminal stays clean during normal use, I can trace request routing when I need it, and I can pinpoint which request caused an error without leaking secrets.

### A cut closes its connection

The idle guard's `503` and the body ceiling's `503` carry `Connection: close`: the server closes the connection as soon as the answer is written, instead of holding it for the guard plus the connection's own margin (about 18 s at the default) (`-018`, DEC-1640 A7 point 7).

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                 | Status |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-LOG-RUNTIME-001        | CSS cache hit produces no console output                                                                                                                                                                  | ✅     |
| CLI-LOG-RUNTIME-002        | CSS compilation (first compile) logs at debug level only                                                                                                                                                  | ✅     |
| CLI-LOG-RUNTIME-003        | JS asset serving produces no console output                                                                                                                                                               | ✅     |
| CLI-LOG-RUNTIME-004        | CSS errors still log at error level                                                                                                                                                                       | ✅     |
| CLI-LOG-RUNTIME-005        | No "Press Ctrl+C to stop the server" message after startup                                                                                                                                                | ✅     |
| CLI-LOG-RUNTIME-006        | A request the server gives up on at its idle guard logs one warning naming the method, the route, the status it answered, a time never below the guard, and the guard, every time it happens              | ✅     |
| CLI-LOG-RUNTIME-007        | `SOVRIUM_REQUEST_IDLE_TIMEOUT_S` widens the idle guard so a slow answer reaches the caller; a value above 255 seconds is refused at start, naming the variable                                            | ✅     |
| CLI-LOG-RUNTIME-008        | A request still running when the idle guard fires is answered `503` with a `Retry-After` header and the API error envelope before the connection closes, never a dropped connection                       | ✅     |
| CLI-LOG-RUNTIME-009        | A request whose body is still arriving steadily is never cut by the idle guard, however long the body takes, and its handler answers it                                                                   | ✅     |
| CLI-LOG-RUNTIME-010        | A request whose body stops arriving is answered `503` by the idle guard, counted from the last byte received, and the cut is logged                                                                       | ✅     |
| CLI-LOG-RUNTIME-011        | A body trickling in below 1 KiB per second does not count as arriving: the idle guard answers it `503` and the server closes the connection soon after, however long the client keeps trickling           | ✅     |
| CLI-LOG-RUNTIME-012        | On a route whose answer streams without a deadline, the AI chat stream, a request body trickling in below 1 KiB per second is answered `503` by the idle guard and its connection closed, never held open | ✅     |
| CLI-LOG-RUNTIME-013        | A request cut by the idle guard in the middle of its body leaves one warning and nothing else in the log: no error line, no stack, no report prompt for the body its handler could no longer read         | ✅     |
| CLI-LOG-RUNTIME-014        | A request whose body has arrived in full is answered by its handler however long it works, never cut by the idle guard                                                                                    | ✅     |
| CLI-LOG-RUNTIME-015        | A `POST` that carries no body is governed by the idle guard like a `GET`: its slow handler is answered `503` with a `Retry-After` header, never a dropped connection                                      | ✅     |
| CLI-LOG-RUNTIME-016        | An API request whose body has arrived in full but whose handler is still working at `API_TIMEOUT_MS` is answered `504` by the API deadline, not `503` by the idle guard                                   | ✅     |
| CLI-LOG-RUNTIME-017        | A request whose body is still arriving at `API_TIMEOUT_MS` is answered `503`, never `504`, and logs one warning naming `API_TIMEOUT_MS` as the limit that cut it, not the idle guard                      | ✅     |
| CLI-LOG-RUNTIME-018        | Once the idle guard has answered `503`, the server closes the connection as soon as the answer is written, not seconds later                                                                              | ✅     |
| CLI-LOG-ACCESS-001         | `LOG_LEVEL=debug` logs method, path, status, and duration per request                                                                                                                                     | ✅     |
| CLI-LOG-ACCESS-002         | Static asset paths (`/assets/*`) excluded from access log                                                                                                                                                 | ✅     |
| CLI-LOG-ACCESS-003         | Default log level produces no access log                                                                                                                                                                  | ✅     |
| CLI-LOG-ACCESS-004         | Access log format includes the request duration: `<-- METHOD /path STATUS TIMEms`                                                                                                                         | ✅     |
| CLI-LOG-ERROR-001          | Server 500 errors include method and path in log                                                                                                                                                          | ✅     |
| CLI-LOG-ERROR-002          | Page rendering errors use `logError` (not `Console.error`)                                                                                                                                                | ✅     |
| CLI-LOG-ERROR-003          | Auth errors don't leak passwords or tokens                                                                                                                                                                | ✅     |
| CLI-LOG-RUNTIME-REGRESSION | Regression test covering the full silent-runtime-access-log-and-errors workflow                                                                                                                           | ✅     |

### Implementation References

- Logger types: `src/infrastructure/logging/logger.ts` (StartupPhase, StartupSummary, logDebug, logError)
- Duration formatting: `formatDuration()` in `src/infrastructure/logging/logger.ts`
- Server startup: `src/infrastructure/server/server.ts` (createServer, collectInfraPhases, createHonoApp, onError)
- Static assets: `src/infrastructure/server/route-setup/static-assets.ts` (silent on success, `logError` on failure)
- Lifecycle: `src/infrastructure/server/lifecycle.ts`
- Request access log middleware: `src/infrastructure/server/middleware/request-logger.ts` (excluded prefixes: `/assets/`, `/favicon`)
- Page routes: `src/presentation/api/pages/page-routes.ts` (rendering errors go through `logError`)

### Notes

- **A quiet journal (CLI-LOG-OUTPUT-025/-026/-027, CLI-LOG-WARNINGS-021)**: a boot line earns its place by being about this app, the rule the banner follows. A sweep that deleted nothing prints nothing, at any log level: not `debug` either, since `NODE_ENV=development` turns `debug` on and a developer's terminal is where zero lines are noise. One line when it deleted something, one when it failed; the sweep still runs. The `[scheduler] hourly maintenance runs at minute N (…)` line names only the hourly jobs the app has: form drafts for a form with `saveAndResume` on, the failure roll-up for `automations`, the account purge for `auth`; an app with none prints no line, though the draft sweep keeps running for drafts a removed form left. The missing-`BASE_URL` hreflang advice is a `⚠` row of the `start` banner like every other boot warning, and is not printed at all in a dev session (`sovrium dev`, the template preview), where no crawler reads the pages. `[server] listening on <url>` is printed in every mode.
- **A request the idle guard gives up on is answered, not dropped (CLI-LOG-RUNTIME-006/008)**: Bun's own socket timeout closes the connection without writing a byte, so a reverse proxy in front would read `EOF` and answer its own `502`. The server therefore keeps its own deadline at `SOVRIUM_REQUEST_IDLE_TIMEOUT_S`, measured from the moment its handler receives the request: when it passes, the caller gets `503` with `Retry-After` and the API error envelope (`code: SERVICE_UNAVAILABLE`), and the warning names that status and a time that is never below the guard. Bun's socket timeout stays as a backstop a few seconds behind, for the case where the process is too busy to answer at all. The handler is not cancelled: a run the guard gave up on still completes, and its own answer is discarded. The guard's default is 10 s.
- **The idle guard measures silence, not duration (CLI-LOG-RUNTIME-009/010)**: the guard's deadline counts from the last byte of the request body received, or from arrival for a request with no body, and each chunk of the body starts it again. A caller on a slow link sending a large body (a form with files, a record with an inline attachment, an import, a gateway's batch) is never answered `503` while its bytes are still arriving; a body that stops arriving for longer than the guard is cut like any other silence. The two bucket upload routes keep their own stall limit and ceiling while the file arrives (see US-BUCKETS-CORE-OPERATIONS-002), and the chat's transcription route waits on its speech engine under the engine's own deadline (see the voice-input story): the guard steps aside on those routes for as long as their own deadline runs.
- **A trickle is not a body (CLI-LOG-RUNTIME-011/012)**: a part of the body counts as activity only once at least 1 KiB per second of the guard has arrived since the last part that counted (10 KiB at the default guard). An honest body, even on a poor mobile link, arrives far faster; a client sending a byte every few seconds to hold a connection open is answered `503` at the guard, and its connection is closed. Routes whose answer streams for long (the AI chat stream, realtime presence, the telemetry ingest) keep that floor on their request body, which must also arrive within `API_TIMEOUT_MS`.
- **What the specs hold slow (CLI-LOG-RUNTIME-006/008/014/015/016)**: a PostgreSQL table the spec itself locks for a set time, so a read, an addition or a bare `POST` restore of it waits exactly that long and only the limit under test can answer first. A synchronous webhook cannot serve for these: it answers `202` with its run two seconds before the earlier of the idle guard and the API deadline (DEC-1794), so neither limit ever answers it. CLI-LOG-RUNTIME-007 does use a webhook: behind its widened guard the run ends inside the answer budget and its own answer reaches the caller.

- Duration formatted: `<1000ms → "320ms"`, `≥1000ms → "1.2s"`
- Warnings grouped before success phases; `✓` prefix for success, `⚠` for warnings
- Warnings are informational, not errors; the email-disabled warning surfaces only when email is LOAD-BEARING and SMTP is unconfigured (e.g., "Email sending disabled — SMTP not configured (set SMTP_HOST to enable)")
- **Load-bearing email (CLI-LOG-WARNINGS-001 / -008)**: declaring an email-sending capability is not enough. The warning fires for a magic-link strategy, for email OTP (`auth.emailTemplates.emailOtp` present), for `emailAndPassword` with `requireEmailVerification: true`, and for an `email` automation action: the cases where no SMTP means a user cannot do something. A **bare** `emailAndPassword` app is not one of them: passwords remain the credential, and the recovery links that would need SMTP are pruned when it is unconfigured. A warning about nothing trains an operator to skim the ⚠ block, the one part of the banner that must never be skimmed.

- **Config-gated banner lines**: a banner line earns its row by being about THIS app. Four lines are gated on what the config declares rather than on what the environment happens to hold — the admin-console locator (CLI-LOG-OUTPUT-013/014/015, gated on the console being served AND `auth` being declared), the storage phase (CLI-LOG-OUTPUT-016/017, gated on a bucket / attachment field / file-upload form field), the AI-disabled warning (CLI-LOG-WARNINGS-009/010, gated on an agent / `ai-*` field / `ai` automation action / AI page component) and the ephemeral-key warning (CLI-LOG-WARNINGS-011, gated on `connections[]`).
- **The IP-hash salt needs no configuration**: it is derived from the install's persisted root secret (`resolveIpHashSalt` in `src/infrastructure/forms/ip-hash.ts`), so it is high-entropy, unique to the install and stable across restarts, and no banner line is about it.

- Debug output uses existing `logDebug()` which checks `LOG_LEVEL=debug` or `NODE_ENV=development`; all diagnostic logs (CSS compiler, schema initializer, bootstrap admin, migrations) are at debug level
- The CSS compiler (`compileCSS()`) logs `[CSS] Compiled and cached` and `[CSS] Cache hit` at debug level, so the route logs nothing itself
- "Press Ctrl+C" is universal knowledge and adds no value to startup output
- Access-log middleware uses Hono's `MiddlewareHandler` pattern (async with `next()`); format inspired by Koa/Fastify: `<-- GET / 200 12ms`
- `logError()` is synchronous internally (uses `Effect.runSync`), so no `.catch()` needed. Its rendered format is **environment-dependent** (US-CLI-SERVER-LOGGING-JOURNAL): `HH:MM:SS Error: [server] GET /path → 500` in development (the journal shape — CLI-LOG-JOURNAL-005/-010) and `[<ISO>] [ERROR] [server] GET /path → 500` in production (CLI-LOG-JOURNAL-006). The source tag is lowercase in both (CLI-LOG-JOURNAL-008).
- Auth error sanitization relies on not passing raw request bodies to log functions
- **Mode banner (CLI-LOG-OUTPUT-008)**: a `✓ Mode: {development|production}` phase line is in the banner so the active `NODE_ENV` posture is always visible at a glance. `NODE_ENV` unset is treated/displayed as `development`.
- **Security-warning gating — "silent in dev, loud in prod via banner"**: the `⚠️ NODE_ENV is not set…` insecure-env warning from `warnIfInsecureEnv` is **suppressed** when `NODE_ENV` is unset or `development` (CLI-LOG-WARNINGS-004) and surfaced **LOUD** as a structured `⚠` StartupPhase banner line in a production-risk posture (CLI-LOG-WARNINGS-006) — never as a raw pre-banner `console.warn`.
- **Root-secret contract**: `SOVRIUM_ENCRYPTION_KEY` is the root secret for all cryptographic purposes and is **provisioned rather than demanded** — env var, else `<dataDir>/encryption-key`, else generate-and-persist at mode 0600, else fail loud (CLI-ZEROCONF-005..009). There is either a real per-install secret or an error — never a third thing (CLI-LOG-WARNINGS-005/006).
- **No raw dumps (CLI-LOG-CLEANUP-001)**: no `DEBUG`-prefixed JSON or checksum dump is printed at any level, `LOG_LEVEL=debug` included. The legitimate migration/checksum trace lines are debug lines (CLI-LOG-OUTPUT-009 hides them at the default level; CLI-LOG-VERBOSE-005 reveals them).
- **Better Auth users-table check (CLI-LOG-OUTPUT-010)**: the two `[ensureBetterAuthUsersTable]` traces are debug lines, so the happy path is silent at the default level and readable with `LOG_LEVEL=debug`. A missing table, a missing id column or an incompatible id type still fails loudly, because each is a configuration error that blocks the boot.

- **Admin display in banner (CLI-LOG-OUTPUT-011)**: shows the operator who can administer the running instance, side-by-side with `✓ Database` and `✓ Storage`. Three rendering branches:
  - **Admin exists** → `✓ Admin: <email>` after `✓ Database` (lowest-`id` admin user, stable across reboots).
  - **No users yet** → the bootstrap-token banner from `bootstrap-banner.ts` is the source of truth (`⚠ No admin user — claim one within 1 hour …` + token footer). The admin phase is silent on this branch to avoid two competing "no admin" messages.
  - **Users exist but none have role `admin`** → `⚠ No admin user — provision one via 'sovrium admin create'` (operator self-recovery — see `cli/commands/admin.md`).
  - **`app.auth` undefined** → no admin concept; the phase is silent.
  - **The admin lookup counts every admin-equivalent role (CLI-LOG-WARNINGS-012)**: the account `AUTH_ADMIN_EMAIL` / `AUTH_ADMIN_PASSWORD` bootstraps carries the built-in `admin` role, so in an app that declares its own roles the lookup counts that role beside the app's highest custom role, and a freshly created admin is named rather than reported missing.
- **Open sign-up exposure (CLI-LOG-WARNINGS-013..016)**: sign-up is closed by default, so the warning fires only for an app that writes `allowSignUp: true` and grants the new-account role an operation on a table. The engine does not refuse the config (an open community app is a legitimate design); it says so at every boot, naming the role, the tables and the operations, and how to close it. The tables are found with the same permission evaluator the records API uses, applied to the role new accounts receive.
- **Public-directory line**: the `./public/` directory next to the config file is the default (`resolveDefaultPublicDir` in `src/cli/commands/option-parsing.ts`), and the banner prints `✓ Public directory: ./public` only when the resolved directory exists on disk (`collectPublicDirPhases`). See `cli/serving-static-assets.md` (CLI-SERVE-STATIC-001 / CLI-SERVE-STATIC-003 / CLI-SERVE-STATIC-018) for the resolution chain and the opt-out forms.

## US-CLI-SERVER-LOGGING-JOURNAL: Development Journal Format

**As a** developer running `sovrium start --watch` locally,
**I want to** have everything printed after the startup banner — the `[watch]` loop and the structured runtime lines alike — to share one flush-left `HH:MM:SS [tag] Sentence` grammar with no blank lines between entries,
**so that** a boot and a morning of saves reads as a single scannable journal instead of three competing shapes separated by stray blank lines.

### Why one grammar

A `--watch` session interleaves lines from several emitters: the watch loop, the structured runtime lines and the refusal reports. Blank lines and spacing are an **adjacency** property across those emitters, which no per-literal lint can catch, so this story is pinned by whole-buffer specs.

### The contract

| Element        | Rule                                                                                                                                                                                                                                                            |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Line           | `HH:MM:SS [tag] Sentence` — flush left (T12), local 24-hour clock zero-padded, one space, one lowercase bracketed tag (T34), one space, a capitalised sentence                                                                                                  |
| Clock          | Local time of emission. One shared `formatClock(date)`; the structured sink passes the `date` that Effect's `Logger.make` already hands it                                                                                                                      |
| Blank lines    | One between the banner's `→` locator and the first journal line — the banner's own closing blank (T13). **None** inside the journal. Never trailing, never two                                                                                                  |
| Duration       | `formatDuration` only: `247ms`, `1.2s`, no space before the unit (T27)                                                                                                                                                                                          |
| Glyphs         | None (T11). `✓`, `⚠` and `→` stay banner furniture                                                                                                                                                                                                              |
| Severity       | The word after the clock — `HH:MM:SS Warning: …` / `HH:MM:SS Error: …` — on stderr, never a hue and never a glyph (T3)                                                                                                                                          |
| Multi-line     | A report arriving as several lines is SPLIT, never pasted: each non-empty line becomes its own entry under one shared clock and tag, blank rows are dropped rather than emitted, and the severity word rides on the FIRST entry alone — never `Error: … Error:` |
| Lines per save | Two when the save succeeds, and deliberately so: the `Config changed` line narrates the start (T6) and the `Server reloaded in …` line is its closing statement. A refused save closes with its report instead                                                  |
| Production     | `[<ISO>] [<LEVEL>] <message>`, debug/info to stdout, warn/error to stderr                                                                                                                                                                                       |

The dev/production split is decided by `isProduction()`
(`src/infrastructure/process/env.ts`) and by nothing else. `NODE_ENV` unset — what
a local `sovrium start --watch` gives a developer — is development, so the journal is what
they see without configuring anything. TTY detection is explicitly **not** the
gate: a piped dev session and an interactive one must produce the same bytes, or
the specs below could not read them.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                    | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-LOG-JOURNAL-001        | Every journal line matches `^\d{2}:\d{2}:\d{2} \[[a-z-]+\] \S`: flush left, clock prefix, lowercase tag                                                                                                      | ✅     |
| CLI-LOG-JOURNAL-002        | No two consecutive blank lines anywhere in a boot-plus-two-saves session                                                                                                                                     | ✅     |
| CLI-LOG-JOURNAL-003        | Exactly one blank line between the banner `→` line and the first journal line; zero from `listening on` to the last `Server reloaded`                                                                        | ✅     |
| CLI-LOG-JOURNAL-004        | `Server reloaded in <n>ms` is formatted by `formatDuration`: no space before the unit, `s` at or above 1000 ms                                                                                               | ✅     |
| CLI-LOG-JOURNAL-005        | With `NODE_ENV` unset, `[server] listening on` carries the clock prefix and neither an ISO date nor `[INFO]`                                                                                                 | ✅     |
| CLI-LOG-JOURNAL-006        | With `NODE_ENV=production`, the same line is byte-exact `[<ISO>] [INFO] [server] listening on <url>`                                                                                                         | ✅     |
| CLI-LOG-JOURNAL-007        | No line in the session carries trailing whitespace                                                                                                                                                           | ✅     |
| CLI-LOG-JOURNAL-008        | Every bracketed source tag is lowercase: `[SERVER]` never appears, including on the port-in-use path                                                                                                         | ✅     |
| CLI-LOG-JOURNAL-009        | A full restart's `[server] stopped` and its second `listening on` obey the same journal grammar                                                                                                              | ✅     |
| CLI-LOG-JOURNAL-010        | A development warning reads `HH:MM:SS Warning: …` and is written to stderr                                                                                                                                   | ✅     |
| CLI-LOG-JOURNAL-011        | A config refused during `--watch` prints one stamped entry per line, no blank rows, `Error:` on the first entry only, and the previous server still answers 200                                              | ✅     |
| CLI-LOG-JOURNAL-012        | With SMTP unconfigured in development, an undeliverable message reaches the journal as stamped rows: a headline, `To:`, `Subject:`, the body, and one `Link: <url>` row per URL                              | ✅     |
| CLI-LOG-JOURNAL-013        | In production the same message keeps the existing one-line `skipped sending to "…" with subject "…"` notice, with no body and no `Link:` row                                                                 | ✅     |
| CLI-LOG-JOURNAL-014        | When the public origin is not loopback, an undeliverable message is one notice naming the recipient, the subject and `SMTP_HOST`, with no body, no `Link:` row and no reset link, even with `NODE_ENV` unset | ✅     |
| CLI-LOG-JOURNAL-015        | The same one-line notice is printed on a loopback server behind a declared reverse proxy (`TRUSTED_PROXY_HOPS` set)                                                                                          | ✅     |
| CLI-LOG-JOURNAL-016        | The same one-line notice is printed on a public origin even when `SOVRIUM_ALLOW_INSECURE` relaxes the transport                                                                                              | ✅     |
| CLI-LOG-JOURNAL-REGRESSION | Regression test covering boot, a hot save, a full-restart save, a refused save, and the production shape                                                                                                     | ✅     |

`-002`, `-003`, `-007`, `-008` and `-011` are **absence** assertions. Each one first
asserts the banner, the `listening on` line and both `Server reloaded` lines are
present in the captured buffer, so an empty capture — a crashed CLI, a harness
that read the wrong stream — fails loudly instead of passing vacuously.
`-001` asserts the clock with `\d{2}:\d{2}:\d{2}` and never a literal time. `-011` adds two
positive controls of its own: the refusal headline must be present in the slice
before any "no blank rows" claim is made, and the previous server must still
answer `200` — a refused save that took the listener down would otherwise pass a
grammar check on a report nobody could act on.

### Implementation References

- Journal formatter: `src/infrastructure/logging/cli-output.ts` — `formatClock(date)` (local 24-hour, zero-padded), the journal line formatter and the stdout/stderr emitters. The formatter takes the `Date` rather than reading a clock itself, which makes it unit-testable against a fixed instant.
- Watch emitters: `src/cli/commands/start-watch.ts` and `src/cli/commands/reload-server.ts` — every `[watch]` line goes through the formatter, and the reload duration through `formatDuration` (CLI-LOG-JOURNAL-001/002/003/004/007).
- Multi-line reports: the journal printer splits its text on `\n`, trims each row and drops the empty ones, stamping every survivor with one clock; the severity word is rendered once, on the first row (CLI-LOG-JOURNAL-011).
- Structured sink: `stdoutLogger` in `src/infrastructure/telemetry/observability-runtime.ts` — branches on `isProduction()`: `HH:MM:SS <message>` on stdout and `HH:MM:SS Warning: <message>` / `HH:MM:SS Error: <message>` on stderr in development, the `[<ISO>] [<LEVEL>]` shape in production (CLI-LOG-JOURNAL-005/006/010). The OTLP export hangs off the runtime, not off this sink.
- Lifecycle lines: `[server] listening on …` and `[server] stopped` in `src/infrastructure/server/server.ts` go through `logInfo`, so they follow the sink (CLI-LOG-JOURNAL-009).
- Undeliverable messages: `src/infrastructure/email/email-service.ts` (CLI-LOG-JOURNAL-012/-013 — development writes the message as a multi-line journal entry: a headline row, then `To:`, `Subject:`, the body, and one `Link: <url>` row per URL. Production writes one line naming the recipient and the subject, with neither body nor link: a production log is retained and read by people who are not the developer, and a reset link is a bearer credential. The synthetic `noop:email-disabled` message id is returned in both branches, so Better Auth and the automation flows still resolve cleanly)

- Standard: `docs/architecture/patterns/terminal-language.md` — T3 (severity is a word and a stream), T6 (stream narrates starts; a save's result closes it), T11 (no glyphs outside a banner), T12 (banner indents, stream is flush left), T13 (exactly one blank line between blocks), T27 (durations, no space before the unit), T34 (a bracketed lowercase source tag belongs on interleaved streams).
- Consuming user story: `cli/starting-server.md` — `CLI-START-WATCH-001..009` and `CLI-START-WATCH-DEV-*` assert what the watch loop _does_; this story asserts what it _looks like_. The two meet at `[watch] Server reloaded`, whose duration format is set here.

## US-CLI-SERVER-LOGGING-JSON-FORMAT: JSON Log Format

**As a** operator shipping a Sovrium instance's output to a log collector — journald with a JSON reader, Loki, Vector, a hosting platform's log drain,
**I want to** switch the server's output to one JSON object per line,
**so that** the collector indexes level, time and attributes without a regular expression that breaks the day a message changes.

### The contract

`SOVRIUM_LOG_FORMAT` accepts `text` (the default — every shape described above, development journal and production line alike) or `json`. Any other value refuses the boot with exit `1`, naming the variable and
the two accepted values.

Under `json`, **every** non-empty line the server process writes is one JSON
object — the startup banner included, because one plain line in a JSON stream is
a parse error in every collector that reads it:

| Key        | Value                                                                                    |
| ---------- | ---------------------------------------------------------------------------------------- |
| `time`     | ISO 8601 instant of the record                                                           |
| `level`    | `debug`, `info`, `warn` or `error`                                                       |
| `message`  | The message, without the terminal decoration (no clock prefix, no `[LEVEL]` bracket)     |
| other keys | The record's structured attributes, after the same secret redaction the OTLP export uses |

The stream split is the same: `debug` and `info` on stdout, `warn` and `error`
on stderr. An attribute whose key collides with `time`, `level` or `message`
never overwrites it. Redaction happens before the line is serialised, through the same `redactLogAttributes` every path into the sink uses, so a credential
in an attribute reads `[redacted]` in JSON exactly as it does in the exported
record; the serialiser itself is unit-tested for that.

`json` is independent of `NODE_ENV` and of `LOG_LEVEL`: it changes how a record
is written, never which records are written.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                      | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-LOG-JSON-001               | With SOVRIUM_LOG_FORMAT=json, every non-empty line on stdout and stderr is one JSON object with string time, level and message | ✅     |
| CLI-LOG-JSON-002               | The listening record is an info object on stdout whose time is ISO 8601 and whose message names the bound URL                  | ✅     |
| CLI-LOG-JSON-003               | The structured attributes of a record are top-level keys of its object, as request.id is on an access-log record               | ✅     |
| CLI-LOG-JSON-004               | A warning is a warn object written to stderr and never to stdout                                                               | ✅     |
| CLI-LOG-JSON-005               | An unknown SOVRIUM_LOG_FORMAT refuses the boot with exit 1, naming the variable                                                | ✅     |
| CLI-LOG-JSON-FORMAT-REGRESSION | A JSON-format boot, request and warning are all machine-readable, and a bad format value stops the boot                        | ✅     |

`-001` is an absence-of-plain-text assertion, so it first asserts that the
capture holds the listening record and at least one record from the banner; an
empty capture fails instead of passing. `-004` triggers its warning by pointing
`SOVRIUM_LOCK_DIR` below a regular file, which the server reports and survives.

### Implementation References

- Sink: `stdoutLogger` / `formatStdoutLogLine` in `src/infrastructure/telemetry/observability-runtime.ts` — a third shape beside the journal and the production line, chosen by the format and not by `isProduction()`
- Banner and phases: `src/infrastructure/logging/startup-summary.ts` and `renderStartup` in `src/infrastructure/server/server.ts` — under `json` each banner row is emitted as an `info` record instead of decorated text
- CLI output helpers that write directly: `src/infrastructure/logging/cli-output.ts`
- Env model: `src/domain/models/process-env/server-lifecycle.ts` (`SOVRIUM_LOG_FORMAT`)
- Spec harness: `extractPortFromCliOutput` in `specs/fixtures/cli.ts` matches `http://<host>:<port>` anywhere in the output, so a JSON listening record still yields the port
- E2E spec: `specs/cli/server-logging/json-log-format.spec.ts`
