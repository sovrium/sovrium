# Serving Static Assets (Server Mode)

> **Feature Area**: CLI - Serve Static Assets + SEO in Server Mode
> **Source**: `src/cli/commands/start.ts`, `src/infrastructure/server/route-setup/static-assets.ts`, `src/application/use-cases/server/static-content-generators.ts`
> **E2E Specs**: `specs/cli/serving-static-assets/` (split by concern)

---

## Overview

`sovrium start` (server mode) serves a directory of static assets **and** generates `/sitemap.xml` + `/robots.txt` on the fly, as `sovrium build` does, while keeping dynamic SSR pages live. A developer points the server at a public
directory (logos, favicons, downloadable files, a hand-authored `index.html`,
stylesheets, scripts) and those files are served at their relative path, with the
two SEO routes derived from the app's pages at request time.

This is the operator/CLI-facing "serve static assets" feature. The public
directory and base URL are **operator concerns** (CLI flag / env var), not schema
fields — consistent with the infrastructure-in-env rule. SEO output reuses the per-page `sitemap`/`meta` configuration in `src/domain/models/app/pages/sitemap.ts`.

This feature is split into four cohesive concerns, each with its own spec file
under `specs/cli/serving-static-assets/`:

- **Configuration** (`public-directory-configuration.spec.ts`) — the `--publicDir`
  flag and the `SOVRIUM_PUBLIC_DIR` env var, and the flag-wins-over-env precedence.
- **Request handling** (`static-file-request-handling.spec.ts`) — serving files with
  the correct `Content-Type` (HTML, CSS, JS, WebVTT, and a binary PNG), cache headers,
  truthful `HEAD` answers, and byte ranges.
- **Precedence & errors** (`page-precedence-and-misses.spec.ts`) — dynamic SSR pages
  win over the public directory at colliding paths; the public directory is a
  fall-through; a miss yields `404` (not `500`).
- **SEO routes** (`live-sitemap-and-robots-routes.spec.ts`) — the live `/sitemap.xml`
  and `/robots.txt` routes, base-URL derivation (request `Host` + `X-Forwarded-Proto`,
  overridable via `BASE_URL`), and SEO routes winning over same-named public-dir files.

### How publicDir resolves

The CLI walks a 4-step fallback chain, anchored to the directory containing
`app.yaml` (NOT process.cwd()) so the same binary in two shells serves the
same files regardless of CWD:

```bash
# 1. Explicit flag (highest priority)
sovrium start app.yaml --publicDir ./public

# 2. Env var (used when no flag is given)
SOVRIUM_PUBLIC_DIR=./public sovrium start app.yaml

# 3. Anchored default: ./public next to app.yaml (the conventional zero-config form)
sovrium start app.yaml
# Serves <dirname(app.yaml)>/public/ when that directory exists; silently skips otherwise.

# Opt out — either form disables static-asset serving entirely
sovrium start app.yaml --no-publicDir
SOVRIUM_PUBLIC_DIR=none sovrium start app.yaml

# Flag wins over env var
SOVRIUM_PUBLIC_DIR=./env-public sovrium start app.yaml --publicDir ./flag-public
# Serves from ./flag-public
```

Inline schema (`APP_SCHEMA='{...}' sovrium start`) has no anchor → the
anchored default does NOT apply; only the explicit flag or env var counts.

### Request routing order

```
Incoming request
  ├─ matches a dynamic SSR page path?     → SSR page wins (publicDir ignored)
  ├─ path is /sitemap.xml or /robots.txt? → generated on the fly (wins over a same-named file)
  ├─ file exists under publicDir?         → served with Content-Type + cache headers
  └─ otherwise                            → 404 (never 500)
```

### Base URL derivation (server mode)

The generated `/sitemap.xml` and `/robots.txt` need an absolute base URL. In
server mode it is derived per request:

1. `BASE_URL` environment variable, when set (operator override).
2. Otherwise the request `Host` header combined with `X-Forwarded-Proto`
   (defaulting to `http` when the proto header is absent).

