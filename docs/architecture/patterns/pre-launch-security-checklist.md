# Pre-launch security checklist

A standing checklist for any Sovrium app (or the platform itself) before it is
exposed to real users. It is the project's answer to the recurring "vibe-coded
app" failure modes — exposed secrets, missing auth, broken object-level
authorization, skipped input validation — recast against Sovrium's actual
architecture and enforcement points.

Each check below names **where the guarantee is enforced** in code, so a review
verifies _runtime behaviour_, not just generated code. Pair this with
`per-app-security-baseline.md` (deploy-time / per-app checklist) — this file is
the codebase-level checklist. Where a guarantee is held by a gate, the gate is
named. Counts (baselines, suppressions) are read off the gate's own output, never
off this page.

Anchors are cited **by symbol and file**, not by line: a line number is stale on
the next commit to that file.

---

## 1. Legal / GDPR / privacy

- A privacy policy exists and is accurate, with the sub-processor list and, where a
  customer asks for one, the data-processing agreement that match it. They are the
  operator's own documents. The policy must not promise a capability that does not exist.
- GDPR rights are backed by real endpoints, not just prose
  (`src/presentation/api/auth/account-routes.ts`):
  - **Access / portability (Art. 15 / 20)** — `GET /api/account/export`.
  - **Erasure (Art. 17)** — `POST /api/account/delete` → grace window
    (`GRACE_PERIOD_DAYS`, `src/application/use-cases/auth/account.ts`; 7 days) → hard purge.
- Erasure is a _physical_ delete. Sovrium is soft-delete-by-default
  (`soft-delete-by-default.md`, ADR-007); the account-purge path
  (`src/infrastructure/database/account-purge.ts`) must `DELETE FROM`, never
  leave a `deleted_at` tombstone. Coverage is a census, not a happy path:
  `specs/account/erasure-coverage.spec.ts`.
- **Files are erased with the rows** (DEC-284, DEC-305). Every upload road records
  its uploader in `system.file_storage_metadata.uploaded_by_id`, and the erasure
  transaction deletes that person's catalogue rows with `DELETE … RETURNING key`
  (`deleteCatalogRows`, `src/infrastructure/database/account-purge-objects.ts`).
  The bytes are then removed post-commit by exactly the returned keys
  (`removeErasedObjects`), so an upload committed between a read and the
  transaction cannot lose its row and keep its bytes. Which roads attribute is held
  by the **Storage Upload Census** (`src/infrastructure/storage/upload-target-census.test.ts`):
  a new `.upload(…)` call site, or an attributed one that loses its uploader, fails.
  A file with no person behind it (an automation's file write, `sovrium seed`, an
  anonymous form upload) belongs to the operator. A delete the store refuses is
  logged (`[account-purge] object … survived erasure of …`): read the error log
  after an erasure.
- **Bucket objects belong to their uploader** (DEC-284). On an app with sign-in,
  a bucket that leaves `delete` or `upload` undeclared answers a delete or an
  overwrite of an existing object with **owner-or-admin**
  (`ownershipGovernsAction` / `mayReplaceOrRemoveObject`,
  `src/domain/models/app/buckets/object-ownership-validation.ts`, enforced by
  `refuseUnlessOwnerOrAdmin`, `src/presentation/api/buckets/object-ownership-gate.ts`).
  A declared grant keeps its declared meaning; an object with no recorded uploader
  is an admin's alone. **An upload to a bucket that leaves `upload` undeclared**
  falls back to `defaultWriteGrant` (`src/presentation/api/buckets/write-gate.ts`):
  any signed-in caller on a private bucket, but **an administrator only on a
  `public: true` bucket**, on every app — a file anyone can download is not one
  anyone may place, so `public: true` narrows the undeclared write rather than
  widening it, and on an app with no `auth` block such a bucket takes no upload
  until it declares one. The exception is the built-in `system` bucket, which
  nobody declares and which resolves to `public: !app.auth`: it stays anonymously
  writable on an app with no sign-in (where a page's file-upload form puts its
  attachment) and open to any signed-in caller otherwise. Signed upload URLs are **clamped** to the bucket's
  `maxFileSize` and `allowedMimeTypes` at signing and refuse a key that already
  holds an object (`src/presentation/api/buckets/signed-urls.ts`). An automation's
  `file.signUrl` with `operation: upload` mints Sovrium's own signed upload into the
  `system` bucket, so the same catalogue, type and size rules hold for it
  (`handleFileSignUrl`, `src/application/use-cases/automations/action-handlers/file/ops.ts`).
  Its `download` operation returns the store's own presign for the key the
  operator wrote.
- **Public form files are checked on the server** (DEC-294): every file passes its
  field's `accept` and `maxFileSize`, judged on the bytes as well as on the claimed
  type, and then the target bucket's own upload policy, before the first one is
  stored (`src/presentation/api/forms/file-upload-admission.ts`, the bucket rules in
  `src/application/use-cases/buckets/upload-policy.ts`). A signed-in submitter is
  recorded as the uploader.
- **CSV exports neutralise formulas** (DEC-288). Every road that writes CSV goes
  through one escaper, `escapeCsvCell` (`src/domain/kernel/format/csv-format.ts`):
  a non-numeric cell starting with `=`, `+`, `-`, `@`, tab or CR gains a leading `'`,
  then RFC 4180 quoting.
- Legal-entity fields in `privacy-policy.md` (SIREN, registered address, DPO)
  are real identifiers — fill them from authoritative sources, never invent them.

## 2. Security headers & transport

- The Hono app emits headers in code: `securityHeaders` in
  `src/infrastructure/server/middleware/security-headers.ts`, mounted on `*` by
  `src/infrastructure/server/compose-hono-app.ts` — HSTS, `X-Content-Type-Options`,
  `X-Frame-Options: DENY`, Referrer-Policy, COOP/CORP, `Permissions-Policy`, and
  an **enforced structural** Content-Security-Policy carrying only the directives
  that do not touch inline content: `frame-ancestors 'none'`, `object-src 'none'`,
  `base-uri 'self'`, `form-action 'self'` (no `default-src`/`script-src`/`style-src`,
  so inline SSR `<script>`/`<style>` keep working). `X-Frame-Options: DENY` is set
  explicitly to align with `frame-ancestors 'none'`. Contract locked by
  `src/infrastructure/server/middleware/security-headers.test.ts` and
  `specs/security/response-headers.spec.ts`. Serving correctness: the public-dir
  route sets an explicit `Content-Type` (`inferMimeFromKey`) so assets never ship
  as `application/octet-stream` under `nosniff`.
