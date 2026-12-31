# Ecoconception, config surface, security and Effect standing rules — detail

> The long form of the root `CLAUDE.md` standing rules R1-R3 (ecoconception), C1-C2 (config surface, added 2026-11-24), S1-S5, E1-E6 and L1-L5 (data loading). Moved verbatim out of the root `CLAUDE.md` on 2026-09-26, which keeps every rule in condensed form; this is the reasoning behind each, read on demand.

## Ecoconception (Standing Rule)

Sovrium is **performance- and comfort-first by default**; ecoconception is a **first-class, opt-in** posture the operator switches on — the inverse of the former frugal-by-default contract. Eco stays operator-controlled via env vars (NOT schema), free, and measurable. See `docs/architecture/patterns/ecoconception.md`, [ADR 013](../../architecture/decisions/013-ecoconception-as-platform-property.md) (D3 superseded), and [ADR 023](../../architecture/decisions/023-performance-first-default-ecoconception-opt-in.md) (current contract).

**Experience-first by default**: the `ECO_*` frugality levers that trade experience for footprint default to the experience-first setting; operators **opt _in_** to frugality. Win-win choices that are _both_ smaller and faster (modern image codecs — AVIF for committed assets, WebP from the runtime transform; static-page cache; lazy-loaded islands) stay native — they are good engineering, not a frugality toggle. Eco posture lives in env vars, NEVER in `app.eco.*` schema.

**Sovereignty defaults are NOT eco levers (unchanged)**: `DATABASE_URL`→SQLite, `STORAGE_PROVIDER`→local, `AI_PROVIDER`→Ollama, and `ECO_AI_PROVIDER_PRECEDENCE`→local-first are digital-sovereignty convictions kept as-is (they also cut footprint, but they are not the thing being inverted).

Env-var table and current code defaults: `docs/architecture/patterns/ecoconception.md`.

**Standing rules every Claude session inherits** (engineering/sovereignty defaults — they survive the inversion; any frugality-_over_-experience tradeoff is opt-in):

- **R1**: When adding image/asset handling, default to the smallest modern codec the producer can actually emit, plus lazy loading (win-win: smaller _and_ faster); never inline base64. **The split is ENCODE vs DECODE, and it is not an inconsistency to reconcile:**
  - **Committed static assets** (screenshots and imagery under `src/admin/` and any future app root) are **AVIF**. They are encoded once at authoring time by tooling that has an AV1 encoder, and every target browser _decodes_ AVIF. `scripts/drift/check-image-format-drift.ts` enforces this (`REQUIRED_RASTER_EXTENSION = '.avif'`) — do not relax it. Social-card (`openGraph`/`twitter`) images are the standing carve-out and must NOT be AVIF: crawlers do not reliably render it.
  - **The runtime transform pipeline** (`file.transformImage` → `storage/image-transform-live.ts`) emits **WebP**. It runs inside the shipped binary/container on Linux, where `Bun.Image`'s `bun` backend has **no AV1 encoder** and AVIF fails with `ERR_IMAGE_FORMAT_UNSUPPORTED`. AVIF is therefore not available as a runtime output at all — not a preference, a capability gap. Do not "restore" an AVIF default here, and do not reintroduce a codec preference list: it would encode fine on a macOS dev machine and fail in production, which is exactly the defect this replaced.
- **R2**: When adding new client-bundle code, prefer existing islands; new heavy editors require lazy-loading via `React.lazy`.
- **R3**: When adding AI calls, route through the provider precedence resolver (env-controlled, default `local-first`); never hard-code a cloud provider. Speech-to-text follows the same rule through its own endpoint: `STT_*` env vars point at one operator-run, OpenAI-compatible transcription server (or whisper.cpp), config states only `quality: 'fast' | 'accurate'`, and `ECO_AI_PROVIDER_PRECEDENCE` governs it unchanged — see [ADR-037](../../architecture/decisions/037-speech-to-text-external-openai-compatible-endpoint.md).

