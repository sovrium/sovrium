# AGENTS.md - Sovrium

> The instructions every AI coding agent works under here, whatever the tool; a person can read them too. Only what binds on every turn; the long forms are in [`docs/architecture/claude-md/`](docs/architecture/claude-md/). `CLAUDE.md` imports this file and adds what only Claude Code needs. **Never write an `@`-prefixed path outside backticks here**: some tools import it, recursively (the `Instruction Budget` gate fails on one).

## How to work here

1. **Plan and review before any work**: no code before a person has read the plan (criterion, files, owner, proof, out of scope); then review the diff.
2. **Work through the owning role**: each surface has one owner (table in `CLAUDE.md`), whose file in `.claude/agents/` is the prompt. One role at a time.
3. **Follow the product rules**: simple, accessible, performant, secure, for people and for AI.

- **Procedures**: `docs/contributing/playbooks/`. `contribute` starts from a `status:ready` issue, `open-pr` ends. For people: `CONTRIBUTING.md`.
- **Rules**: `docs/contributing/rules/`. If your tool does not load them by path, read its index, then the rules of the files you touch.
- **Your gate is `bun run gates:lane`.** What Claude Code's hooks refuse, and what checks it in another tool: `docs/contributing/guards.md`.
- **Write in your own worktree and branch**: `bun run worktree new <type>/<slug>` (playbook `worktree`).

## Project Context

Sovrium is a **configuration-as-code interpreter**: it reads a config file and generates and runs a complete app plus its operational tooling. The self-hosted product is **config-code-only** with a **read-only operational data console** (ADR-022); the free desktop app is an AI chat editor: a person describes their business, their AI (local model, own key or Cloud AI) edits that FILE through typed operations (ADR-036, ADR-092). Vision: `docs/vision/VISION.md`. Status: feature-complete MVP in production hardening; `SPEC-PROGRESS.md` (generated) says what ships. Never quote the `test.fixme()` count, count it: `grep -rE "^\s*test\.fixme\(" specs/ | wc -l`. Long form: `docs/architecture/claude-md/project-context.md`.

## Quick Reference

**Version**: 0.53.0
**License**: BSL 1.1, all features free self-hosted (no `.ee.` files, no license keys). **Change Date**: 2030-12-31 (then Apache 2.0). Copyright ESSENTIAL SERVICES (`LICENSE.md`, `TRADEMARK.md`); commercial: license@sovrium.com.
**Monetization** (ADR-020): the engine and the desktop AI chat editor on a local model or own key are free (D1: never gate operator compute); Cloud (hosting, managed AI, team/remote-MCP editing), Partner, Builder are paid. Two bans: **no visual config editor (but a hand rename, ADR-092 A4), and no AI config editor outside the desktop**; **never a config-mutation transport over HTTP** in the self-hosted product (ADR-041).
**Runtime**: Bun 1.5.0 (NOT Node.js)
**Distribution**: standalone binary (primary), desktop app (Tauri 2), Docker, Homebrew; npm is deprecated.

## Core Stack

| Technology | Version |
|---|---|
| **Bun** | 1.5.0 |
| **TypeScript** | ^6.0.3 |
| **Effect** | 4.2.1 |
| **Effect Schema** | 4.2.1 |
| **Hono** | 5.0.3 |
| **YAML parsing** | native (`Bun.YAML`) |
| **Better Auth** | 1.7.31 |
| **Drizzle ORM** | 1.0.0-rc.6 |
| **React** | ^19.3.1 |
| **Base UI** | ^1.10.0 |
| **shadcn/ui** | pinned registry snapshot |
| **Tailwind CSS** | ^4.3.5 |
| **TanStack Query** | 5.108.9 |
| **TanStack Table** | 9.3.1 |
| **TanStack Virtual** | 3.15.4 |
| **@dnd-kit** | ^6.3.1 |
| **FullCalendar** | ^7.2.0 |
| **recharts** | 3.11.3 |
| **cmdk** | 1.1.1 |
| **react-day-picker** | 10.0.3 |
| **react-resizable-panels** | 4.27.5 |
| **Embla Carousel** | 8.6.0 |
| **input-otp** | 1.5.0 |
| **CodeMirror 6** | ^6.7.6 |
| **Tiptap** | ^3.35.3 |