---

### Shared folders

An app may list folders outside its own under `sharedFolders` ([shared config folders](./shared-config-folders.md), `US-CLI-SHARED-CONFIG-FOLDERS-001`). Each listed folder's `public/` is a public root served after the app's own: the app's file wins at a shared path, the same path in two listed folders is refused at start, and a file linking outside its folder is never served (`CLI-SERVE-STATIC-030` to `-032`). `SOVRIUM_PUBLIC_DIR` and `--publicDir` replace the app's own root only; `--no-publicDir` and `SOVRIUM_PUBLIC_DIR=none` serve nothing, the shared roots included.

## US-CLI-SERVING-STATIC-ASSETS-CONFIG: Public Directory Configuration

**As a** developer running `sovrium start`,
**I want to** point the server at a static-assets directory via the `--publicDir` flag, the `SOVRIUM_PUBLIC_DIR` environment variable, or the anchored `./public`-next-to-`app.yaml` default — with explicit `--no-publicDir` / `SOVRIUM_PUBLIC_DIR=none` opt-outs — and have well-known secret-file shapes and symlink escapes silently blocked,
**so that** I can serve logos, downloads, and hand-authored files alongside my dynamic app without a separate static-file server, with the default doing the right thing zero-config, and without an accidental `.env` commit silently leaking secrets through the file route.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                             | Status |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-SERVE-STATIC-001               | `sovrium start --publicDir <dir>` serves a file from `<dir>` at its relative path                                                                                     | ✅     |
| CLI-SERVE-STATIC-002               | `SOVRIUM_PUBLIC_DIR=<dir> sovrium start` (no flag) serves a file from `<dir>`                                                                                         | ✅     |
| CLI-SERVE-STATIC-003               | When both are set, `--publicDir` flag wins over `SOVRIUM_PUBLIC_DIR` env var                                                                                          | ✅     |
| CLI-SERVE-STATIC-016               | With no flag and no env var, `sovrium start` serves `./public` resolved relative to the directory containing `app.yaml` (NOT process.cwd())                           | ✅     |
| CLI-SERVE-STATIC-017               | When the resolved default `./public` does not exist, server starts normally with a debug log and no static-asset route mounted                                        | ✅     |
| CLI-SERVE-STATIC-018               | `--no-publicDir` flag and `SOVRIUM_PUBLIC_DIR=none` sentinel both disable static serving even when `./public` exists; pages and SEO routes still serve                | ✅     |
| CLI-SERVE-STATIC-019               | Requests for blocklisted paths (`.env*`, `.git/**`, `node_modules/**`, `*.key`, `*.pem`, `*.sql`, `*.sqlite*`, `.sovrium/**`, `CLAUDE.md`) under publicDir return 404 | ✅     |
| CLI-SERVE-STATIC-020               | Symlinks under publicDir whose realpath escapes the publicDir root return 404 (never follow out-of-bound)                                                             | ✅     |
| CLI-SERVE-STATIC-025               | An explicitly named `SOVRIUM_PUBLIC_DIR` that does not exist logs one warning line naming it, and the server still starts                                             | ✅     |
| CLI-SERVE-STATIC-030               | A listed folder's `public/` files are served at their paths byte for byte, and the app's own public file wins at a path both hold                                     | ✅     |
| CLI-SERVE-STATIC-031               | The same public path in two listed folders is refused at start, naming both files                                                                                     | ✅     |
| CLI-SERVE-STATIC-032               | A file in a listed folder's `public/` that links outside that folder is not served, while a regular file beside it is                                                 | ✅     |
| CLI-SERVE-STATIC-CONFIG-REGRESSION | Regression test covering the full public-directory-configuration workflow (incl. anchored default and opt-out)                                                        | ✅     |

### Implementation References

