# Dependency Sustainability Reference

**Purpose**: Concrete dependency data for sustainability review and contingency planning. This document records factual information about each major Sovrium dependency — versions, licenses, backing, release cadence, and alternatives.

**Cross-reference**: `@docs/architecture/dependency-risk-assessment.md` for architectural risk analysis and mitigation strategies.

---

## Version Pinning Strategy

Sovrium uses the following version management approach:

| Mechanism                | Details                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Caret ranges (`^`)**   | Most dependencies use `^` in `package.json`, allowing non-breaking minor and patch updates within the declared major version                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Binary lock file**     | `bun.lock` records exact resolved versions for all dependencies and is committed to version control                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **CI frozen lockfile**   | CI runs `bun install --frozen-lockfile`, preventing accidental version drift in automated environments                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Bun runtime pinning**  | Bun is pinned to exact version `1.5.0` via the `packageManager` field in `package.json`. Every CI job installs it from `packageManager` with `oven-sh/setup-bun`                                                                                                                                                                                                                                                                                                                                                                  |
| **Upstream sources**     | `bun run vendor:fetch` brings the sources of `effect`, `better-auth`, `drizzle-orm`, `hono` and `bun`, at the versions installed, into a gitignored `vendor/` ([ADR-031](../architecture/decisions/031-vendor-foundational-dependencies-as-squashed-subtrees.md)). A READ-ONLY reference for coding agents: `sovrium/no-vendor-import` fails the lint gate on an import. Each tag is pinned to its commit in `scripts/baselines/vendored-snapshots.json`, held against `package.json` and `bun.lock` by `Vendored Snapshot Drift` |
| **Container base image** | The `Dockerfile` builds on `debian:trixie-slim` (Debian 13), pinned to its multi-arch index digest rather than the moving tag; the digest is refreshed deliberately with `docker buildx imagetools inspect debian:trixie-slim`                                                                                                                                                                                                                                                                                                    |

**A browser, test-runner or runner-image bump is validated by TIMING ON THE CI RUNNER**, not only by "the suite lists and one domain passes". The 2026-10-05 Playwright lift (1.60 → 1.63) passed both of those, plus a local domain run, and still added a flat ~4 s to every test step that boots a server and makes its first request — on the x86_64 runner only, not on macOS or Linux arm64. It surfaced as a CI E2E that slowed from ~50 to ~76 minutes and hit its time limit; sixteen runner probes then took a day to pin it. Before such a bump lands: time one domain that boots many servers (`specs/authentication`, 44 tests, ~7 test-minutes on a healthy runner) on the runner at the old and the new version, and compare summed test-minutes and the boot-step durations from the JSON report. A suite that is green but twice as slow is a regression.

---

## Core Runtime & Language

### Bun 1.5.0

| Field                   | Value                                                                                             |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| **Current Version**     | `1.5.0` (exact pin via `packageManager`)                                                          |
| **License**             | MIT                                                                                               |
| **Funding / Backing**   | Oven, Inc. (VC-backed, $14M+ raised, Series A)                                                    |
| **Maintainer Count**    | Small team (~20 engineers at Oven)                                                                |
| **Release Cadence**     | Frequent (multiple releases per month)                                                            |
| **API Stability**       | Maturing — Node.js compat layer stable, Bun-native APIs still evolving                            |
| **Upgrade Risk**        | Medium — runtime-specific APIs (`bun:sql`, `Bun.file`, `Bun.serve`) require testing after upgrade |
| **Primary Alternative** | Node.js + esbuild + tsx                                                                           |

**Notes**: Bun is the deepest runtime coupling in the project. `bun:sql` is used directly by Drizzle ORM (`drizzle-orm/bun-sql`). `Bun.file()` is used in the CSS compiler and CLI. Upgrading requires regression testing of database, file I/O, and test runner behavior.

---

### TypeScript ^6.0.3

| Field                   | Value                                                                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------- |
| **Current Version**     | `^6.0.3`                                                                                                  |
| **License**             | Apache 2.0                                                                                                |
| **Funding / Backing**   | Microsoft (corporate-backed, large engineering team)                                                      |
| **Maintainer Count**    | Large team (30+ TypeScript team members at Microsoft)                                                     |
| **Release Cadence**     | Quarterly (major versions), monthly (patch releases)                                                      |
| **API Stability**       | Stable — backwards-compatible within major version                                                        |
| **Upgrade Risk**        | Low — minor strictness increases possible between minors; project uses `noEmit: true` so no emit pipeline |
| **Primary Alternative** | None (de facto standard for typed JavaScript)                                                             |