**ESLint enforcement**: `eslint/ecoconception.config.ts` — sonarjs perf/code-smell rules + react-perf JSX prop allocation rules + per-island `max-lines: 250` cap + `no-console`. These are engineering-quality rules and stay enforced regardless of the eco default. Rules ship as `'warn'` for v1.

## Config Surface (Standing Rule)

The app schema is the public contract an operator writes once and upgrades under ([ADR-039](../../architecture/decisions/039-config-stability-on-0x.md)). Since 2026-11-24 it holds only what the app is and does: its data, who may see and do what, its pages, automations, copy, brand and named integrations. Everything about how the engine runs the app is the engine's to decide, and every value that depends on the operator's machine, traffic or vendor is an environment variable. Decision record: [ADR-069](../../architecture/decisions/069-schema-declares-business-engine-owns-mechanics.md).

**Why.** About thirty option families had accumulated that tuned the engine (indexes, debounce, retry shapes, pools, statement timeouts, resource hints, hydration, search engine, AI provider, model and temperature, anti-spam and privacy switches, password bounds) or switched off a reader's affordance (`sortable`, `filterable`, `pageSizeOptions`, `clearable`, `persistSelection`). Each asked the author a question they could not answer, froze a behaviour the engine could otherwise improve, and widened the contract with no business meaning. The founder ruled them out on 2026-11-24, removed in one step without a deprecation release: ADR-039 D2r lists every key with its replacement.

**The business test** (ADR-069), applied before any schema key is added:

1. Would the owner of the business recognise the key as a statement about their app, in their own words?
2. Would two operators running the same app want different values because their machines, traffic or vendors differ? Then it is an environment variable (`src/domain/models/process-env/`, [how-to-change §8](./how-to-change.md#8-an-environment-variable)).
3. Is there one value right for everyone, or one the engine can derive from what the schema already says? Then it is engine behaviour, and no key and no variable is added.

**Standing rules every Claude session inherits**:

- **C1**: Apply the business test before adding a key. A key whose name matches an infrastructure pattern (a unit suffix such as `…Ms` or `…Bytes`; pacing and resilience words such as `debounce`, `retry`, `timeout`, `pool`; storage words such as `indexed`, `searchEngine`; loading words such as `hydrate`, `preload`, `refresh`; vendor words such as `provider`, `model`, `temperature`) fails `Infrastructure Key Census` unless the gate's allow-list, `scripts/baselines/infrastructure-key-allowlist.json`, holds a `business` row with a reason a reviewer can check. The exact pattern list is the gate's; read it there.
- **C2**: Never add a key that switches off a reader's affordance or lists the choices offered to them. What a reader arranges for themselves (column order and width, sort, filters, page size, collapsed sections, language) is remembered per reader by the engine and included in the GDPR export and erasure; where an affordance cannot apply, the engine decides from the field type or the declaration.

**Two cases already on record.** [ADR-023](../../architecture/decisions/023-performance-first-default-ecoconception-opt-in.md) D3 (win-win defaults stay native, with no toggle) and D5 (the eco posture is an `ECO_*` variable, never `app.eco.*`) are this rule applied to ecoconception. ADR-067 and ADR-068 apply it to data loading, refresh after a write and in-page navigation.

**Enforcement.** `Infrastructure Key Census` catches the names; `Config Compatibility` holds every removed key refused with its replacement named; the business test itself is review by `product-specs-architect`, the schema owner, and is not mechanical beyond the name patterns.

## Pre-Launch Security (Standing Rule)

Sovrium treats the pre-launch security baseline as a **standing concern** — the recurring "vibe-coded app" failure modes (exposed secrets, missing auth, broken object-level authorization, skipped input validation) must be designed out, not patched later. Full checklist with enforcement points: `docs/architecture/patterns/pre-launch-security-checklist.md` (codebase-level) and `docs/architecture/patterns/per-app-security-baseline.md` (deploy-time).

**Standing rules every Claude session inherits**:

- **S1**: When adding an API route, enforce authentication before sensitive logic (`Auth` Context.Tag + `requireSession`) and check object-level access; return **404** for unauthorized (anti-enumeration).
- **S2**: When rendering HTML from user/record data, sanitize via the single canonical `sanitizeRichTextHTML` (`@/domain/kernel/sanitize/html-sanitization`) — never add a second sanitizer, never use browser-only `dompurify` under SSR.
- **S3**: When building a runtime SQL query, use Drizzle parameter binding (`sql\`${value}\``) for values and `sql.identifier()`for validated identifiers;`escapeSqlString` is for DDL generation ONLY.
- **S4**: Never reference `process.env`/`Bun.env` in client-bundle code (`src/presentation/islands/`); never return raw DB rows from an API route — shape responses via the `src/domain/models/api/` Effect Schema definitions; never log secrets. A DOM-sourced value (`getAttribute`, `textContent`) reaching `location.*` or a URL-valued attribute (`src`, `href`, `action`) goes through `toSafeRedirectPath` or `toSafeAssetUrl` (`src/domain/kernel/url/`), the two canonical checks whose output CodeQL treats as clean; a `mailto:`/`tel:` address handed to the reader's program goes through the third, `toSafeContactAddress`, in `islands/runtime/follow-contact.ts` only.
- **S5**: When a feature touches user data, confirm GDPR export/erasure coverage; erasure must hard-delete, not soft-delete.

When adding API routes, HTML rendering, SQL, env usage, or auth logic, consult `pre-launch-security-checklist.md`. The `codebase-refactor-auditor` agent audits against it on every run.

## Effect (Standing Rule)

Effect's **vocabulary** was already right in this codebase — 60 `Context.Service` tags, zero v3 residue, a pure domain, 241 typed `tryPromise` sites. What it did not yet own was the **runtime**, the **lifecycle** and the **boundary**, and every rule below generalises a defect that shipped rather than a preference. Full contract with a real before/after per rule, the enforcement table, and the "what NOT to change" list: `docs/architecture/patterns/effect-conventions.md`.

**Standing rules every Claude session inherits**:

- **E1**: A use-case returns an `Effect` with its `R` declared. It never `provide`s a Live layer and never `run`s — the server runtime runs it. (`Effect.provideService` for ONE tag is the sanctioned test seam; whole-`Layer` binding belongs at the composition root.)
- **E2**: Anything that can reject goes through `Effect.tryPromise` with a typed `catch`. `Effect.promise` is for provably total thunks and **says so at the call site** — a `@total` JSDoc tag on the callee, or a `// effect-promise: total -- <reason>` line. The reason is required.
- **E3**: A resource with a lifetime is a `Layer.effect` whose body acquires with `Effect.acquireRelease`. No `start()`/`stop()` classes, no root `runFork` for cleanup. **There is no `Layer.scoped` in Effect 4** — `Layer.effect` IS the scoped constructor (it runs its effect under `Scope.provide(effect, scope)` and returns `Layer<I, E, Exclude<R, Scope>>`), so writing `Layer.scoped(...)` does not compile and "scoped layer" means the `Layer.effect` + `acquireRelease` pairing. Landed in W4 for the cron scheduler and the two pg `LISTEN` clients, which release on the server runtime's scope; `createStopEffect` is the socket drain plus `runtime.dispose()`.
- **E4**: Never cast the E or R channel. If `tsc` says a requirement is missing, provide it or declare it — a laundering cast is how a record-triggered automation came to silently no-op for a service its own merged layer never provided.
- **E5**: Every route error reaches the client through `sanitizeError` (`runEffect` or `toErrorResponse`). Never a bare `c.json({ error })`.
- **E6**: A swallowed failure is logged with its cause and carries a written reason — and the `Effect.tapCause` goes **before** the swallow, since one placed after it observes nothing (the v3 name `tapErrorCause` does not exist in Effect 4 — this line said it did until 2026-09-14). Every network egress has a timeout, via `withFetchTimeout` (which aborts) rather than an `Effect.timeout` (which bounds the response, not the socket).

**Enforcement**: seven `sovrium/*` rules in `eslint/effect-invariants.config.ts`, each baselined through `eslint-suppressions.json` so the backlog drains while a NEW violation fails on the commit that introduces it; two drift gates (`Effect Runtime Drift`, `Effect Span Census`); and the `diagnosticSeverity` block of `tsconfig.tsgo.json`. Note that a `@effect/tsgo` rule whose default severity is `suggestion` or `warning` is **already enforced** — the gate fails on any diagnostic at any level — so severity there decides only how one is labelled.

## Data loading and performance (Standing Rule)

Added 2026-11-24 with the founder-approved data-loading programme. Records:
[ADR-067](../decisions/067-engine-owns-data-loading-page-data-plan.md) (reads: the page data plan)
and [ADR-068](../decisions/068-write-refresh-contract-and-engine-navigation.md) (writes and
navigation); the cache is [ADR-070](../decisions/070-read-set-cache-and-identity-stamp.md) and
the declarative read models [ADR-071](../decisions/071-declarative-read-models.md), both
Proposed. Lane checklist: `.claude/rules/data-loading.md`, which marks each rule with the wave that
makes it true, because the rules were written before the code.

**Why it exists.** A page bound to an automation used as a read model can wait seconds before the
first byte, and an app that turns in-page navigation off to stay correct reloads the document on
every click. Both are reasonable things to write; in both, the config author carries a design the
engine should own: which reads to make, when to refresh, whether a click reloads the document. The
config already declares every read, so the engine can plan them; it is a case of Tesler's Law (the
complexity moves into one engine instead of every config).

**Standing rules every Claude session inherits**:

- **L1**: Never add a loading, refresh, cache, prefetch, poll or navigation-mode key to the schema,
  on any component, data source, action or page. The four keys that carried this design
  (`dataSource.refreshMode`, `onSuccess.refetch`, the sidebar's `clientSideNavigation` and
  `trackNavigation`) are removed through the ADR-039 no-deprecation exception entry.
  The mechanical guard is `Infrastructure Key Census`, the drift gate of the parent programme
  ("the schema declares the business; the engine owns the mechanics").
- **L2**: Every page read goes through the page data plan (compiled at boot in the domain, run per
  request by an application use-case) and the read use-cases, as the caller. Never a loopback HTTP
  request from the render path; never an island fetch at mount for data the server already drew.
  Islands start from the page-level data payload and read only on interaction, through
  `POST /api/reads`.
- **L3**: Every write commits through the write primitive that announces to the change feed,
  accepts the mutation id and returns the write receipt (`X-Sovrium-Wrote`, filtered by table and
  by row). In the browser every write ends in `applyWrite`, which patches row lists by id,
  re-reads derived elements in one batch and refreshes only the server-drawn regions that read
  the written tables. No hand-written optimistic update, no `location.reload()`, 0 document loads
  after a write.
- **L4**: A kept answer is keyed by the config checksum, the caller's permission fingerprint
  (computed on every request by the one authorisation evaluator), the read, and the write
  generation of every table in its read set. The read set is the config closure of the tables the
  read names (`readSetClosureOf`), computed from the config and never observed from what the read
  touched (ADR-070 D4). Only table aggregates and the record reads a signed-in reader's page makes
  are kept: outside table sources, SQL query views, answers depending on the clock (`$now`), and
  read-model and system-source answers are never kept.
- **L5**: Gate what is deterministic (requests after load, SQL statements per request, plan depth,
  decoded HTML and props bytes, document loads per write); report what depends on the machine
  (time to first byte, click to settled). `bun run perf:check --counts` is the gate,
  `--timed` the report; neither is part of `bun run quality`.

**Enforcement**: Data Plan Coverage, Change Feed Write Coverage, Write Receipt Coverage, the
island rules (planned queries only, no hand cache writes, no document reload, lazy runtime) and
the `perf:check` counts baseline, each landing with its wave; `.claude/rules/quality-gates.md`
gains each contract when its gate lands.

**L6 and L7, added 2026-12-08** with the performance programme
([ADR-073](../decisions/073-performance-architecture.md), Proposed; the SQLite half of L7 waits on
[ADR-074](../decisions/074-sqlite-reads-off-the-server-thread.md)). A count computed in the browser
from the first rows it holds is wrong over a large table, a closed tab panel need not be read, and
an instance past its capacity must not keep an abandoned read running while the browser asks again.

- **L6**: The server computes every figure a reader sees over all the rows she may read, and
  sends the window shown with the true total; the browser keeps only what needs a browser (typing,
  dragging, focus, its own action's feedback). Content behind a closed tab, dialog or sheet is not
  read until it is opened. Rule ids: `DL1.2`, `DL3.6`, `DL3.8`, `DL9.2` in `.claude/rules/data-loading.md`.
- **L7**: Past its capacity the instance refuses the excess at once (`503` with `Retry-After`, a
  "busy" page) instead of slowing every reader; the browser waits as told and never re-asks after a
  deadline; a read whose reader left is cancelled at both ends; a write already started is never
  cancelled, and never refused to let a read through. Rule ids: `SC2`–`SC5` in
  `.claude/rules/server-capacity.md`, `DL4.3`, `DL4.8`.

Reviewer checklist: `docs/architecture/patterns/performance-checklist.md`.

## Architecture shapes (Standing Rule)

Every rule here is enforced by a gate. Record:
[ADR-072](../decisions/072-thin-routes-and-ports-for-route-behaviour.md) (routes are thin;
infrastructure behaviour reaches a route only through a port). The one table of the shapes, with
each gate and doc: `docs/architecture/layout.md` § Shapes to refuse, pointed to from
`.claude/rules/layout.md`.

**Why it exists.** Import rules hold the layers at the import level only; these rules hold them at
the behaviour level: a route yields no repository, reaches infrastructure for behaviour through a
port, and the domain takes the time it is given. A shape written down with no gate does not hold.

**Standing rules every Claude session inherits**:

- **A1**: An email address is checked by `isValidEmail` / `isBareMailbox` and found by
  `findEmailAddresses`, never a private pattern (`patterns/kernel-parsers.md`).
- **A2**: The domain never reads the clock; "now" is a parameter (`patterns/domain-clock.md`).
- **A3**: A route reads the request, calls one use-case and shapes the answer
  (`runHandlerEffect` + `respondWith`); repository access lives in the use-case
  (`patterns/use-case-conventions.md` § Thin routes).
- **A4**: Infrastructure behaviour reaches a route only through a port
  (`patterns/ports-for-route-behaviour.md`); a boundaries comment that says "type-only" is held
  by `dependency: { kind: 'type' }`.
- **A5**: A repository asks `dialect.sql` (`DialectSqlStrategy`) for what differs between
  engines, never `dialect.kind === …` (`patterns/database-access-strategy.md` § The dialect seam).
- **A6**: Environment comes through `ProcessEnv` / `ServerEnv`, never `process.env` outside a
  composition root (`claude-md/how-to-change.md` §8); a renderer reads decoded config by type,
  never through `Record<string, unknown>` (`claude-md/coding-standards.md`); an island reads
  through `usePlannedQuery`, never a hand-written read `fetch` (`patterns/islands-data-fetching.md`).

**Enforcement**: `sovrium/no-email-regex`, `sovrium/no-domain-clock`,
`sovrium/no-inline-dialect-branch` (on `repositories/`), `sovrium/no-repository-in-route` and `sovrium/no-ambient-env`
(zero baseline), `sovrium/no-island-read-fetch`, `sovrium/no-record-cast-in-render`,
`sovrium/no-inline-dialect-branch` (on `table-queries/`) and
`sovrium/prefer-kernel-parse` (frozen in `eslint-suppressions.json`, drained lane by lane), the route boundaries
(`infrastructure-auth` by `kind: 'type'` for routes and middleware, storage, realtime and AI refused to every route; stage C), and
`Kernel Duplicate Names`, `Canonical JSON Single Definition` and `Type-Only Allowance Truth`
(drift checks). Contracts:
`docs/architecture/quality-gates.md`.