- Flag parsing: `src/cli/runtime/dispatch.ts` — `--publicDir <path>` (value flag) and `--no-publicDir` (boolean opt-out); `parsed.publicDir` is tri-state `string | false | undefined`.
- Default resolver: `src/cli/commands/option-parsing.ts` — `resolveDefaultPublicDir(configFilePath)` returns `<dirname(resolve(configFilePath))>/public`, or `undefined` for inline schema; `isPublicDirOptOut(value)` recognizes the literal `'none'` env sentinel.
- Fallback chain: `src/cli/commands/start.ts` and `src/cli/commands/build.ts` — `--publicDir` flag wins, then `SOVRIUM_PUBLIC_DIR`, then the anchored default; the opt-out forms (`--no-publicDir` flag, `SOVRIUM_PUBLIC_DIR=none`) short-circuit the chain.
- Route hardening: `src/infrastructure/server/route-setup/static-assets.ts` — `setupPublicDirRoute` realpath()s the dir once at mount, applies `PUBLIC_DIR_SECRET_BLOCKLIST` per request (404 fall-through on match, anti-enumeration), and resolves each target's realpath to verify it stays under the root.
- Startup-summary line: `src/infrastructure/server/startup-degradation-phases.ts` — `collectPublicDirPhases(publicDir)` emits `✓ Public directory: <formatted-path>` when the dir exists; silent on the silent-skip path.
- Server wiring: `src/application/use-cases/server/start-server.ts` (`StartOptions.publicDir`) → `src/infrastructure/server/server.ts` → `setupPublicDirRoute`.

### Notes

- **A missing default stays quiet; a missing explicit directory does not.** An absent `./public` beside the config is the normal state of an app with no static files, so it is only a debug line (`CLI-SERVE-STATIC-017`). A directory the operator NAMED with `SOVRIUM_PUBLIC_DIR` is a typo or an unbuilt asset tree, so its absence is one warning line naming the path (`CLI-SERVE-STATIC-025`); the server still starts.
- The anchor is the **config-file directory**, not `process.cwd()` — running `cd elsewhere && sovrium start ./app.yaml` still serves the same `<dirname(app.yaml)>/public/` files. This stabilizes the default across shell `cd` operations.
- The blocklist returns **404, not 403**, per S1 (anti-enumeration) so an attacker probing for `.env.production` cannot learn whether the file exists from a 403-vs-404 distinction.
- The `setupPublicDirRoute` helper is async because `realpath` is captured once at mount; `setupStaticAssets`, `createHonoApp`, and `buildHonoAppFromConfig` propagate the `Promise<Readonly<Hono>>` accordingly. The `createServer` Effect surface threads the awaited result through `Effect.promise(...)`.

## US-CLI-SERVING-STATIC-ASSETS-REQUEST: Static File Request Handling

**As a** developer serving static assets in server mode,
**I want to** have files returned with the correct `Content-Type` and cache headers — including binary files like PNGs served byte-for-byte, captions under their own type, a `HEAD` answer that states the real length, and byte ranges a player can discover and use,
**so that** browsers render stylesheets, execute scripts, display images and load caption tracks correctly, players can seek in a video, and files benefit from caching just like the `sovrium build` output.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                         | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-SERVE-STATIC-004                | `GET /index.html` returns the file with `Content-Type: text/html`                                                                 | ✅     |
| CLI-SERVE-STATIC-005                | `GET /style.css` returns `Content-Type: text/css`; `GET /app.js` returns a JS Content-Type                                        | ✅     |
| CLI-SERVE-STATIC-006                | `GET /logo.png` returns `Content-Type: image/png` and the exact PNG bytes (binary intact)                                         | ✅     |
| CLI-SERVE-STATIC-007                | Served static files include a `Cache-Control` response header                                                                     | ✅     |
| CLI-SERVE-STATIC-026                | A WebVTT file under the public directory answers `text/vtt`                                                                       | ✅     |
| CLI-SERVE-STATIC-027                | `HEAD` on a static file answers the same length and type as `GET` with no body, and a blocked or missing path still answers `404` | ✅     |
| CLI-SERVE-STATIC-028                | A full `GET` and a `HEAD` on a static file answer `Accept-Ranges: bytes` exactly once                                             | ✅     |
| CLI-SERVE-STATIC-029                | A `Range` request on a static file answers `206` with the requested bytes and exactly one `Accept-Ranges` header                  | ✅     |
| CLI-SERVE-STATIC-REQUEST-REGRESSION | Regression test covering the full static-file-request-handling workflow                                                           | ✅     |