**Notes**: TypeScript 6 is a production dependency: its `lib.*.d.ts` corpus is embedded for the in-binary code-action validator, and it runs the declaration emit (`typecheck:declarations`, the release `.d.ts`) and `typescript-eslint`. The `--noEmit` type check itself is `bun check` since ADR-044, so a Bun bump is also a type-checker bump. Bun handles execution.

---

## Core Frameworks

### Effect 4.1.5

| Field                   | Value                                                                                                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Current Version**     | `4.1.5` — exact pin (v4 GA since 2026-10-01) ([ADR-026](../architecture/decisions/026-effect-4-migration.md), Amendment 1)                                                 |
| **License**             | MIT                                                                                                                                                                        |
| **Funding / Backing**   | Effectful Technologies (VC-backed, ~$2.275M seed from Amplify Partners)                                                                                                    |
| **Maintainer Count**    | Small team (core team of ~5, active contributor community)                                                                                                                 |
| **Release Cadence**     | Weekly (minor and patch releases are very frequent)                                                                                                                        |
| **API Stability**       | v4 GA (4.0.0) — stable; v4 is the LTS line. `effect/{observability,http,devtools}` stay marked unstable. v3 is FROZEN, no 3.x/4.x interop (`effect/ModuleVersion` removed) |
| **Upgrade Risk**        | **Medium** — GA, but rc.109→GA renamed APIs and changed JSON Schema output; mitigated by an exact pin, a published-contract diff and the upstream source                   |
| **Primary Alternative** | fp-ts + io-ts (significant rewrite required)                                                                                                                               |

**Packages in use**:

| Package                 | Version  | Purpose                                                                                              | Status |
| ----------------------- | -------- | ---------------------------------------------------------------------------------------------------- | ------ |
| `effect`                | `4.1.5`  | Core runtime, Schema, Context, Layer, **and** HTTP client / devtools / OTLP exporters (all absorbed) | Active |
| `@effect/eslint-plugin` | `^0.3.2` | ESLint rules for Effect patterns (one rule in use, about import STYLE)                               | Active |

**Notes**: Effect is the deepest framework coupling in Sovrium — **1,346 files** across all four architectural layers plus the quality-pipeline scripts. Re-measure rather than quoting that figure forward (`rg -l "from 'effect'" src scripts specs apps | wc -l`); the number this document carried for months was "277+", stale by ~5x.

**Removed with the Effect 4 migration** ([ADR-026](../architecture/decisions/026-effect-4-migration.md)):