- **A route may override framing, and only framing.** `Content-Security-Policy`
  and `X-Frame-Options` set by a handler survive the structural pass
  (`ROUTE_OVERRIDABLE_HEADERS`): stricter for the signed bucket download
  (`default-src 'none'`), looser and admin-guarded for the console's
  design-system frames (`frame-ancestors 'self'`). A route may also GRANT a single
  `Permissions-Policy` feature it needs (`microphone=(self)` for the recorder);
  every other directive keeps its structural deny. A route that says nothing keeps
  the platform default.
- **Framing is opened only to the origins named in `SOVRIUM_FRAME_ANCESTORS`, and a
  malformed value refuses to start** ([ADR-051](../decisions/051-framing-origins-and-preview-token.md)
  D1). Unset, the headers are exactly the default above.
- **`SOVRIUM_PREVIEW_TOKEN` gates every listener entry point first, answers 404,
  compares in constant time, and is never logged** (ADR-051 D2). Unset, there is no
  gate.
- In-code headers are the **primary** layer; an ingress in front of the app may set
  them again as a backstop.
- **Cookies and CSRF follow the security posture** (DEC-282). `buildAdvancedConfig`
  in `src/infrastructure/auth/better-auth/auth.ts` sets
  `useSecureCookies: !relaxed` and `disableCSRFCheck: relaxed`, where `relaxed` is
  `isTransportRelaxed()` (`src/infrastructure/process/security-posture.ts`).
  Posture is **secure by default and opt-OUT**: it relaxes only when the
  deployment's **canonical origin** is loopback, or the operator sets the master
  `SOVRIUM_ALLOW_INSECURE`. The canonical host is resolved by
  `resolveBindHostname` in this order: the host of `BASE_URL`, then the bound
  hostname, then `HOSTNAME`, then `localhost`. `BASE_URL` outranks the bind
  because it is what browsers reach — behind a reverse proxy the socket binds
  loopback while the public origin is https.

  > **This is keyed on the canonical origin, NOT on `NODE_ENV`.** A review checks
  > that `BASE_URL` names the real public origin and that `SOVRIUM_ALLOW_INSECURE`
  > is **unset**.
  >
  > The wildcard binds `0.0.0.0` and `::` are deliberately **not** loopback —
  > they are the most public bind a server can choose (`isLoopbackHost`; its
  > origin twin `isLoopbackOrigin` parses and asks the same function, so the two
  > cannot drift). An empty or absent host still counts as loopback: that is the
  > unset local default, and it is why the warning below exists.

  Three questions, three helpers in `security-posture.ts`, and a gate picks the
  one that matches what it protects: `isTransportRelaxed()` (cookies and CSRF;
  honours `SOVRIUM_ALLOW_INSECURE`), `isPublicOrigin()` (the canonical origin is
  reachable from elsewhere; ignores the opt-out, so a development seam such as
  `/test/error`, `SOVRIUM_DEV_CLOCK` or `SOVRIUM_FAULT_INJECTION` stays closed on
  every public deployment) and `isStrictlyLocalOrigin()` (loopback origin AND no
  declared proxy: the server's log is its operator's own terminal, so a dropped
  email may be printed whole, links included). A `NODE_ENV` read may only
  **tighten** on top of one of them, or decide something that is not security
  (caching, log format, a banner label). **Held by `NODE_ENV Census`**
  (`scripts/drift/check-node-env-census.ts`): every read under `src/` is a row of
  `scripts/baselines/node-env-reads.json` with its kind and its owner.

- **The posture flags are value-keyed, and a wrong value refuses boot** (DEC-282).
  `SOVRIUM_ALLOW_INSECURE` and `SOVRIUM_ALLOW_PRIVATE_OUTBOUND` relax only on `1`
  or `true` (any case); empty or absent is the secure default; any other value —
  `0`, `false`, `no` — stops the server before it serves a request, with one line
  naming the variable, the value and the accepted values (`validatePostureFlags`,
  read by `validatePostureFlagEnv` in
  `src/infrastructure/server/validate-posture-flag-env.ts`, first in
  `validateOperatorEnv`).
- **The startup banner names a public bind with no public origin.** Two `⚠`
  phases (`collectPostureWarnings`, `src/infrastructure/process/env.ts`): the
  server binds a reachable interface while `BASE_URL` is unset (links fall back to
  the socket address) or names a loopback origin (CSRF and `Secure` cookies stay
  relaxed on a reachable interface); and `SOVRIUM_ALLOW_INSECURE` is set on a
  non-loopback canonical origin. Both are silent on a loopback bind.
  Specs: `API-SECURITY-CSRF-006`, `API-SECURITY-SECURE-COOKIE-003..005`.
- `trustedOrigins` is the app's own origin (`baseURL` in `createAuthInstance`) plus
  any declared SSO provider origins — never `'*'`. Under the relaxed posture only,
  CORS may reflect a loopback origin (`better-auth-routes.ts`).

## 2b. Defaults for a new app