What each library is for, its page under `docs/infrastructure/`, which are exact pins and lazy-only: `docs/architecture/claude-md/core-stack.md`. Validation is Effect Schema everywhere (Zod is gone).

- **The typecheck is `bun check`** (`bun run typecheck`, ADR-044). **`tsc` on PATH is TypeScript 7**, wrong for any emit; TypeScript 6 is addressed by path, `./node_modules/typescript/bin/tsc`, with `NODE_OPTIONS=--max-old-space-size=12288`.
- **Upstream source** (ADR-031): `bun run vendor:fetch` brings Effect, Better Auth, Drizzle, Hono and Bun at their pins into gitignored `vendor/`, to read for a detail; **never edit, never import** (`sovrium/no-vendor-import`). Paths: `core-stack.md`.

## Authorization

RBAC (admin, member, viewer by default) plus field-level read/write permissions per role. Unauthorized access returns **404** (anti-enumeration). One app, config and database; one organization, or many if declared (ADR-185). Guides: `docs/architecture/patterns/authorization-*.md`.

## Commands and their traps

Scripts are in `package.json`. The traps:

- **E2E is scoped to the change** (commands: `docs/contributing/rules/e2e-scope.md`). **Never set `SOVRIUM_FULL_REGRESSION`**, never call Playwright directly.
- **Snapshot baselines are minted only on the Linux runner** (`update-snapshots.yml`), never on macOS; snapshots live behind `requireSnapshotGate()` (`docs/contributing/rules/e2e-snapshots.md`).
- `bun test:unit` filters by pattern (`.test.ts`, `.test.tsx` only). `bun run test:cleanup` kills THIS worktree's stray Bun processes; `-- --all` is machine-wide and **unsafe**.
- `bun run license` stamps the copyright header a new `.ts`/`.tsx` needs. `bun run lint` runs `--max-warnings 0`, like the gate. drizzle-kit v1 has no `drop`.
- Live console: `bun run app:admin`, a template with `bun run app:template <slug>`; ports and the sign-in trap: `docs/contributing/rules/app-preview.md`.
- Shell: never judge a gate through a pipe (`| tail` returns `tail`'s status); never put backticks inside double quotes (they execute); brace a zsh variable before a colon (`"${rev}:path"`); `rg -r` means replace; search with `rg`.

## Quality gates

`bun run gates:lane` measures what your branch changed; `bun run progress` checks specs and user stories (`SPEC-PROGRESS.md`). **A red gate prints its contract's line in `docs/architecture/quality-gates.md`: read it before fixing.** Read counts off a gate's output, never off prose.

- **Effect Diagnostics** fails on ANY diagnostic, warning or message included; the only exception is a per-line `// @effect-diagnostics-next-line <rule>:off` with a stated reason. **Declaration Emit** catches TS7056/TS4023/TS4058, which a plain typecheck does not.
- `progress --strict` fails on errors and warnings, never on suggestions. Every `src/domain` source file needs a co-located `*.test.ts` (Test File Presence).

## Concurrent Agent Safety (CRITICAL - All Agents)

Other agents may have uncommitted work in the same checkout; these bind whenever work touches a shared checkout.

1. **NEVER use `git stash`**: it captures and silently destroys other agents' changes.
2. **Only commit files YOU changed**: `git add <file>...`; **never** `git add -A`, `git add .`, `git add --all`.
3. **Target quality checks at your own files** when possible.
4. **Leave everything else untouched**: no `git checkout -- .`, `git restore .`, `git clean -f`, `git reset --hard` on files you did not touch.

## Coding Standards

- Format with `bun fmt` (ADR-049); scripts format through `scripts/lib/format.ts`, never Prettier's API. **Copyright headers** on every `.ts`/`.tsx` in `src/`, `scripts/`, `specs/`.
- ES Modules only, extensionless imports, path aliases (`@/presentation/...`). Not Node, npm or CommonJS; no React Compiler (memoize by hand where it pays). `Effect.gen` for workflows, `Effect.DateTime` for dates.
- UI: `src/presentation/render/` and `src/presentation/design/`, plain Tailwind. A config-driven renderer takes its decoded config as props, never `HTMLAttributes`.
- Tests: unit `*.test.ts` co-located (Bun), E2E `*.spec.ts` in `specs/` (Playwright). Unit tests for domain models, scripts and pure utilities, not for presentation or use-cases (ADR-010). `test.step()` is mandatory in `@regression` tests.
- **Never `mock.module()`** an application module (it poisons Bun's module cache process-wide); use dependency injection. Sole exception: `mockDatabaseBarrel(overrides)` for `@/infrastructure/database`.

Long form: `docs/architecture/claude-md/coding-standards.md`.

### Commit Messages (Conventional Commits - REQUIRED)

- `feat:` minor, `fix:`/`perf:` patch, `!` or `BREAKING CHANGE:` major; `docs:`, `style:`, `refactor:`, `test:`, `chore:`, `ci:`, `build:` no bump.
- **Default to non-bumping types.** `feat:` is ONLY a new user-facing capability, `fix:` ONLY a correction of broken behaviour; configs, tests, refactors, DX, types, deps and docs never are, unless the user confirms. A commit that only adds a schema option another commit implements is `chore(<area>):`.
- **Never create a `release:` or `chore(release):` commit** unless the user asks.
- A `feat:`/`fix:`/`perf:`/breaking commit touching a **product path** (`PRODUCT_PATH_PREFIXES` in `scripts/release/analyze-commits.ts`) reaches the public changelog, so: **never mix product and non-product paths in one commit** (`specs/` may move with its `src/`); scope product commits by engine area (`fix(tables):`); **write their descriptions for a stranger** (no DEC/US/spec ids, customer names or batch labels). A false public line goes in `PUBLIC_CHANGELOG_EXCLUSIONS`; never edit `CHANGELOG.md`.
- `Closes #N` in the body closes the GitHub issue on `main`.

Unclear type, scope or split: playbook `classifying-a-commit`. Detail: `docs/architecture/claude-md/commits-and-releases.md`.

## Architecture Principles

Presentation → Application → Domain ← Infrastructure. Application never reaches infrastructure for **behaviour** (a Layer named at a composition seam, error types, logging and pure utilities are fine). Layers are held by `eslint-plugin-boundaries` (never widen `APPLICATION_INFRASTRUCTURE_ALLOWLIST`: add a port) and `no-restricted-imports`; `eslint-plugin-functional` binds domain and application only. Where a file goes is derivable: `docs/contributing/rules/layout.md`, or `bun run scripts/drift/check-layout.ts --explain <path>`; the file-structure doc is generated, never hand-edited. Long form: `docs/architecture/claude-md/architecture-notes.md`.

## Ecoconception

Performance- and comfort-first by default; ecoconception is an opt-in operator posture via `ECO_*` env vars, NEVER `app.eco.*` schema (ADR-023). Sovereignty defaults stay (SQLite, local storage, Ollama, local-first AI).

- **R1**: smallest modern codec plus lazy loading, never inline base64. Committed static assets are AVIF (social-card images must NOT be); the runtime transform emits WebP (never restore an AVIF default there).
- **R2**: new client code prefers existing islands; heavy editors load through `React.lazy`.
- **R3**: AI and speech-to-text calls go through the provider precedence resolver; never hard-code a cloud provider.

## Config Surface

The schema declares **what the app is and does**; the engine decides **how and when**; operator tuning is an **env var**; per-user UI state is engine behaviour, never config (ADR-069).

- **C1**: add a schema key only if the business owner would recognise it as a statement about their app and no single right value exists; an infrastructure-named key needs a `business` row in `scripts/baselines/infrastructure-key-allowlist.json`.
- **C2**: never add a key that switches off a reader's affordance (`sortable: false`) or lists their choices.

## Pre-Launch Security

Checklists: `docs/architecture/patterns/pre-launch-security-checklist.md`, `per-app-security-baseline.md`.

- **S1**: an API route authenticates before sensitive logic (`requireSession`), checks object-level access, and answers **404** when unauthorized.
- **S2**: HTML from user or record data goes through the single `sanitizeRichTextHTML` (`@/domain/kernel/sanitize/html-sanitization`); never a second sanitizer, never `dompurify` under SSR.
- **S3**: runtime SQL binds values (`sql\`${value}\``) and validated identifiers (`sql.identifier()`); `escapeSqlString` is for DDL only.
- **S4**: no `process.env`/`Bun.env` in `src/presentation/islands/`; never raw DB rows from a route (shape through `src/domain/models/api/`); never log secrets. A DOM-sourced value reaching `location.*`, `src`, `href` or `action` goes through `toSafeRedirectPath` or `toSafeAssetUrl`; a `mailto:`/`tel:` through `toSafeContactAddress`.
- **S5**: user data needs GDPR export and erasure coverage; erasure hard-deletes.
- **A vulnerability is never a public issue** (nor a comment or commit message): it is a private draft security advisory (`SECURITY.md`).

## Effect

Contract and enforcement: `docs/architecture/patterns/effect-conventions.md`.

- **E1**: a use-case returns an `Effect` with its `R` declared; it never `provide`s a Live layer and never `run`s (`Effect.provideService` for ONE tag is the test seam).
- **E2**: anything that can reject goes through `Effect.tryPromise` with a typed `catch`; `Effect.promise` only for a total thunk, said at the call site (`@total` or `// effect-promise: total -- <reason>`).
- **E3**: a resource with a lifetime is a `Layer.effect` acquiring with `Effect.acquireRelease` (there is no `Layer.scoped` in Effect 4); no `start()`/`stop()` classes.
- **E4**: never cast the E or R channel: provide or declare the requirement.
- **E5**: every route error goes through `sanitizeError` (`runEffect` or `toErrorResponse`), never a bare `c.json({ error })`.
- **E6**: a swallowed failure is logged with its cause and a reason (`Effect.tapCause` before the swallow); every network egress uses `withFetchTimeout`, not `Effect.timeout`.

## Data loading and performance

The engine decides how and when data is read (ADR-067/068/073). Read `docs/contributing/rules/data-loading.md` and `server-capacity.md` before a read, island, write, navigation, admission, SQL change.

- **L1**: no loading, refresh, cache or navigation schema key.
- **L2**: reads via the page data plan and read use-cases as the caller; no loopback or mount fetch of drawn data.
- **L3**: writes via the announcing primitive (mutation id, receipt), applied by `applyWrite` only.
- **L4**: cache keyed by permission fingerprint, voided by write generations; never outside sources, SQL views, impure runs.
- **L5**: gate counts and bytes, report clocks: `bun run perf:check`.
- **L6**: the server computes; a window plus the true total; closed content unread.
- **L7**: refuse fast (`503`, `Retry-After`); cancel abandoned reads, never a started write.

## Published Docs Sync

Documentation lives beside the code and ships in the binary (ADR-035). Contract: `.claude/DOCS-SYNC.md`.

- **D1**: changing a **user-facing** schema option, CLI verb, env var or admin page puts the annotation or `*.docs.md` delta in the **SAME commit** as the code ("would an AI reading the manual now be wrong?").
- **D2**: the English website docs are generated from `sovrium docs --export` in the website's repository; a wrong English article is fixed HERE. French is authored there.
- **D3**: annotations and fragments are product paths and ship with the code; never document before the behaviour ships. Fragments are PUBLIC prose: no DEC/GD/US/spec ids, private hosts or customer names.

## Where to look

Index `.claude/docs-index.md`; how to change X: `docs/architecture/claude-md/how-to-change.md`; ADR-NNN is `docs/architecture/decisions/NNN-*.md`; patterns `docs/architecture/patterns/`; stack `docs/infrastructure/`; a framework's own `llms.txt`: playbook `framework-docs`.