### Implementation References

- Public-dir route: `src/infrastructure/server/route-setup/public-dir-route.ts` (`setupPublicDirRoute` — serves `Bun.file(publicDir + path)`; Content-Type from `inferMimeFromKey`; `Cache-Control` from `getCacheControlHeader()`)
- Extension table: `src/domain/kernel/identity/mime-types.ts` (shared with the bucket routes, so a row added for a public file also changes what a bucket path names; see `APP-BUCKETS-SIGNED-URLS-061`)

### Notes

- **Why `CLI-SERVE-STATIC-029` counts the header.** The runtime answers a `Range` request with `206` and writes `Accept-Ranges` itself, so a route that added the header unconditionally would send it twice on a `206`. The spec reads the socket because an HTTP client folds a repeated header into one value.

## US-CLI-SERVING-STATIC-ASSETS-PRECEDENCE: Page Precedence And Misses

**As a** developer serving static assets in server mode,
**I want to** have dynamic SSR pages win over static files at colliding paths, the public directory act as a fall-through for non-page paths, and unmatched paths return a clean `404`,
**so that** my app's routes are never shadowed by stray files, static files still serve at their own paths, and a missing asset never surfaces as a server error.

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                    | Status |
| -------------------------------------- | -------------------------------------------------------------------------------------------- | ------ |
| CLI-SERVE-STATIC-008                   | A dynamic SSR page at `/` wins over an `index.html` in the public directory                  | ✅     |
| CLI-SERVE-STATIC-009                   | A public-directory file at a non-page path (e.g. `/logo.png`) is served (fall-through)       | ✅     |
| CLI-SERVE-STATIC-010                   | A request for a path absent from both pages and the public directory returns `404` not `500` | ✅     |
| CLI-SERVE-STATIC-PRECEDENCE-REGRESSION | Regression test covering the full page-precedence-and-misses workflow                        | ✅     |

### Implementation References

- Routing order: `src/infrastructure/server/server.ts` (page routes mounted before the public-dir catch-all; `setupPublicDirRoute` calls `next()` on a miss, falling through to the `404` handler)
- Public-dir route: `src/infrastructure/server/route-setup/static-assets.ts` (`setupPublicDirRoute` is a `GET /*` catch-all that only responds when the file exists)

## US-CLI-SERVING-STATIC-ASSETS-SEO: Live Sitemap And Robots Routes

**As a** developer serving static assets in server mode,
**I want to** have `/sitemap.xml` and `/robots.txt` generated live from my pages, with the base URL derived from the request `Host`/`X-Forwarded-Proto` (or overridden by `BASE_URL`), and these SEO routes winning over same-named files in the public directory,
**so that** crawlers always get an accurate, up-to-date sitemap and robots policy without a build step, addressed at whatever host the server is reached on.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                  | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------ | ------ |
| CLI-SERVE-STATIC-011            | `GET /sitemap.xml` returns XML listing the app's indexable page paths                      | ✅     |
| CLI-SERVE-STATIC-012            | `GET /robots.txt` returns a robots policy that references the sitemap URL                  | ✅     |
| CLI-SERVE-STATIC-013            | Sitemap/robots base URL derives from request `Host` + `X-Forwarded-Proto` (default `http`) | ✅     |
| CLI-SERVE-STATIC-014            | `BASE_URL` env var overrides the request-derived base URL in sitemap/robots output         | ✅     |
| CLI-SERVE-STATIC-015            | `/sitemap.xml` and `/robots.txt` routes win over same-named files in the public directory  | ✅     |
| CLI-SERVE-STATIC-SEO-REGRESSION | Regression test covering the full live-sitemap-and-robots-routes workflow                  | ✅     |

