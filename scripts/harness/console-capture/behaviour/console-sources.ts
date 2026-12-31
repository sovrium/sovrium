/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which console page reads which source: the (page, endpoint) pairs a
 * `forEach: consoleSources` scenario breaks, one fault at a time.
 *
 * Each page's sidecar holds its endpoints as literal strings, and the shell's
 * live in the `console-shell` template the pages place by reference, so this IMPORTS the console app (the `check-kit-stamp-drift.ts`
 * precedent — import the config tree, never parse its files) and walks every
 * page for an `endpoint:` that is a path string (reads; an action's endpoint is
 * an object with a URL and is never a read) and for `dataSource.system` with
 * its `rowsKey` (what an empty answer must hold).
 *
 * Endpoints present on nearly every page are CHROME (the palette's search, the
 * sidebar's counts): they are kept once, on `/`, rather than broken forty
 * times. Parameterised pages (`/tables/:table`) have no address to open, so
 * they are counted and named, not walked. The census says all of it.
 *
 * Pure over the tree it is handed; {@link readConsoleSources} hands it the real one.
 */

import { kebabSegment } from '../capture-file-names'
import type { ForEachItem } from './matrix'
import type { expandMatchedPageReferences as Expand } from '@/presentation/render/resolve/component-reference-expansion'

type Page = NonNullable<Parameters<typeof Expand>[0]>['page']
type Templates = Parameters<typeof Expand>[1]

export interface SourcePair {
  readonly page: string
  readonly endpoint: string
  readonly rowsKey?: string
  /** The component types the endpoint sits under, outermost first, deduplicated. */
  readonly components: readonly string[]
}

export interface SourceCensus {
  readonly pages: number
  readonly endpoints: number
  readonly pairs: readonly SourcePair[]
  readonly chrome: readonly string[]
  readonly dynamicPages: readonly string[]
}

/** An endpoint on at least this share of the pages is chrome. */
const CHROME_SHARE = 0.8

interface Found {
  readonly endpoint: string
  readonly rowsKey?: string
  readonly types: readonly string[]
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const collect = (node: unknown, types: readonly string[], out: Found[]): void => {
  if (Array.isArray(node)) {
    for (const child of node) collect(child, types, out)
    return
  }
  if (!isRecord(node)) return
  const here = typeof node.type === 'string' ? [...types, node.type] : types
  const system =
    isRecord(node.dataSource) && isRecord(node.dataSource.system)
      ? node.dataSource.system
      : undefined
  if (system !== undefined && typeof system.endpoint === 'string')
    out.push({
      endpoint: system.endpoint,
      ...(typeof system.rowsKey === 'string' ? { rowsKey: system.rowsKey } : {}),
      types: here,
    })
  else if (typeof node.endpoint === 'string' && node.endpoint.startsWith('/api/'))
    out.push({ endpoint: node.endpoint, types: here })
  for (const [key, value] of Object.entries(node))
    if (key !== 'dataSource') collect(value, here, out)
}

/** The (page, endpoint) census of a console page tree. Pure. */
export const censusOf = (pages: readonly { readonly path?: unknown }[]): SourceCensus => {
  const perPage = pages.flatMap((page) => {
    if (typeof page.path !== 'string') return []
    const found: Found[] = []
    collect(page, [], found)
    return [{ path: page.path, found }]
  })
  const counts = new Map<string, number>()
  const onStatic = new Map<string, number>()
  for (const { path, found } of perPage)
    for (const endpoint of new Set(found.map((f) => f.endpoint))) {
      counts.set(endpoint, (counts.get(endpoint) ?? 0) + 1)
      if (!path.includes(':')) onStatic.set(endpoint, (onStatic.get(endpoint) ?? 0) + 1)
    }
  const staticPages = perPage.filter((p) => !p.path.includes(':')).length
  const chrome = [...onStatic]
    .filter(([, n]) => staticPages > 1 && n >= Math.ceil(staticPages * CHROME_SHARE))
    .map(([endpoint]) => endpoint)
    .toSorted()
  const dynamicPages = perPage.map((p) => p.path).filter((path) => path.includes(':'))
  const pairs: SourcePair[] = []
  for (const { path, found } of perPage) {
    if (path.includes(':')) continue
    const byEndpoint = new Map<string, SourcePair>()
    for (const f of found) {
      if (chrome.includes(f.endpoint) && path !== '/') continue
      const prior = byEndpoint.get(f.endpoint)
      byEndpoint.set(f.endpoint, {
        page: path,
        endpoint: f.endpoint,
        ...(f.rowsKey === undefined
          ? prior?.rowsKey === undefined
            ? {}
            : { rowsKey: prior.rowsKey }
          : { rowsKey: f.rowsKey }),
        components: [...new Set([...(prior?.components ?? []), ...f.types])],
      })
    }
    pairs.push(...byEndpoint.values())
  }
  return { pages: perPage.length, endpoints: counts.size, pairs, chrome, dynamicPages }
}

/** `/api/admin/forms/$param.form/submissions?x=1` → a glob any concrete URL of it matches. */
export const endpointGlob = (endpoint: string): string =>
  `**${endpoint
    .split('?')[0]
    ?.replace(/\$param\.[A-Za-z0-9_]+/g, '*')
    .replace(/:[A-Za-z0-9_]+\*?/g, '*')}*`

/** The census as `forEach: consoleSources` items: one per pair, slug `<page>--<endpoint>`. */
export const sourceItems = (census: SourceCensus): readonly ForEachItem[] =>
  census.pairs.map((pair) => ({
    slug: `${kebabSegment(pair.page) || 'home'}--${kebabSegment(pair.endpoint.replace(/^\/api\//, ''))}`,
    path: pair.page,
    source: {
      endpoint: pair.endpoint,
      glob: endpointGlob(pair.endpoint),
      components: pair.components,
      ...(pair.rowsKey === undefined ? {} : { rowsKey: pair.rowsKey }),
    },
  }))

/**
 * The console's own not-found page: drawn at `/404` whatever address was asked
 * for, and answering 404 by design (`src/admin/config/pages/not-found.ts`) —
 * so its walk item expects 404, never 200.
 */
export const NOT_FOUND_PAGE = '/404'

/** `forEach: consoleRoutes`: every static console page, in declaration order. Pure. */
export const consoleRouteItems = (
  pages: readonly { readonly path?: unknown }[]
): readonly ForEachItem[] =>
  pages.flatMap((page) =>
    typeof page.path === 'string' && !page.path.includes(':')
      ? [
          {
            slug: kebabSegment(page.path) || 'home',
            path: page.path,
            ...(page.path === NOT_FOUND_PAGE ? { expectStatus: 404 } : {}),
          },
        ]
      : []
  )

/**
 * `forEach: consoleRoutes` over the LIVE corpus: every static console page, then
 * one page per component the HOST declares — the set `--routes all` captures
 * (`capture-routes.ts` `buildAllRoutes`). Item slugs are the path's kebab form.
 * Pure; the catalogue is read off the running server by `readLiveCatalogue`.
 */
export const consoleRouteItemsWith = (
  pages: readonly { readonly path?: unknown }[],
  catalogue: { readonly components: readonly string[] }
): readonly ForEachItem[] => {
  const items: readonly ForEachItem[] = [
    ...consoleRouteItems(pages),
    ...catalogue.components.map((name) => ({
      slug: kebabSegment(`/design-system/components/${name}`),
      path: `/design-system/components/${name}`,
      routeKind: 'components' as const,
    })),
  ]
  const seen = new Set<string>()
  return items.filter((item) => !seen.has(item.path) && seen.add(item.path))
}

/**
 * The console pages a host cannot serve: each page whose `requires` names a
 * capability the host does not have (`/api-keys` without `auth.apiKeys`). The
 * engine DROPS such a page at boot, so it 404s by design — a shot of it is not
 * applicable, not invalid. `isMet` is the engine's own predicate; a capability
 * it does not know is treated as met (never hide a page on a guess). Pure.
 */
export const unmetPageRequirements = (
  pages: readonly { readonly path?: unknown; readonly requires?: unknown }[],
  isMet: (capability: string) => boolean
): ReadonlyMap<string, string> =>
  new Map(
    pages.flatMap((page) => {
      if (typeof page.path !== 'string' || !Array.isArray(page.requires)) return []
      const missing = page.requires.filter(
        (capability): capability is string => typeof capability === 'string' && !isMet(capability)
      )
      return missing.length === 0 ? [] : [[page.path, `requires ${missing.join(', ')}`] as const]
    })
  )

/** One console redirect: a retired address and where it lives now (`src/admin/config/redirects.ts`). */
export interface ConsoleRedirect {
  readonly from: string
  readonly to: string
}

/** The params of `path` against `pattern` (`/files/:bucket`), or `undefined` when it does not match. */
const matchPath = (pattern: string, path: string): Readonly<Record<string, string>> | undefined => {
  const want = pattern.split('/')
  const got = path.split('/')
  if (want.length !== got.length) return undefined
  const params: Record<string, string> = {}
  for (const [i, segment] of want.entries()) {
    const actual = got[i] ?? ''
    if (segment.startsWith(':')) {
      if (actual === '') return undefined
      params[segment.slice(1)] = actual
    } else if (segment !== actual) return undefined
  }
  return params
}

/**
 * Where a console address is SERVED: its redirect target when a rule moves it
 * (literal rules before parametrised ones, as the mount resolves them), else
 * itself; the query and fragment dropped. Pure.
 */
export const servedPathOf = (route: string, redirects: readonly ConsoleRedirect[]): string => {
  const path = route.split(/[?#]/)[0] ?? route
  const ordered = [
    ...redirects.filter((r) => !r.from.includes(':')),
    ...redirects.filter((r) => r.from.includes(':')),
  ]
  for (const rule of ordered) {
    const params = matchPath(rule.from, path)
    if (params === undefined) continue
    const target = rule.to.replace(
      /:([A-Za-z0-9_]+)/g,
      (whole, name: string) => params[name] ?? whole
    )
    return target.split(/[?#]/)[0] ?? target
  }
  return path
}

/**
 * Why a console ROUTE is not served on this host, or `undefined`: the address
 * is followed through the console's redirects, then matched against the
 * unserved pages, literal paths first, then parametrised ones (`/files/:bucket`
 * answers for `/files/system` when no literal page claims it). A shot of
 * `/buckets/system` on a host with no buckets is a correct 404. Pure.
 */
export const unservedReasonOf = (
  route: string,
  unserved: ReadonlyMap<string, string>,
  redirects: readonly ConsoleRedirect[],
  /** Every literal console page path: a literal page's verdict beats a parametrised one. */
  literalPages: ReadonlySet<string>
): string | undefined => {
  const served = servedPathOf(route, redirects)
  const literal = unserved.get(served)
  if (literal !== undefined) return literal
  if (literalPages.has(served)) return undefined
  for (const [page, reason] of unserved)
    if (page.includes(':') && matchPath(page, served) !== undefined) return reason
  return undefined
}

/** One census line, for the run's journal. */
export const censusLine = (census: SourceCensus): string =>
  `${String(census.pages)} console page(s), ${String(census.endpoints)} endpoint(s), ${String(census.pairs.length)} (page, source) pair(s); ` +
  `${String(census.chrome.length)} chrome endpoint(s) kept on / only; ${String(census.dynamicPages.length)} parameterised page(s) not walked`

/** The console's English string table, for resolving `$t:` labels. */
export const readConsoleStrings = async (): Promise<Readonly<Record<string, string>>> => {
  const { default: app } = (await import('@/admin/app')) as {
    readonly default: {
      readonly languages?: { readonly translations?: { readonly en?: Record<string, string> } }
    }
  }
  return app.languages?.translations?.en ?? {}
}

/**
 * The real console page tree, imported, with every template reference
 * expanded by the engine's own pass. The shell (sidebar counts, the palette's
 * search) and the shared blocks are `console-*` templates each page places by
 * reference, so the raw `pages` hold `{ component: 'console-shell' }` where
 * the chrome's endpoints sit: read raw, the census found no chrome at all.
 */
export const readConsolePages = async (): Promise<readonly { readonly path?: unknown }[]> => {
  const [{ default: app }, { expandMatchedPageReferences }] = await Promise.all([
    import('@/admin/app') as Promise<{
      readonly default: { readonly pages: readonly Page[]; readonly components?: Templates }
    }>,
    import('@/presentation/render/resolve/component-reference-expansion'),
  ])
  return app.pages.map(
    (page) => expandMatchedPageReferences({ page }, app.components)?.page ?? page
  )
}