| Package                    | Why                                                                                                                                                                                                                                                                                                                                     |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@effect/opentelemetry`    | **Absorbed into core** as `effect/unstable/observability/Otlp*`                                                                                                                                                                                                                                                                         |
| `@effect/experimental`     | **Absorbed into core** as `effect/unstable/devtools`                                                                                                                                                                                                                                                                                    |
| `@effect/platform`         | **Absorbed into core**; the one import in use was `FetchHttpClient`, now `effect/unstable/http/FetchHttpClient`                                                                                                                                                                                                                         |
| `@effect/language-service` | Deleted outright. Its `prepare` hook ran `effect-language-service patch`, MUTATING the local TypeScript install on every `bun install` — and the public repository shipped that hook to consumers. Effect-4 support was unverified. Its `--include-effect` diagnostics were off by default and never ran in CI, so they guarded nothing |

These are DELETIONS, not replacements: the supply-chain surface shrinks by three
production packages and one devDependency even as the version risk rises.

**Correction to a claim this document carried**: it previously stated that
`@effect/platform` was removed on 2026-03-03 "after codebase audit confirmed zero
imports". That was **false at the time it was written** —
`src/infrastructure/telemetry/observability-runtime.ts` imported
`@effect/platform/FetchHttpClient`, and `@effect/opentelemetry` was in use and
absent from the table entirely. The 2026-03-03 removal was real for
`@effect/platform-bun` and `@effect/cli` (the CLI does use a hand-rolled
`Bun.argv` parser); it was not real for `@effect/platform`.

---

### Hono 5.0.3

| Field                   | Value                                                                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------- |
| **Current Version**     | `5.0.3` (exact pin, see `framework/hono.md`)                                                                        |
| **License**             | MIT                                                                                                                 |
| **Funding / Backing**   | Cloudflare (primary employer of creator Yusuke Wada; community contributors)                                        |
| **Maintainer Count**    | Small team (Yusuke Wada + ~10 active contributors)                                                                  |
| **Release Cadence**     | Weekly (very active development)                                                                                    |
| **API Stability**       | Stable — v5 (2026) was a small major: adapters moved to `@hono/*`, stricter types, removals of long-deprecated APIs |
| **Upgrade Risk**        | Low — thin presentation layer, minimal custom middleware                                                            |
| **Primary Alternative** | Express, Fastify                                                                                                    |

**Packages in use**:

| Package                      | Version    | Purpose                                                   |
| ---------------------------- | ---------- | --------------------------------------------------------- |
| `hono`                       | `5.0.3`    | Web framework, routing, SSR                               |
| `@hono/bun`                  | `1.0.2`    | Bun adapter (WebSocket, conninfo, SSG), out of core in v5 |
| `@hono/zod-openapi`          | `1.6.4`    | OpenAPI document generator (fed raw JSON Schema; no Zod)  |
| `@scalar/hono-api-reference` | `^0.12.34` | API reference UI from OpenAPI spec                        |

---

### Better Auth 1.7.31

| Field                   | Value                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------- |
| **Current Version**     | `1.7.31` (exact pin, no caret — see `framework/better-auth.md`)                     |
| **License**             | MIT                                                                                 |
| **Funding / Backing**   | $5M seed (Peak XV Partners + Y Combinator, 2024)                                    |
| **Maintainer Count**    | Small team (Bereket Thomas + ~5 core contributors)                                  |
| **Release Cadence**     | Weekly (very active; v1.4.x had rapid feature additions)                            |
| **API Stability**       | Maturing — v1.x API is usable but plugin API still evolving                         |
| **Upgrade Risk**        | Medium — auth is foundational; session/cookie behavior changes need careful testing |
| **Primary Alternative** | Lucia Auth, Auth.js (NextAuth)                                                      |

**Notes**: Better Auth manages user sessions, OAuth, and the `drizzleAdapter` for auth tables. The `admin` plugin and session configuration are project-specific. Minor version upgrades have historically added breaking plugin changes. The session `freshAge` behavior (added in v1.4.7) requires verification after upgrades.

---

### Drizzle ORM 1.0.0-rc.6

| Field                   | Value                                                                                               |
| ----------------------- | --------------------------------------------------------------------------------------------------- |
| **Current Version**     | `1.0.0-rc.6` (drizzle-orm), `1.0.0-rc.6` (drizzle-kit) — both pinned EXACTLY                        |
| **License**             | Apache 2.0                                                                                          |
| **Funding / Backing**   | Drizzle Team (bootstrapped; no disclosed external funding)                                          |
| **Maintainer Count**    | Small team (Aleksandr Blokh + ~3 core contributors)                                                 |
| **Release Cadence**     | Weekly (very active development)                                                                    |
| **API Stability**       | Maturing — pre-1.0; API surface has been largely stable since v0.30; `bun-sql` driver added v0.39.0 |
| **Upgrade Risk**        | Medium — pre-1.0 versioning; `bun:sql` driver integration is non-standard                           |
| **Primary Alternative** | Prisma, Kysely                                                                                      |

**Notes**: Sovrium uses the `drizzle-orm/bun-sql` driver (native `bun:sql` module, no external PostgreSQL driver for queries). This driver is Bun-specific and was introduced in drizzle-orm v0.39.0. Both `drizzle-orm` and `drizzle-kit` must be upgraded together — they share the migration-folder format, the kit writes it and the ORM reads it — which is why both carry EXACT pins rather than carets. The schema files live at `src/infrastructure/database/drizzle/schema.ts` (PostgreSQL) and `schema-sqlite.ts` (SQLite).

**v1 status (`1.0.0-rc.6`)**: this is the `rc` channel, not `latest` — npm `latest` is still `0.45.x` (`0.45.4` on 2026-11-25). The pin was taken deliberately ahead of GA; see [ADR-030](../architecture/decisions/030-drizzle-v1-migration-folders.md) for the decision and the rejected hold-for-GA alternative. The upgrade is **irreversible in practice**: `drizzle-kit up` rewrites the migration tree one-way and a v1 tree cannot be read by a v0 migrator, so rollback is a full `git revert` and only while no new migration has landed on top.

---

## Validation

## UI & Frontend

### React ^19.3.1

| Field                   | Value                                                                              |
| ----------------------- | ---------------------------------------------------------------------------------- |
| **Current Version**     | `^19.3.1` (react + react-dom)                                                      |
| **License**             | MIT                                                                                |
| **Funding / Backing**   | Meta (Facebook), large engineering team                                            |
| **Maintainer Count**    | Large team (Meta React core team, 10+ engineers)                                   |
| **Release Cadence**     | Quarterly (major versions every 1-2 years; patch releases as needed)               |
| **API Stability**       | Stable — React 19 is a stable release; hooks API unchanged                         |
| **Upgrade Risk**        | Low — React is confined to the presentation layer; SSR via Hono's `renderToString` |
| **Primary Alternative** | Preact, Solid.js                                                                   |

**Notes**: Sovrium uses React 19 for SSR (Hono + `renderToString`). The React Compiler (`babel-plugin-react-compiler`) is NOT used — Bun does not yet support it. Manual memoization is therefore still required for performance-critical components.

---

### Tailwind CSS ^4.3.3

| Field                   | Value                                                                                              |
| ----------------------- | -------------------------------------------------------------------------------------------------- |
| **Current Version**     | `^4.3.3` (tailwindcss + `@tailwindcss/postcss`)                                                    |
| **License**             | MIT                                                                                                |
| **Funding / Backing**   | Tailwind Labs (profitable bootstrapped company)                                                    |
| **Maintainer Count**    | Small team (Adam Wathan + ~5 core team members)                                                    |
| **Release Cadence**     | Quarterly (v4 is a recent complete rewrite)                                                        |
| **API Stability**       | Stable — v4 rewrite complete; `@theme` directive and CSS-first config are settled                  |
| **Upgrade Risk**        | Low — CSS compilation is abstracted by the custom compiler in `src/infrastructure/css/compiler.ts` |
| **Primary Alternative** | UnoCSS                                                                                             |

**Notes**: Sovrium uses a custom programmatic CSS compiler (`src/infrastructure/css/compiler.ts`) rather than static PostCSS configuration files. Tailwind is invoked programmatically via the PostCSS plugin API. The `tw-animate-css` package provides pre-built animation classes.

---

### TanStack Query 5.108.4

| Field                   | Value                                                                                                        |
| ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| **Current Version**     | `5.108.4` (`@tanstack/react-query`). `@tanstack/react-query-devtools` was removed 2026-09-03 — zero imports. |
| **License**             | MIT                                                                                                          |
| **Funding / Backing**   | Community (Tanner Linsley, creator; open-source sponsors)                                                    |
| **Maintainer Count**    | Solo maintainer + active contributor community (~10 regular contributors)                                    |
| **Release Cadence**     | Monthly (v5 is the current stable major)                                                                     |
| **API Stability**       | Stable — v5 released 2023; `useQuery`, `useMutation`, `useInfiniteQuery` API settled                         |
| **Upgrade Risk**        | Low — standard hooks API, no deep coupling                                                                   |
| **Primary Alternative** | SWR                                                                                                          |

---

### TanStack Table 9.3.1

| Field                   | Value                                                     |
| ----------------------- | --------------------------------------------------------- |
| **Current Version**     | `9.3.1`                                                   |
| **License**             | MIT                                                       |
| **Funding / Backing**   | Community (Tanner Linsley, creator; open-source sponsors) |
| **Maintainer Count**    | Solo maintainer + active contributor community            |
| **Release Cadence**     | Monthly                                                   |
| **API Stability**       | Stable line, but v9 (2026-08) was a broad rewrite         |
| **Upgrade Risk**        | Moderate — major upgrades rewrite the API surface         |
| **Primary Alternative** | AG Grid (open-source tier)                                |

> **The "v8 API stable for 2+ years" reading did not survive contact with v9.** It was
> true when written and read as a forecast, which it was not: v9 (9.0.0, 2026-08) replaced
> the single `useReactTable` hook with an explicit feature registry, removed
> `table.getState()`, added `TFeatures` as the first generic on every container type, went
> ESM-only, and pulled in `@tanstack/react-store` as a new runtime dependency. The upgrade
> touched 21 files and needed a new house-pattern module. Stability _within_ a major is
> genuine here; the row now says that instead. Sovrium's exposure stays contained for a
> structural reason rather than a hopeful one — the library is confined to one lazy island
> (`src/presentation/islands/data-table/`) and reached through a single aliasing module.

---

## Testing

### Playwright 1.66.1

| Field                   | Value                                                                                                                                                                                                                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Current Version**     | `1.66.1` (exact pin — `playwright` and `@playwright/test` move in lockstep with the downloaded browser binaries; the test server is bound and addressed as `127.0.0.1`, because 1.63's first connection to `localhost` waited ~4 s on the CI runner — see `playwright.config.ts`) |
| **License**             | Apache 2.0                                                                                                                                                                                                                                                                        |
| **Funding / Backing**   | Microsoft (corporate-backed, dedicated team)                                                                                                                                                                                                                                      |
| **Maintainer Count**    | Large team (Microsoft, 15+ engineers)                                                                                                                                                                                                                                             |
| **Release Cadence**     | Monthly (very regular releases with browser updates)                                                                                                                                                                                                                              |
| **API Stability**       | Stable — API has been consistent since v1.20; ARIA snapshot API added v1.41                                                                                                                                                                                                       |
| **Upgrade Risk**        | Low — upgrades primarily bundle new browser binaries; API changes are rare and additive                                                                                                                                                                                           |
| **Primary Alternative** | Cypress, Puppeteer                                                                                                                                                                                                                                                                |

**Notes**: Playwright is used for all E2E tests in the `specs/` directory. ARIA snapshots (`toMatchAriaSnapshot`) and visual screenshots (`toHaveScreenshot`) are stored in `specs/**/__snapshots__/`. Browser binaries must be reinstalled after version upgrades (`bunx playwright install`).

---

## Utilities

| Dependency                                 | Version                   | License    | Backing                                                                       | Stability | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------ | ------------------------- | ---------- | ----------------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `nodemailer`                               | `^10.3.1`                 | MIT        | Community (Andris Reinman, solo)                                              | Stable    | Used for SMTP email sending                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `sanitize-html`                            | `^2.18.1`                 | MIT        | Community (Apostrophe Technologies)                                           | Stable    | **The** HTML sanitizer; security-critical. DOM-free and SSR-safe under Bun. Canonical API `sanitizeRichTextHTML` — see `@docs/infrastructure/security/html-sanitization.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `lucide-react`                             | `^1.66.0`                 | ISC        | Community (fork of Feather Icons)                                             | Stable    | Icon library; dynamic resolution from kebab-case names in app schema. Geometry moved from `iconNode` to `icon.node` at 1.47, so the exact `1.39.0` hold is lifted; a bump can also move an island mount ceiling. See `@docs/infrastructure/ui/lucide-react.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `postcss`                                  | `^8.5.32`                 | MIT        | Community (Andrey Sitnik + Eva Minich)                                        | Stable    | Required by Tailwind CSS programmatic compiler                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `tw-animate-css`                           | `^1.4.0`                  | MIT        | Community                                                                     | Stable    | Pre-built animation classes for Tailwind v4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `jose`                                     | `6.2.18` (exact)          | MIT        | Community (Filip Skokan, solo)                                                | Stable    | JWT/JWS primitives. Kept as an EXACT top-level pin because it is a non-optional peer of `@better-auth/core`; the pin is what prevents two copies resolving. Only a type import in `src/` today (`JWTPayload`, in `server/route-setup/mcp/auth.ts`) — that is not a reason to remove it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `@peculiar/asn1-{schema,x509,cms,ess,tsp}` | `3.1.1` (exact, all five) | MIT        | Community (PeculiarVentures)                                                  | Stable    | ASN.1 schemas for the native e-signature seal: CMS `SignedData` for a PAdES seal (`cms`, `x509`, `schema`), the `signing-certificate-v2` attribute (`ess`) and RFC 3161 timestamp requests and responses (`tsp`). Pinned exactly and together because the five move as one release line. Since 3.0 the line is ESM-only and takes `asn1js` 4 and `@peculiar/utils` 4 as peers; `@simplewebauthn/server` still pulls the 2.x line (through `@peculiar/x509` 1.x), which must sit under it as ONE copy: the type registry is module state, so a second 2.x copy makes ES256 passkey sign-in fail. Four devDependencies (`asn1-android`, `asn1-csr`, `asn1-ecc`, `x509`, see § Dev Dependencies) make Bun nest it that way. Two registries therefore coexist, one per major, and no object may cross between the seal code and the passkey code. Seal output is byte-identical across 2.11.1 → 3.1.0 for fixed inputs, and 2.x-written evidence verifies under 3.x. Imported DYNAMICALLY by the sealing code so a server that never seals never loads them. **`@peculiar/x509` stays banned as a direct import**: it drags `reflect-metadata` and `tsyringe` (a global `Reflect` polyfill and a DI container) into whatever imports it; it is present only as `@simplewebauthn/server`'s transitive. `asn1-rsa`/`asn1-ecc` stay transitive: the seal signs with `node:crypto`, not through their schemas. Also used by the E2E TSA double (`specs/fixtures/tsa-double.ts`) |
| `@aws-sdk/client-s3`                       | `^3.1161.0` (**dev**)     | Apache 2.0 | Amazon                                                                        | Stable    | **No longer a production dependency.** Decision D3 landed: `src/infrastructure/storage/s3-adapter.ts` runs on Bun's native `Bun.S3Client`, and `@aws-sdk/s3-request-presigner` is GONE entirely. What remains is a devDependency for ONE consumer — `specs/fixtures/storage.ts`, which needs bucket-level operations against MinIO (`CreateBucketCommand`, `DeleteBucketCommand`, `DeleteObjectsCommand`, `ListObjectsV2Command`) that `Bun.S3Client` does not expose. Exit condition: delete it when Bun's S3 client grows bucket-level ops, or when the fixture drives MinIO over its HTTP API directly                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `mmdb-lib`                                 | `3.0.5` (exact)           | MIT        | Community (Dmitry Shirokov, solo)                                             | Stable    | MaxMind DB reader for the form country block (parity `GATE-4`), over an operator-supplied GeoIP file. Zero dependencies. Installed ahead of its first import ([ADR-061](../architecture/decisions/061-parity-wave-1-runtime-dependency-intake.md) D5)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `fast-xml-parser`                          | `5.12.1` (exact)          | MIT        | Community (Amit Gupta, solo)                                                  | Stable    | XML parse and build for the XML steps and the RSS trigger (parity `STEPX-5`, `STEPX-11`). Also a production transitive through `@better-auth/sso` (`^5.8.0`); the direct pin dedupes. Moved from 5.11.2 for GHSA-474x-hrwr-fgx4 (ADR-061 A1). Parse with `processEntities: false` and a size cap (ADR-061 D4)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `ssh2`                                     | `1.17.0` (exact)          | MIT        | Community (Brian White, solo)                                                 | Stable    | SFTP for the transfer step (parity `STEPX-8`); `@types/ssh2` `1.15.6` is its dev companion. Runs its pure-JS crypto under Bun: its native addons never load there, but `bun build --compile` embeds them for the host. Binary behaviour and the slice's obligations: ADR-061 D3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `@noble/curves`                            | `2.4.0` (exact)           | MIT        | Community (Paul Miller, solo; audited by Cure53 2024-09 and Kudelski 2023-09) | Stable    | secp256k1 signature recovery for Ethereum wallet sign-in (parity `AUTHX-4`), imported only as `@noble/curves/secp256k1.js` by the wallet signature adapter. Bun has no secp256k1. Depends on `@noble/hashes` 2.4.0 exactly. Confined by ESLint `no-restricted-imports` (`CONFINED_AUTH_PROTOCOL_PATTERNS`); installed ahead of its first import ([ADR-066](../architecture/decisions/066-ldap-and-wallet-sign-in-dependencies.md) D2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `@noble/hashes`                            | `2.4.0` (exact)           | MIT        | Community (Paul Miller, solo)                                                 | Stable    | `keccak_256` for the Ethereum address check, beside `@noble/curves`. Already a production transitive of Better Auth and `@better-auth/utils`; the direct pin dedupes with theirs. Confined to the wallet signature adapter like `@noble/curves` (ADR-066 D2)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `ldapts`                                   | `9.3.3` (exact)           | MIT        | Community (Jim Geurts, solo)                                                  | Stable    | LDAP client for the LDAP SSO provider (parity `SSOX-1`), imported only by the LDAP directory adapter, which dials the judged address with the declared name as `servername`. Pure TypeScript over Node built-ins, no native add-on, no install script. Its one dependency, `strict-event-emitter-types` 2.0.0 (ISC, types only), ships no licence file and is attributed from a supplement. Confined by ESLint like the two above; installed ahead of its first import (ADR-066 D1)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `basic-ftp`                                | `6.2.6` (exact)           | MIT        | Community (Patrick Juchli, solo)                                              | Stable    | FTP and FTPS for the transfer step (parity `STEPX-8`). Zero dependencies. 6.2.1 to 6.2.6 each fixed a published advisory, so bump it on every advisory rather than holding a pin; never `downloadToDir()` on a remote-controlled path (ADR-061 D4)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `postal-mime`                              | `4.2.1` (exact)           | MIT-0      | Community (Andris Reinman, solo; the `nodemailer` author)                     | Stable    | Raw RFC 5322 message parser for the email trigger (parity `AICHAT-2`, DEC-1552): the inbound-mail adapter in `src/infrastructure/` decodes the message a relay posts (and, later, one read from an IMAP mailbox) into headers, text, HTML and attachments, and the rest of the engine sees only that decoded, bounded shape. Zero dependencies, no install script, ESM and CJS builds. Never in the client bundle: confined by ESLint like the packages above, and installed ahead of its first import (ADR-061 D6, D7)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

> **Removed from this table (2026-07-25)** — four packages listed here are absent from
> `package.json` and are not direct dependencies:
>
> - **`dompurify`** — not merely absent but **banned** by standing rule S2. It requires a browser
>   DOM and is a **silent no-op under Bun SSR**: it returns its input unsanitized, which is worse
>   than having no sanitizer at all because it looks like protection. Replaced by `sanitize-html`.
> - **`nanoid`** — arrives transitively (e.g. via Better Auth), never imported by `src/`.
> - **`js-yaml`** — removed in the May 2026 dependency-reduction pass; YAML parsing now uses the
>   native `Bun.YAML.parse` (see `@docs/infrastructure/parsing/yaml.md`).
> - **`jiti`** — TypeScript config loading runs natively under Bun; no loader needed.

> **Removed 2026-09-03** — sixteen further packages left `package.json` in the
> dependency-hygiene pass, each measured at zero import sites first. The ones
> that had a fact sheet here: **`react-hook-form`** + **`@hookform/resolvers`**
> (forms are hand-rolled), **`@tanstack/react-query-devtools`**, and **`glob`**
> (its one call site moved to `Bun.Glob`). The rest — `openai`,
> `@anthropic-ai/sdk`, `@google/generative-ai`, `ws`,
> `@better-auth/drizzle-adapter`, four `@visx/*`, `codemirror`,
> `@tiptap/extension-code-block-lowlight`, `@apidevtools/json-schema-ref-parser`
> — were never listed.

> **Removed 2026-10-13** — the remaining six `@visx/*` packages (`axis`, `group`,
> `responsive`, `scale`, `shape`, `xychart`) left with the shadcn parity P7 chart
> swap: the chart island draws through recharts and shadcn's chart anatomy
> (`docs/infrastructure/ui/recharts.md`), and the graph island's edge path is a
> local generator. `mitt`, which only visx pulled in, left the licence
> supplements with them.

---

## Dev Dependencies

| Dependency                   | Version           | License    | Backing                        | Stability | Notes                                                                                                              |
| ---------------------------- | ----------------- | ---------- | ------------------------------ | --------- | ------------------------------------------------------------------------------------------------------------------ |
| `eslint`                     | `10.15.0` (exact) | MIT        | OpenJS Foundation              | Stable    | Exact pin for reproducibility; flat config; v10 since 2026-10-05                                                   |
| `typescript-eslint`          | `^8.72.1`         | MIT        | typescript-eslint team         | Stable    | TypeScript-aware lint rules                                                                                        |
| `prettier`                   | `^3.9.10`         | MIT        | Community                      | Stable    | Runtime library: formats `sovrium build` HTML. The repository formatter is `bun fmt` (ADR-049)                     |
| `knip`                       | `6.48.0` (exact)  | MIT        | Community (Lars Kappert, solo) | Stable    | Unused code/dependency detection                                                                                   |
| `drizzle-kit`                | `1.0.0-rc.6`      | Apache 2.0 | Drizzle Team                   | Maturing  | Exact pin; must be upgraded in lockstep with `drizzle-orm`                                                         |
| `@playwright/test`           | `1.66.1` (exact)  | Apache 2.0 | Microsoft                      | Stable    | Test runner for E2E specs                                                                                          |
| `@testcontainers/postgresql` | `^12.2.1`         | MIT        | AtomicJar / Docker Inc.        | Stable    | PostgreSQL test containers                                                                                         |
| `otplib`                     | `^13.6.0`         | MIT        | Community                      | Stable    | TOTP code generation for 2FA E2E tests only (`specs/api/auth/two-factor/`)                                         |
| `@axe-core/playwright`       | `4.14.0` (exact)  | MPL-2.0    | Deque Systems                  | Stable    | WCAG 2 A/AA + 2.1 AA sweep for the RGAA gate spec (`specs/accessibility/`); pulls `axe-core` 4.14.0; never shipped |
| `parse5`                     | `8.1.1` (exact)   | MIT        | Community (inikulin, fb55)     | Stable    | WHATWG HTML parser; unit tests only (`src/**/*.test.ts`), the parse oracle of the markup-fill structure test       |
| `@peculiar/*` (4 anchors)    | `3.1.x` (exact)   | MIT        | PeculiarVentures               | Stable    | Install anchors, never imported nor shipped: keep one `asn1-schema` 2.x copy (reason, exit: `knip.config.ts`)      |

---

## Migration Alternatives Matrix

Summary of effort required to replace each critical dependency if needed:

| Dependency         | Primary Alternative | Migration Effort | Key Constraint                                                                               |
| ------------------ | ------------------- | ---------------- | -------------------------------------------------------------------------------------------- |
| **Effect.ts**      | fp-ts + io-ts       | Very High        | 277+ domain files; Schema, Context, Layer, gen syntax throughout all 4 layers                |
| **Better Auth**    | Lucia Auth          | High             | Auth is foundational; session management, `drizzleAdapter`, admin plugin all require porting |
| **Drizzle ORM**    | Prisma              | Medium           | 7+ repository ports abstract DB access; schema format differs significantly                  |
| **Hono**           | Express / Fastify   | Low              | Thin presentation layer; routes use standard Request/Response; middleware is minimal         |
| **Bun**            | Node.js + esbuild   | Medium           | `bun:sql` (PostgreSQL driver), `Bun.file()` (CSS compiler, CLI), built-in test runner        |
| **React**          | Preact / Solid.js   | Medium           | Confined to `src/presentation/`; SSR via `renderToString` would need adapter                 |
| **Tailwind CSS**   | UnoCSS              | Low              | Utility classes; programmatic compiler is abstracted in `src/infrastructure/css/compiler.ts` |
| **TanStack Query** | SWR                 | Low              | Standard hooks API; no deep coupling beyond `useQuery` / `useMutation`                       |
| **TanStack Table** | AG Grid (OSS)       | Low              | Headless library; markup and styling are fully controlled by Sovrium components              |
| **Playwright**     | Cypress             | Medium           | ARIA snapshot format and visual snapshot storage differ between tools                        |
| **TypeScript**     | None                | N/A              | De facto standard; no viable alternative                                                     |

---

## Review Cadence

| Review Type                    | Frequency  | Trigger                                                                                                                 |
| ------------------------------ | ---------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Routine version review**     | Quarterly  | Check for deprecation notices, new majors, abandoned packages                                                           |
| **Deep sustainability review** | Annual     | Evaluate community health, funding status, API stability trajectory                                                     |
| **Immediate review**           | On trigger | Funding announcement (raise or shutdown), license change, critical CVE, maintainer departure, major API breaking change |

**Recommended quarterly checks**:

1. Run `bun update --dry-run` to see available updates
2. Check GitHub Pulse for each critical dependency (commits, issues, PRs)
3. Verify no license changes via `license-checker` or similar tool
4. Check npm weekly download trends for significant drops

---

## Advisories with no available fix

Four are tolerated, in the desktop app's Rust dependencies, for one old copy no app contains. The
two npm baselines of `Dependency Audit` (`.audit-ignore` and `desktop/.audit-ignore`) hold no entry,
so every advisory `bun audit` reports fails the gate.

| Advisory                                | Crate      | Copy in the lockfile | Fixed in       |
| --------------------------------------- | ---------- | -------------------- | -------------- |
| RUSTSEC-2026-0724 (GHSA-pw6x-mf6v-82h4) | `zbus`     | 4.4.0                | 5.19.1, 6.9.0  |
| RUSTSEC-2026-0740                       | `zbus`     | 4.4.0                | 5.19.2, 6.10.0 |
| RUSTSEC-2026-0752                       | `zbus`     | 4.4.0                | 5.19.3, 6.12.0 |
| RUSTSEC-2026-0741                       | `zvariant` | 4.2.0                | 5.15.2         |

The rule is the same for the four entries of `desktop/src-tauri/.audit-ignore`:

- **Verdict**: tolerated only while no built app contains the copy. In `desktop/src-tauri/`,
  `cargo tree --locked --target all -i zbus@4.4.0` finds nothing to print, and neither does
  `zvariant@4.2.0`. The Linux app compiles `zbus` 5.19.3 and `zvariant` 5.15.2, which have the fixes.
  The gate matches the id alone, so the compiled copies stay at those versions or above.
- **Why the copy stays**: the `crypto-rust` feature of `keyring` names an optional crate that depends
  on `zbus` 4, so Cargo locks it without compiling it, and `cargo audit` reads the lockfile. The
  feature stays: `keyring` also reads it to encrypt its Secret Service session.
- **Clears when** `keyring` no longer locks `zbus` 4.
- **Expires**: 2027-01-31. The gate fails from that date until the advisories are re-reviewed.

The `ts-morph` override keeps the 10.x line of `minimatch` out of the lockfile (GHSA-g3hv-75wg-m249,
GHSA-c859-jr93-m5j4).

A transitive advisory fixed only in a new major is cleared with a flat `overrides` entry when the
parent's use of the package is compatible across that major (as for `css-what` ^8.1.0 under
`cheerio-select` and `css-select`, which only changed to ESM-only at 8.0.0). When it is not, the
tolerance goes in the baseline of the lockfile concerned with its review note and `expires:` date,
and its verdict and clearing condition come back here.

When the only thing in the way is a small incompatibility in a parent that has no newer release, the
override comes with a patch of that parent under `patches/` (`bun patch`, `patchedDependencies`).
`domutils` ^4.1.0 is the one case: `cheerio-select` 2.1.0 and `css-select` 5.2.2, both under `juice`,
call an export that version 4 dropped. `patches/README.md` holds the reason, the removal condition
(a `cheerio-select` built for `domutils` 4) and what notices a patch that stops applying. `bun install`
stops when a declared patch file is missing, so anything that installs from a copy of `package.json`
copies `patches/` with it.

---

## Cross-References

- `@docs/architecture/dependency-risk-assessment.md` — Architectural risk analysis and mitigation strategies per dependency
- ESLint Zod ban: `eslint/infrastructure.config.ts` (the package is uninstalled; the rule keeps it from returning)
- CSS compiler: `src/infrastructure/css/compiler.ts` (Tailwind programmatic integration)
- Database entry point: `src/infrastructure/database/drizzle/db.ts` (Drizzle + bun:sql)

---

_Last Updated: 2026-12-30_