### Implementation References

- Generators (pure, reused): `src/application/use-cases/server/static-content-generators.ts` (`generateSitemapContent(pages, baseUrl, options)`, `generateRobotsContent(pages, baseUrl, includeSitemap)`)
- Page SEO metadata source: `src/domain/models/app/pages/sitemap.ts` (per-page `sitemap.priority`/`sitemap.changefreq`, plus `meta.noindex`/`meta.robots`)
- Server SEO routes: `src/infrastructure/server/server.ts` (`/sitemap.xml` + `/robots.txt` are registered BEFORE the public-dir catch-all so they win; `baseUrl` comes from `BASE_URL` env else `X-Forwarded-Proto`/`http` + `Host` header)

### Notes

- `publicDir` and `baseUrl` are operator/CLI concerns and live in the CLI flag / env var, never in the app schema (infrastructure-in-env rule).
- The SEO generators are pure and shared with the `sovrium build` path; server mode serves two live routes that call them with a request-derived base URL.
- Precedence is intentional: SSR pages > generated SEO routes > public-directory files > `404`.

---

## US-CLI-SERVING-STATIC-ASSETS-LLMS: Live Llms Routes

**As a** developer serving static assets in server mode,
**I want to** have `/llms.txt` and `/llms-full.txt` generated live from my content-directory pages, with the base URL derived the same way as the sitemap (request `Host`/`X-Forwarded-Proto` or `BASE_URL`), and these routes winning over same-named files in the public directory,
**so that** AI agents always get an accurate, up-to-date llms.txt without a build step, addressed at whatever host the server is reached on.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                 | Status |
| -------------------------------- | ----------------------------------------------------------------------------------------- | ------ |
| CLI-SERVE-STATIC-021             | `GET /llms.txt` returns a llmstxt.org-structured document for the content-directory pages | ✅     |
| CLI-SERVE-STATIC-022             | `GET /llms-full.txt` returns the concatenated markdown bodies of the pages                | ✅     |
| CLI-SERVE-STATIC-023             | llms route absolute URLs derive from `Host` + `X-Forwarded-Proto` (or `BASE_URL`)         | ✅     |
| CLI-SERVE-STATIC-024             | `/llms.txt` and `/llms-full.txt` routes win over same-named files in the public directory | ✅     |
| CLI-SERVE-STATIC-LLMS-REGRESSION | Regression test covering the full live-llms-routes workflow                               | ✅     |

### Implementation References

- Generators (pure, reused): `src/application/use-cases/server/static-content-generators.ts` (`generateLlmsTxtContent` / `generateLlmsFullTxtContent`)
- Server llms routes: `src/infrastructure/server/server.ts` (`/llms.txt` + `/llms-full.txt` are registered BEFORE the public-dir catch-all so they win; `baseUrl` is derived the same way as for the SEO routes)

---

## Coverage Summary

| User Story                              | Title                          | Spec Count             | Status   |
| --------------------------------------- | ------------------------------ | ---------------------- | -------- |
| US-CLI-SERVING-STATIC-ASSETS-CONFIG     | Public Directory Configuration | 12 + 1 regression      | Complete |
| US-CLI-SERVING-STATIC-ASSETS-REQUEST    | Static File Request Handling   | 8 + 1 regression       | Complete |
| US-CLI-SERVING-STATIC-ASSETS-PRECEDENCE | Page Precedence And Misses     | 3 + 1 regression       | Complete |
| US-CLI-SERVING-STATIC-ASSETS-SEO        | Live Sitemap And Robots Routes | 5 + 1 regression       | Complete |
| US-CLI-SERVING-STATIC-ASSETS-LLMS       | Live Llms Routes               | 4 + 1 regression       | Complete |
| **Total**                               |                                | **32 + 5 regressions** |          |
