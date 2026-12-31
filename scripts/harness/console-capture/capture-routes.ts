/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which console routes exist, and where they are served.
 *
 * Two questions:
 *
 * - **Where.** `src/admin` standalone serves the console at the ROOT; every
 *   ordinary app auto-mounts it under `/_admin`. {@link withMountPrefix} is the
 *   whole of that difference.
 * - **Which.** One of the two route families is LIVE:
 *   `/design-system/components/<id>` comes from the HOST app's declared
 *   `components[]` — a set that changes with the base, so it cannot be frozen
 *   into `design-system-routes.json` at all.
 *
 * Everything here is pure: no browser, no fetch, no filesystem. The catalogue
 * read that feeds {@link buildAllRoutes} lives in `capture-console.ts` beside
 * the browser context that makes it.
 *
 * @see scripts/harness/console-capture/capture-console.ts
 */

import type { CaptureTarget } from './capture-targets'

/**
 * Folder name for a route: the path minus its leading `/`, with `/` -> `--`.
 *
 * Matches the corpus the first review built (`design-system--components--site-header`),
 * so a folder captured now lands beside the target-state board it is scored
 * against. The MOUNT is deliberately not part of it — see
 * {@link withMountPrefix}.
 */
export const slugForRoute = (route: string): string =>
  route.replace(/^\/+/, '').replaceAll('/', '--') || 'index'

/**
 * Normalise a `--mount-prefix` value to `''` or a single-slash-led, unslashed
 * path.
 *
 * `/_admin`, `_admin`, `/_admin/` and `//_admin//` all mean the same mount, and
 * the two spellings someone types at 2am are the bare one and the trailing
 * slash. Accepting all four is not leniency for its own sake: a prefix ending
 * in `/` would produce `/_admin//design-system`, which Hono matches as a
 * DIFFERENT path and answers 404 for — on every route, after the sign-in
 * succeeded, which reads as a broken console rather than as a typo.
 */
export const normalizeMountPrefix = (raw: string | undefined): string => {
  const trimmed = (raw ?? '').trim().replace(/^\/+/, '').replace(/\/+$/, '')
  return trimmed === '' ? '' : `/${trimmed}`
}

/**
 * Move a console PAGE route onto the mount.
 *
 * An exact identity at the root, so an unmounted run is byte-for-byte the run
 * it always was. `/` maps to the prefix ITSELF rather than to `/_admin/`,
 * because the mount root is where the console index lives.
 *
 * Applied to page routes and to nothing else — never to a slug, and never to
 * the API. See `Options.mountPrefix` in `capture-console.ts` for why both
 * exclusions are load-bearing rather than oversights.
 */
export const withMountPrefix = (path: string, prefix: string): string => {
  if (prefix === '') return path
  return path === '/' ? prefix : `${prefix}${path.startsWith('/') ? path : `/${path}`}`
}

/**
 * The console pages that exist independently of the live catalogue.
 *
 * Five entries. The Components page documents the HOST app's own `components[]`, so its
 * per-component pages are absent here.
 *
 * That family is derived per run from the console's own data, never listed here
 * and never frozen into the route file.
 */
export const FIXED_ROUTES: readonly string[] = [
  '/design-system',
  '/design-system/foundations',
  '/design-system/brand',
  '/design-system/voice',
  '/design-system/components',
]

/**
 * The Components index's own data source — the host app's declared templates.
 *
 * Read with `?subject=component`, exactly as the index page reads it
 * (`src/admin/config/pages/design-system/components.ts`). Two reasons this is
 * the right source rather than scraping the rendered index:
 *
 * - It is the SAME envelope the detail route's `params.name` validator is built
 *   from, so a derived route cannot address a name the console would 404. A
 *   name scraped out of the index's markup carries no such guarantee — it is
 *   whatever a card happened to print.
 * - It is JSON over the context's request API, so it costs one request rather
 *   than a page load, and needs no selector a design round can break.
 *
 * The endpoint is a HOST route and lives at the ROOT even when the console is
 * mounted.
 */
export const COMPONENT_USAGE_ENDPOINT = '/api/admin/design-system/usage'

/**
 * Build the whole corpus from the live component list plus the fixed pages.
 *
 * `--routes all` exists for the case where `routes.json` has not been written
 * yet, or has gone stale against the catalogue. The list is the same one the
 * detail page's `params` are vouched for by, so the derived corpus is exactly
 * what the console will serve — no derived route can 404.
 *
 * `components` is why `all` is now the ONLY way to reach the detail family: its
 * members are the host app's templates. Pass `[]` for a host that declares
 * none, which is a legitimate corpus rather than a failure — the index page has
 * an empty state for exactly that.
 */
export const buildAllRoutes = (components: readonly string[] = []): readonly CaptureTarget[] => [
  ...FIXED_ROUTES.map((route) => ({ slug: slugForRoute(route), path: route, group: 'console' })),
  ...components.map((name) => ({
    slug: slugForRoute(`/design-system/components/${name}`),
    path: `/design-system/components/${name}`,
    group: 'component-detail',
  })),
]