Four defaults close what an author did not open, and each is restored by one
explicit line (the upgrade guide's 0.45 to 0.46 section gives the YAML):

- **Sign-up is closed** unless the config says `allowSignUp: true`; invitations
  and the `AUTH_ADMIN_*` bootstrap still admit people.
- **A verified email is required when a federated provider is declared**
  (`sso` or `socialProviders`); plain email and password keeps it optional.
- **An app with no `auth` block serves only what a table opens to everyone**:
  every table operation not declared `all` answers as an unknown table, on the
  API and in server rendering alike (`anonymousGrant`,
  `src/domain/models/app/auth/anonymous-grant-service.ts`, held by `No-Auth Door
Census`).
- **A `public: true` bucket accepts uploads from administrators** unless it
  declares `permissions.upload` (§1, `defaultWriteGrant`).

## 3. OWASP — SQL injection, XSS, auth

- **SQL injection**: runtime queries use Drizzle parameter binding
  (`sql\`${value}\``). Identifiers go through
`validateColumnName`/`validateTableName`+`sql.identifier()`. The hand-rolled
`escapeSqlString` (`src/domain/kernel/sql/sql-formatting.ts`, a bare
`replace(/'/g, "''")`) and its wrapper `formatSqlValue` belong to DDL generation
  (CREATE VIEW / TRIGGER / CHECK constraint / column DEFAULT), where bound
  parameters are not legal.

  **Runtime JSON and array values bind too.** A `jsonb` value goes through
  `bindJsonb` and a `text[]` value through `bindTextArray`
  (`src/infrastructure/database/sql/sql-utils.ts`): both hand the driver a bound
  parameter (cast to `jsonb` / `text[]` on PostgreSQL, a JSON string on SQLite),
  so neither ever passes through `escapeSqlString`.

  **Held by the `SQL Literal Markers` gate** (`scripts/drift/check-sql-literal-markers.ts`,
  Global Drift Check, `--skip-sql-literal-markers`). Two rules outside the DDL
  generators it names in `DDL_SCOPES` (and, for escaping only, `ESCAPING_ONLY_SCOPES`):
  1. **Escaping** — a call to `escapeSqlString(` or `formatSqlValue(` fails, with
     **no baseline**.
  2. **Raw text** — a `sql.raw(x)` with a non-literal `x` must carry
     `// sql-literal: <ddl|identifier|keyword|number> -- <reason>` on its line or
     the line above. Sites recorded in `scripts/baselines/sql-literal-markers.json`
     are held per file; any other unmarked site fails. Read the live count off the
     gate's scope line, never off this page.

  Three properties keep the exemptions honest:
  - **`src/infrastructure/database/sql/` is scoped file by file.** That directory
    holds DDL generators AND the runtime query helpers (`sql-utils.ts`,
    `dialect-sql-helpers.ts`, `dialect-sql.ts`, `translatable-value-sql.ts`, …).
    Only the generators that hold an escaping call are listed; the runtime helpers
    are read like any other runtime file.
  - **A stale scope fails.** A `DDL_SCOPES` / `ESCAPING_ONLY_SCOPES` entry that no
    escaping or `sql.raw` call falls under is reported as `[stale scope]`: it
    exempts nothing today and would silently admit the first runtime splice.
  - **The floor counts every matched call**, marked or not, in or out of scope, so
    marking a site never drains it. It moves only with a real drain to binding,
    lowered in the same change-set.

  Why quote-doubling is weaker than binding even when it looks right: it guards the
  apostrophe and nothing else, so it depends on the value never reaching a context
  where another metacharacter matters. Binding removes the dependency instead of
  satisfying it. **Standing rule S3**: new code binds.

- **XSS**: there is exactly one HTML sanitizer — `sanitizeRichTextHTML` in
  `src/domain/kernel/sanitize/html-sanitization.ts` (DOM-free, SSR-safe), the only
  module allowed to import a sanitizing library. Do not introduce a second
  sanitizer; do not use browser-only `dompurify` under SSR (it is a silent no-op
  without a `window`). Both halves are mechanical, see the lint rules below.
- **Escaping is canonical, and mechanically so** — `sovrium/no-partial-escape`
  (`error`, `src/` + `scripts/`). Bans `.replace(/<char>/g, '\\<char>')`: escaping
  one character with a backslash while leaving the backslash itself live means a
  value already containing `\` survives and re-enters the output as a real escape,
  so `a\|b` becomes `a\\|b` — an escaped backslash followed by a LIVE separator.
  Use the canonical escaper for the grammar:
  `escapeLikeMetacharacters` + `LIKE_ESCAPE_CHARACTER`
  (`@/domain/kernel/sql/sql-formatting`, and emit the matching `ESCAPE` clause),
  `escapeMarkdownTableCell` (`@/domain/kernel/markdown/markdown-escaping`),
  `escapeRegExp` (`@/domain/kernel/sanitize/escape-regexp`), or `escapeCsvCell`
  (`@/domain/kernel/format/csv-format`).
- **Regex injection** — `sovrium/no-dynamic-regexp` (`error`, `src/` +
  `scripts/`). Bans compiling a `RegExp` from a value that is not a literal, a
  template, a `.source`, or escaped. Note what a `try`/`catch` around the
  constructor does NOT buy: it catches a syntax error, never a pattern that
  parses fine and then backtracks forever. A site that compiles an
  operator-supplied pattern (`{{regex}}`, `{{matchAll}}`, the `matchesRegex`
  automation condition) carries a written disable with its reason.
- **A run-trim is a scan, never a backtracking regex** (CodeQL
  `js/polynomial-redos`). A leading- or
  trailing-run trim (`/\/+$/`, `/^\/+|\/+$/g`, `/^\s+|\s+$/`) on a value that can
  be long or user-supplied is a linear index scan or a built-in (`.trim()`,
  `.trimEnd()` for whitespace), never a regex: a repetition anchored to the end is
  retried from every character of a run that does NOT end the value, so a long
  run in the middle goes quadratic. Reference: `trimSlashes` in
  `src/domain/kernel/url/published-origin.ts` (`findIndex` / `findLastIndex`,
  held by a 200 000-slash timing test beside it). A regex that must stay is
  anchored at both ends and its repetition bounded (`{1,64}`).
- **Open redirect at a navigation sink** — `sovrium/no-unguarded-navigation`
  (`error`, `src/presentation/`, baselined in `eslint-suppressions.json`). Every
  `location.assign` / `location.replace` / `location.href =` /
  `window.open(url, …)` (a new tab is still a navigation) must receive a value
  that went through one of the three canonical checks in `@/domain/kernel/url/`:
  `toSafeRedirectPath` (`redirect-safety`) for an app-internal redirect target,
  which must stay same-origin, `toSafeAssetUrl` (`asset-url-safety`) where an
  external `http(s)` destination is legitimate — it admits a same-origin path or
  an `http(s)` URL without credentials and refuses every other scheme — or
  `toSafeContactAddress` (`contact-address-safety`) for a mail or phone address
  handed to the reader's own program: `mailto:` and `tel:` only, and only behind
  a scheme the config wrote (`record-destination.ts`), so a link built from a
  record value leads where its author wrote. All three
  return the WHATWG parser's `href`, the projection CodeQL treats as clean. A
  `startsWith('/')` test is NOT sufficient — `//evil.com` is protocol-relative,
  `/\evil.com` normalises to it, and tab/LF/CR are stripped from a URL anywhere
  in the string. The proof is a direct call or a plain `const name = check(x)`
  in the same file — never a `let`, a destructured binding, a `?? raw`
  fallthrough, or the checked value wrapped in another call.
- **Unsafe URL in an attribute** — `sovrium/no-unguarded-url-attribute`
  (`error`, `src/presentation/islands/`, **zero baseline**). Every
  `setAttribute('src' | 'href' | 'action' | 'formaction' | 'srcdoc' | 'xlink:href' | 'data', v)`
  and every `.src` / `.href` / `.action =` must receive `toSafeAssetUrl(...)`,
  `toSafeRedirectPath(...)`, a literal, an origin-pinning template, or a
  `URL.createObjectURL` blob. A `javascript:` value in `<img src>` or `<a href>` is
  script.
- **DOM-read value to a URL sink in a PLAIN client script** (CodeQL
  `js/xss-through-dom`). The `.js` files under `src/presentation/render/scripts/client/`
  ship as-is and import nothing, so the kernel helpers cannot reach them.
  There, a value read off the DOM (`getAttribute`, `dataset`,
  `textContent`, `value`) that reaches `location.*`, `href`, `src` or `action` is
  passed through `encodeURIComponent` (one path segment or query value) and the
  target is rebuilt with `new URL(target, location.href)` and read back off `.href`
  (same-origin checked, falling back to a fixed path). Reference:
  `src/presentation/render/scripts/client/language-switcher.js` (the language code
  from a `data-*` attribute). In islands and SSR code the same value goes through
  `toSafeRedirectPath` / `toSafeAssetUrl` instead, as above.
- **Code a Worker evaluates arrives at creation, never by message** (CodeQL
  `js/code-injection`). Source a worker hands to `vm.Script`,
  `new Function` or `eval` is passed in `workerData` when the `Worker` is
  constructed; the message channel carries only results and answers to the
  worker's own calls, so nothing posted later can become code. Reference:
  `src/application/use-cases/automations/action-handlers/code-step-worker.ts`
  (with `code-step-protocol.ts` for the start shape and `code.ts` for the
  `new Worker(…, { workerData })` call).
- **The full security rule set** lives in `eslint/security.config.ts`:

  | Rule                                                                                                 | Scope                                                                                          | Baseline                                    |
  | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------- |
  | `sovrium/no-partial-escape`                                                                          | `src/`, `scripts/`                                                                             | zero                                        |
  | `sovrium/no-dynamic-regexp`                                                                          | `src/`, `scripts/`                                                                             | zero (three written disables)               |
  | `sovrium/no-unguarded-navigation`                                                                    | `src/presentation/`                                                                            | held per site in `eslint-suppressions.json` |
  | `sovrium/no-unguarded-url-attribute`                                                                 | `src/presentation/islands/`                                                                    | zero                                        |
  | `sovrium/no-raw-request-body`                                                                        | `src/presentation/api/`                                                                        | held per site in `eslint-suppressions.json` |
  | `sovrium/egress-through-guarded-fetch`                                                               | automations use-cases, `infrastructure/{webhooks,connections}`, `presentation/api/connections` | zero                                        |
  | `@typescript-eslint/no-restricted-imports` of `sanitize-html` / `dompurify` / `isomorphic-dompurify` | `src/`, `scripts/` except `src/domain/kernel/sanitize/`                                        | zero                                        |
  | `sovrium/no-island-process-env`                                                                      | `src/presentation/islands/`                                                                    | zero                                        |
  | `sovrium/require-sanitized-html`                                                                     | `src/`                                                                                         | held per site in `eslint-suppressions.json` |

  `require-sanitized-html` requires the `__html` of `dangerouslySetInnerHTML` to be
  a literal, `sanitizeRichTextHTML(…)` or `serializeJsonForScript(…)`, inline or
  through one same-file `const`. The sanitizer ban
  uses the EXTENSION rule key because core `no-restricted-imports` is declared by
  the layer-purity blocks and flat config is last-write-wins per key. Beside these,
  `sovrium/require-egress-timeout` (`eslint/effect-invariants.config.ts`) also
  covers `src/presentation/api/**`. Live suppression counts: `eslint-suppressions.json`.

- **A CodeQL finding is verified by its next analysis**: code scanning runs on
  GitHub, after a push. A release
  is gated on the last analysis of `main` by
  `scripts/quality/check-code-scanning-alerts.ts` (see §7: fail-closed on a
  401/403, fail-open only on a 5xx or a network failure). A fix at source closes
  an alert once `main` is analysed again, so push the fix before the release
  (`docs/infrastructure/release/release-script.md`, "The code-scanning gate"). **Dismissing an alert requires a written
  `dismissed_comment` naming why the sanitizer CodeQL cannot see is sound** — a
  bare "false positive" is indistinguishable from a real bug waved through.
- **A dismissal is not durable.** An alert is keyed by a fingerprint of its
  file and line. Moving the file or editing near the line closes the old alert
  as "fixed" and opens a new one, with a new number, on the unchanged code. The
  durable fix is code CodeQL accepts, not a dismissal.
- **Predict an alert before you push** (CodeQL's `js/xss-through-dom` model,
  read from `github/codeql` at the version GitHub runs; the CLI cannot be run
  here, so the two lint rules above are the only local predictor):
  - _Sources_: `el.getAttribute(x)` for `data-*`, `aria-*`, `name`, `value`,
    `title`, `alt`; the `innerText`, `textContent`, `value`, `name`, `src`
    properties. `getAttribute('href' | 'src' | 'action')` is NOT a source.
  - _Sinks_: `location.assign` / `replace`, `location.href =`, a URL-valued
    `setAttribute` or `.src` / `.href` / `.action =`, and every HTML sink.
  - _Flow survives_ `JSON.parse`, property reads, string methods,
    concatenation, template literals, and calls across modules.
  - _Barriers_: a `.length` read; a GLOBAL `.replace` whose regexp always
    removes `<`, `'` or `"`; `encodeURI`, `encodeURIComponent`, `escape`; a known
    sanitizer library; a `typeof` test, on its not-a-string branch only. A
    home-made function whose name reads like an HTML sanitizer is also trusted,
    by name alone — never use that: S2 forbids a second sanitizer.
  - _Not barriers_: `startsWith('/')`, a type-guard predicate, an origin
    comparison, or `new URL()` used only to validate.
  - React islands lose the flow across the lazy mount, so only vanilla-DOM sinks
    fed by `getAttribute` / `textContent` are reported.
- **`new URL(x, base)` taints only `search`, `hash` and `searchParams`** —
  `href`, `pathname` and `origin` come out clean. So both canonical helpers
  return text read off `.href`, and must keep doing so: rebuilding
  `pathname + search + hash` looks equivalent and puts the taint back.
- **Auth / authorization**: every API route enforces authentication before
  sensitive logic (`Auth` Effect Context.Tag + `requireSession`). Object-level
  access (IDOR) is checked — a user cannot reach another user's row by changing
  an id. Unauthorized access returns **404**, not 403 (anti-enumeration).
  **Held by the Route-Gate Census** (`src/presentation/api/route-gate-census.test.ts`,
  in `Unit Tests`): it composes the real `/api/*` chain, sends every registered
  route an anonymous request for every entity its path can name, and requires
  401/403/404/405 unless the route is on the reviewed `ANONYMOUS_BY_DESIGN` list
  with a reason. It is behavioural on purpose, because most prefixes mount the
  extract-only `authMiddleware` and gate in the handler. It judges anonymous
  reach on `/api/*`; the admin-plane specs hold the other roles. Adding an
  allowlist entry is a security review, not a test fix.
- **Admin tiers** (DEC-293): every console tier reads `/api/admin/*`
  (`requireAdminTier`), but the operational writes — run retry, automation
  pause/resume, short links, connection token writes, design-system shares, an AI
  client's disconnect — are
  `admin-editor` only, from ONE list (`EDITOR_ONLY_WRITES`,
  `src/presentation/api/middleware/admin-editor-writes.ts`, mounted by
  `admin-route-guards.ts`). The read-only `admin-viewer` tier (and the legacy
  `operator` alias) gets the stranger's 404. Adding an operational write route means
  adding one line to that list.
- **Sensitive-table id shape (ADR-016)**: for tables holding personally-identifying,
  billing, or admin-only data, prefer `primaryKeyType: 'uuid'` over the default
  auto-incrementing integer. Sequential ids leak the row's position and enable
  scraping by enumeration even when row-level reads return 404 (the 404 itself
  is observable). ADR-016 keeps both `'uuid'` and `'text'` opt-ins on both
  Postgres and SQLite; the default integer shape is fine for non-sensitive tables.
- **Rate limiting** (DEC-289): the auth budgets are ONE table,
  `getAuthRateLimitConfigs` in `src/presentation/api/auth/auth-route-utils.ts`, and
  the middleware in `src/presentation/api/auth/better-auth-routes.ts` is mounted on
  exactly that table's keys (`getAuthRateLimitedPaths`), so a path cannot carry a
  budget without a guard or a guard without a budget. Per client address, per
  window (`RATE_LIMIT_WINDOW_SECONDS`, 60 s by default): sign-in, sign-up,
  OAuth dynamic client registration (20); password-reset request (10); and every
  route that **mails an address the caller names** — magic link (5), email-OTP
  send and OTP password reset, the deprecated `forget-password/email-otp`,
  verification resend and change-email (3 each), Sovrium's invite route (10) and
  the admin invitation resend `/api/admin/invitations/:id/resend` (10, a route
  pattern, budgeted per address across all invitations). A request past its budget
  is refused before Better Auth runs, so it sends nothing. Better Auth's own
  limiter is off (`buildRateLimitConfig`, `auth.ts`), which also silences its
  plugins' per-route rules — the table restores them. The unit test beside
  `auth-route-utils.ts` enumerates the vendored mail-sending routes and fails on
  one with no row. Beyond auth: the admin limiter (10 per second), the per-address
  API ceiling (`API_IP_RATE_LIMIT`), 2FA's per-account failed-attempt lockout and
  the email-OTP plugin's per-code attempt cap. The counters are in-memory, per
  process. The client address is the one `TRUSTED_PROXY_HOPS` lets the server
  believe (default `0`: forwarding headers ignored).

## 4. Data leaks

- No `process.env` / `Bun.env` / `import.meta.env` in client-shipped code.
  **Held by `sovrium/no-island-process-env`** (zero baseline) over
  `src/presentation/islands/`; pass a value through `data-island-props` instead.
  SSR-only components (e.g. component-registry renderers) must not be imported into
  that tree.
- API responses are shaped by Effect Schema response schemas in `src/domain/models/api/`
  and validated by `runEffect` before `c.json(...)` — never return raw DB rows
  (no password hashes, tokens, internal columns, or other users' data).
- Request bodies come IN through the same contract: decoded by
  `src/presentation/api/runtime/` (`effect-validator.ts` middleware or
  `validateRequest`) against an Effect Schema, never read with `c.req.json()` /
  `parseBody()` / `formData()` in the route. Enforced by
  `sovrium/no-raw-request-body` (`eslint/security.config.ts`), held per site in
  `eslint-suppressions.json`. Raw BYTE reads (`c.req.text()`,
  `arrayBuffer()`) stay allowed: HMAC verification of an inbound webhook and
  binary uploads need the exact bytes.
- No secrets in logs: see §9. The logger redacts credential-shaped attributes by
  default; a value interpolated into a message or carried by
  an `Error` cause is the call site's job (ADR-008 §5).

## 4b. Agent invocation — the caller borrows the agent's identity

An agent is not an ordinary resource. Every declared agent is mirrored into
`auth.user` with `type='agent'` and its own `role`
(`infrastructure/auth/agent-user-sync.ts`), and every action it takes runs under
**that** identity — including a `role: 'admin'` agent, which is the worked example
in the agents documentation. Whoever can invoke an agent therefore borrows the
agent's privileges for the length of the turn, and the RBAC checks along the
execute path (`isRbacDenied`) evaluate the AGENT's role, never the caller's.

That makes the invocation gate a privilege boundary, not a nicety. The gate is
`src/presentation/api/agents/agent-trigger-guard.ts` (`checkTriggerPermission`,
`mayTriggerAgentNamed`).

- **Gate all five invocation roads.** `POST /api/agents/:name/execute`,
  `POST /api/agents/:name/schedule/trigger`, `POST /api/agents/:name/chat`,
  `POST /api/ai/agents/:name/chat` and **`POST /api/ai/chat` naming an `agent`**
  each reach an agent binding and the same provider. The fifth road carries the
  agent in the body, not the path, so a path-prefix review misses it
  (`APP-AI-AGENT-PERMS-030`). The roads sit behind different
  middleware prefixes, so gating one prefix is not gating the feature. The
  built-in System Agent is the one deliberate exception: it reads AS the caller.
- **Gate the readbacks too.** `GET /api/agents` (which agents exist),
  `GET /api/agents/:name` (`systemPrompt` + tool allowlist),
  `GET /api/agents/:name/schedule` (`taskPrompt`) and
  `GET /api/ai/agents/:name/config` (knowledge config) are exactly the material
  needed to craft a prompt injection against the invocation roads. `GET /api/agents`
  has no `:name` segment, so an `/api/agents/*` wildcard never runs on it. The
  knowledge status and RAG configuration (`GET /api/ai/rag/{status,config}`) need a
  session (`compose-api-routes.ts`).
- **Approvals follow the trigger list** (DEC-287): an approval is visible only to
  a caller the agent's trigger grant admits (admins included); anyone else gets the
  404 a missing agent gets.
- **The grant is `permissions.trigger`**, with `PermissionValueSchema` semantics
  (`'all'` / `'authenticated'` / role array), evaluated through
  `evaluatePermission`. An **unset** grant means `'authenticated'` — secure by
  default. An app declaring `agents` cannot omit `auth` (`APP-AI-AGENT-CROSS-001`
  rejects that config at boot), so the default can never lock an agent out of its
  own deployment.
- **A refusal is 404**, never 401 and never 403. The agent name sits in the URL,
  so a distinguishable status or body lets an anonymous caller enumerate a
  deployment's agents one guess at a time.
- **The gate runs first**, ahead of the AI-provider check, the action rate limiter
  and the concurrency gate. Those record the attempts they admit, so a check
  placed after them lets a refused caller exhaust a legitimate agent's budget.
- **A cron fire is not a caller.** A scheduled run originates in-process under the
  agent's own identity and is not subject to `permissions.trigger`.

Coverage: `APP-AI-AGENT-PERMS-012..022` and `-030..032`
(`specs/ai/agents/permissions.spec.ts`).

**The same rule for automations** (DEC-281, DEC-287): an automation runs only
through a road that re-checks the trigger TYPE it serves and the role or
operational state that road requires. The page road
(`POST /api/automations/:name/form-action`, the one a page button, an alert-dialog
confirm and a data form post to) is mounted without a session gate, because a
button on a public page is its reason to exist, so it admits an automation only
when (1) its trigger is `manual` and some page component names it, (2) a page that
names it admits the caller under its `access` rule, judged on the same session a
visit is, and (3) a `requiredRole` the trigger declares holds
(`admitPageAction`, `src/presentation/api/automations/page-action-gate.ts`). What
the gate admits still runs only while operationally on — not paused, not
`enabled: false` — and a signed-in presser is recorded as the run's hand-starter
(`runPagePressedAutomation`, `src/application/use-cases/automations/run-page-pressed-automation.ts`).
Every refusal answers as an unknown name does.

**What holds both mechanically:** the Route-Gate Census (§3) for anonymous reach,
and the **Automation Entry-Point Matrix**
(`src/presentation/api/automations/entry-point-matrix.test.ts`): every road that
starts or acts on a run — direct trigger, inbound webhook, cron on demand, page
press, MCP tool listing, replay/cancel — crossed with every trigger type and
anonymous/member/admin, plus paused and switched-off automations, against LITERAL
expectation tables. Changing who may start what through which road changes a table
a reviewer reads.

**Auditing an authorization boundary.** A declared permission is a gate only where
the runtime reads it, so follow the property to its reader. Read the tests for what
they LOCK, not only for what they cover. Both roads have a census rather than a
spec per road.

## 5. API keys in the frontend

- AI provider keys, OAuth client secrets, `AUTH_SECRET`, `DATABASE_URL` never
  appear in client code. AI calls go through a server-side route
  (`/api/ai/chat`, `/api/ai/chat/stream`), never directly from the browser.

## 6. Outbound SSRF / server-side fetch

Every server-side request whose destination a config author or a user chose goes
through **`guardedFetch`** (`src/infrastructure/egress/guarded-fetch.ts`, DEC-283),
built on the URL check `validateOutboundUrl`
(`src/infrastructure/egress/validate-outbound-url.ts`). In order, it:

1. validates the URL;
2. sends it with `redirect: 'manual'` under `withFetchTimeout`;
3. on a 3xx with a `Location`, resolves it against the URL that answered,
   **validates that hop**, and sends again — at most `MAX_REDIRECT_HOPS` (5) times.
   The method and body change as `fetch` would change them, and a hop to another
   origin **drops `Authorization`, `Proxy-Authorization` and `Cookie`**;
4. reads the final body up to the caller's `maxBodyBytes`, then cancels the stream
   and reports `truncated: true` — the rest is never downloaded. Token endpoints cap
   at `TOKEN_RESPONSE_MAX_BYTES` (1 MiB).

A refused URL or hop is a result whose message starts with
`invalid_outbound_url_<reason>`, never a thrown error.

The guard is **always on** and relaxes only under `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`
(or the master `SOVRIUM_ALLOW_INSECURE`), both value-keyed (§2) — independent of
`NODE_ENV` and of the bind host. It refuses non-http(s) schemes; `localhost`,
`localhost.`, `localhost.localdomain`, `127.0.0.0/8`, `::1`, `0.0.0.0`, `::`;
link-local (`169.254.0.0/16` incl. cloud metadata, `fe80::/10`); RFC 1918,
`0.0.0.0/8`, CGNAT `100.64.0.0/10`, `198.18.0.0/15`, `192.0.0.0/24`,
multicast/reserved `224.0.0.0/3`, IPv6 unique-local `fc00::/7` and multicast
`ff00::/8`. **IPv6 is classified by value, not spelling**: an address embedding an
IPv4 one (`::ffff:0:0/96`, `::/96`, NAT64 `64:ff9b::/96`) is judged as that IPv4
address, so `[::ffff:127.0.0.1]` and `[::ffff:7f00:1]` get one answer.

- **Where it is required** — and held by `sovrium/egress-through-guarded-fetch`
  (zero baseline), which refuses a bare `fetch` / `withFetchTimeout` /
  `fetchFollowingRedirects` to a non-literal URL in
  `src/application/use-cases/automations/**`, `src/infrastructure/webhooks/**`,
  `src/infrastructure/connections/**` and `src/presentation/api/connections/**`.
  Every outbound request in `src/` is classified in the **Outbound Request Census**
  (`src/infrastructure/egress/outbound-request-census.test.ts`, unit), each
  with its reason. Every `guardedFetch` call must be `resolved`, and a new request
  site fails until it is classified. Read the callers off that table, not off this
  page.
- **Config fetches use a stricter follower.** `APP_SCHEMA=<url>`
  (`infrastructure/config/remote-loader.ts`) and `sovrium init --from-url`
  (`cli/commands/init/from-url.ts`) fetch a document that becomes the whole
  application, so they use `fetchFollowingRedirects`
  (`src/infrastructure/egress/follow-redirects.ts`): the same per-hop guard and hop
  cap, plus **https on every hop** (plain `http` only to a private host under the
  private-outbound opt-in). The remote-template download
  (`cli/commands/init/remote-template.ts`) validates its URL, a fixed
  `codeload.github.com` origin.
- **Operator-trusted addresses, permitted by design:** the AI env
  base URL (`AI_BASE_URL`, validated by `AiEnvSchema.baseUrl` in
  `src/domain/models/process-env/ai/ai.ts`), SMTP, and the object store. They are
  env-configured at boot and **intentionally permit loopback / RFC 1918** so
  self-hosted inference (Ollama at `http://localhost:11434`, an on-VPC model
  gateway) works — the eco-default local-AI path
  (`ECO_AI_PROVIDER_PRECEDENCE=local-first`). The AI automation actions carry
  **no** outbound URL of their own. Operator env is a trust boundary.
- **Load-bearing rule:** any future per-action or record-template-influenceable
  `baseUrl` — or any outbound URL derived from user/record data — MUST go through
  `guardedFetch` on the **post-interpolation** value, and that guard MUST be an
  acceptance criterion of the story that introduces it.
- **`guardedFetch` resolves host names by default.** Every hop's
  name is resolved before it is sent (`systemResolveHost`,
  `src/infrastructure/egress/host-resolution.ts`); the name is refused when any
  of its addresses is one the guard refuses as a literal, or when it cannot be
  resolved outside an outbound proxy, and the request is then PINNED to the
  address checked (the name kept as `Host` and TLS server name). A caller
  opts out only with `resolveHost: null` and a `// resolve-host: off -- <reason>`
  comment on its line or the line above, held by
  `sovrium/egress-through-guarded-fetch` across all of `src/`. Behind a proxy, the
  proxy resolves. The declared MCP servers resolve through their own check
  (`checkMcpServerAddress`).
- A change to an outbound road is reviewed beside the census.

## 7. Supply chain and release integrity

- **CI actions are pinned to commit SHAs.** Every non-local `uses:` in
  `.github/` names a full 40-hex SHA with its tag as a comment; a
  `docker://` image needs an `@sha256:` digest. **Held by `Workflow Pins`**
  (`scripts/drift/check-workflow-pins.ts`, Global Drift Check, no baseline),
  which also requires every GitHub workflow to declare a top-level `permissions:`
  block granting **no `write`**.
- **Release jobs hold only the permissions they use.** `release.yml` declares
  `permissions: {}` at the top and grants `contents`, `id-token` and
  `attestations` per job, to the jobs that publish or attest.
- **Build provenance.** The CLI archives (macOS, Linux, Windows), the desktop
  installers and the aggregated checksum file carry
  `actions/attest-build-provenance` attestations; verify with
  `gh attestation verify <file> -R sovrium/sovrium`. The Docker image is built with
  BuildKit provenance (`mode=max`) and an SBOM attached in the registry.
- **Installs and updates fail closed.** `install.sh` and `sovrium update`
  (`src/cli/commands/update.ts`) refuse to install when the published
  `sovrium-<version>-<target>.sha256` is missing, unreadable or mismatched, and
  write nothing; `--insecure-skip-checksum` is the explicit, announced opt-out.
  The Homebrew formula pins per-platform sha256 and refuses an unresolved one.
- **Dependency alerts, not dependency PRs.** `.github/dependabot.yml` keeps
  version-update PRs at zero (upgrades are grouped and tested by hand); the alerts come from GitHub's dependency graph. The local gate is
  `Dependency Audit`, which fails on any advisory not listed in `.audit-ignore`, and
  every listed entry must carry an `expires:` date (§8).
- **The code-scanning release gate** (`scripts/quality/check-code-scanning-alerts.ts`)
  fails closed on an open error/high alert and on a 401/403, and open on a 5xx or a
  network failure. There is no override: a 401/403 always fails, and the fix is
  the token's _Code scanning alerts: Read_ scope. Every run prints `Code-scanning verdict: …`, so the release log
  says what was actually checked.

## 8. Secrets

- **Secrets live in the environment, never in a tracked file of any type.** The
  `Committed Secrets` gate (`scripts/quality/check-env-secrets.ts`) scans the whole
  `git ls-files` set minus `vendor/`, lockfiles and binaries — `.claude/`
  included — for provider-prefixed key shapes and assignment-shaped secrets
  (`*_PASSWORD=` in env templates, Markdown and YAML), plus the key-based rule for
  every tracked `.env*`. A finding prints `file:line — rule`, never the value.
- **`Secret Scan` runs gitleaks with every default rule** on GitHub, over the commits
  of a change and over every tracked file (`bun run scan:secrets`), beside GitHub's own
  push protection. Its exceptions are `.github/gitleaks.toml`: a file and the opening of
  one value, or a shape no issued key has, each with its reason. A key that reached a commit is revoked,
  not removed: the commit is public.
- **`.gitignore` names the secret shapes**: real env overrides (`*.env.dev`,
  `.env.production`, `.env.local`), `*.pem`, `*.key`, `*.p8`, `*.p12`, and SSH
  private keys.
- **`.audit-ignore` entries expire.** Every entry is
  `<advisory-id> expires: YYYY-MM-DD`; the gate fails on an entry with no date or a
  past one (`scripts/lib/dependency-audit.ts`).
- **Key custody.** `AUTH_SECRET` rotation invalidates every session. The
  per-install encryption key (`src/infrastructure/crypto/root-secret.ts`: env,
  else `<dataDir>/encryption-key`, else generated and persisted `0600`) is what
  stored connection tokens are encrypted with; losing it makes them unrecoverable,
  and a `sovrium backup` archive that carries it is a master credential (written
  `0600`, `ARCHIVE_FILE_MODE`).

## 9. Logging and personal data

- **Credentials are redacted by default, on every path** (ADR-008 §5).
  `redactLogAttributes` (`src/infrastructure/logging/logger.ts`) runs inside the
  `Logger` service and the four plain helpers: an attribute whose key matches
  `authorization|cookie|token|secret|password|api[-_]?key|private[-_]?key`, or
  whose value carries a `Bearer`/`Basic` scheme, becomes `[redacted]`. A canary
  test in `logger.test.ts` logs a fake token through every level and asserts it
  never reaches the sink.
- **What the call site keeps out:** the message string is by convention a stable
  sentence with no interpolated values, and code that builds an error passed as
  `cause` from a request or response keeps credentials out of it;
  `redactSecretHeaders` (`src/domain/kernel/sanitize/http-header-redaction.ts`) and
  `redactEmail` (`email-redaction.ts`) are the canonical scrubbers.
- **Personal data is logged by id, not by value.**
- **Retention, measured:** the activity log keeps one year, enforced by a daily
  sweep (`src/infrastructure/scheduling/register-activity-log-retention.ts`);
  page-view analytics are purged past `analytics.retentionDays` (365 days when
  unset), on traffic rather than on a timer; an erased account's rows go after the
  7-day grace (§1). Everything else — server logs, the telemetry collector, backups,
  the object store — is **operator-configured**: Sovrium writes to them and does not
  expire them.

## 10. Upload and request limits

- **The listener refuses an oversized body before any route reads it.**
  `resolveMaxRequestBodySize` (`src/infrastructure/server/request-body-ceiling.ts`)
  sets Bun's `maxRequestBodySize` to the largest of three: the largest upload any
  bucket accepts (a bucket's `maxFileSize`, else `STORAGE_MAX_FILE_SIZE`, else
  100 MiB) plus 1 MiB of multipart envelope; `API_BODY_LIMIT_BYTES`; and a floor of
  25 MiB. That is 101 MiB with the defaults. Anything larger is a `413` from Bun.
- **Below that ceiling, every route is held to `API_BODY_LIMIT_BYTES`, 1 MiB by
  default**, `/api/auth/*` included. One door ahead of every route
  (`src/infrastructure/server/middleware/request-body-door.ts`) applies the rule
  that `src/presentation/api/middleware/request-body-limit.ts` decides, and answers
  `413` before anything parses the body. A new route declares nothing and is held.
  Only a route that takes a file declares otherwise: `acceptsUploadBody` lets a
  multipart post reach the listener's ceiling, `bodyIsTheFile` any body, and that
  route then bounds what it reads itself. The telemetry ingest is one of these: its
  body is held to `API_BODY_LIMIT_BYTES`, 25 MiB when unset
  (`telemetry-ingest-body.ts`). `holdsBodyTo` gives a route a size of its own.
- **Image decoding is capped by declared size.** `MAX_SOURCE_IMAGE_PIXELS`
  (50 million, `src/infrastructure/storage/bun-image.ts`) is checked on the header
  before any decode, so a tiny PNG declaring 16000×16000 is refused without
  allocating for it.
- **Anonymous strings are bounded.** Every string an anonymous caller can send
  must carry `isMaxLength`. **Held by `Anonymous Request Bounds`**
  (`scripts/drift/check-anonymous-request-bounds.ts`): each schema in
  `ANONYMOUS_REQUEST_SCHEMAS` is rendered as the OpenAPI document renders it, and an
  unbounded `type: string` node fails unless baselined in
  `scripts/baselines/anonymous-request-bounds.json`. A bound the schema cannot state, because an instance
  setting decides it (the embedded agent's `message`, capped by
  `AI_CHAT_MAX_MESSAGE_LENGTH`), passes only as a reviewed row of
  `scripts/baselines/anonymous-request-handler-bounds.json` citing the handler's
  `file:line`, which the gate re-reads on every run.
- **Bucket uploads** are checked before the permission gate — filename, explicit
  key, the smallest configured size cap, the bucket's `allowedMimeTypes`
  (`checkUploadFile`, `src/application/use-cases/buckets/upload-policy.ts`) — so a
  413 stays reachable without a session.
- **Outbound bodies are capped** per caller (§6), and pagination by `MAX_PAGE_SIZE`.

## 11. Vulnerability handling

- Reports go through a private GitHub security advisory, or to
  **security@sovrium.com** (`SECURITY.md`). They are acknowledged as soon as we can.
  `/.well-known/security.txt` follows RFC 9116.
- **A security finding is never filed as a public issue** — not by a reporter, not
  by an agent. `release-manager`'s standing authorisation to file deferred findings
  on GitHub explicitly excludes security findings, and internal security reviews
  stay private.
- The fix ships in the next release; its public changelog line is written for a
  stranger, naming the behaviour an operator must know and no exploit detail.

---

## How to verify (end-to-end)

```bash
# Headers present
curl -sI http://localhost:3000/ | grep -iE 'strict-transport|content-security|permissions-policy|x-frame|x-content-type'

# Posture flag refuses a value meant as "off" (expect a one-line refusal, no server)
SOVRIUM_ALLOW_INSECURE=0 bun run src/cli/index.ts start app.yaml

# Preview token (ADR-051) — `curl -I` without the cookie gives 404; with
# `__Host-sovrium-preview` it gives 200.
curl -sI https://<preview-host>/ | head -1
curl -sI -H 'Cookie: __Host-sovrium-preview=<value>' https://<preview-host>/ | head -1

# SSRF — an http automation action pointed at http://[::ffff:127.0.0.1]:<port>/
#        or at a public URL answering 302 → http://127.0.0.1/ is refused with
#        invalid_outbound_url_<reason>
# CORS not wildcard — auth works from BASE_URL, rejected from a foreign origin
# XSS — render a record/list/markdown field with <script>, <iframe>,
#       [x](javascript:alert(1)); confirm stripped in the SSR HTML output
# SQL — bun run scripts/drift/check-sql-literal-markers.ts (zero escaping outside DDL)
# GDPR — GET /api/account/export returns complete JSON; erasure removes rows AND
#        the bytes of files the person uploaded
# Bundle — build the client bundle, grep output for env values → must be absent
```

## When to consult this file

This is a **standing rule**. Consult it whenever you add or change: an API
route, HTML rendering / `dangerouslySetInnerHTML`, a SQL query, env-var usage,
authentication / authorization logic, an automation entry point, a server-side
outbound request (any new or config/data-derived URL), an upload road, a CI
workflow, or anything touching user data. The `codebase-refactor-auditor` agent
audits against it on every run.

## Related

- `per-app-security-baseline.md` — per-app, deploy-time checklist.
- `authorization-*.md` — RBAC + field-level permission model.
- `soft-delete-by-default.md` — why erasure needs an explicit hard-delete path.
- `effect-conventions.md` — E6, every egress has a timeout.
- `.claude/rules/quality-gates.md` — the contract of every gate named above.

---

_Anchors verified against the tree on 2026-10-07. Read live counts off the gates,
not off this page._
