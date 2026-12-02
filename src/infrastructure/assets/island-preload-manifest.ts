/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `<link rel="modulepreload">` set of a page: the island entry's static
 * closure, and the chunk of each island type the page renders (with its whole
 * sub-graph for the two form islands).
 *
 * WHY THIS EXISTS — THE WATERFALL AND THE RACE
 * -------------------------------------------
 * `src/presentation/islands/island-registry.ts` owns the general story: there is
 * exactly ONE island entry module, and a browser fetches an ES module's entire
 * static import closure before evaluating a line of it, so a static `import`
 * there is eager for EVERY island-bearing page. So most islands load behind
 * `import()` and buy their timing guarantee back with a runtime pass
 * (`preloadIslandsWithin`).
 *
 * Without a link, the entry's own imports are found only once the entry has
 * arrived, and an island's chunk only once the entry has run and called its
 * loader: two levels of an import waterfall before the island's own graph even
 * starts. A link in `<head>` starts those fetches at HTML-PARSE time instead
 * ([internal ref] D1). It does not reduce the number of files, and it deliberately
 * stops at each island's own chunk: see {@link islandPreloadResolver} for the
 * measurement that ruled out declaring every module.
 *
 * For two islands it is also a correctness fix. A runtime preload buys
 * *"resolved before the mount pass"*, never *"resolved before `load`"*: the
 * entry is a deferred module script, its top-level `await` does not hold back
 * the load event, and `page.goto()` returns on `load`. The `crud-form` chunk
 * pulls a sub-graph (react-hook-form, the field renderers), so without the links
 * it loses that race RELIABLY rather than occasionally: measured over four runs
 * with the links suppressed, 8, 9, 9 and 10 of the seventeen specs in
 * `[internal ref]` failed —
 * against 17/17 passing on two runs with the links emitted. Quote the RANGE,
 * never one of those numbers: each run is a draw from a race. The failure is
 * `setInputFiles` landing on the SSR `<input type="file">`, whose value React
 * discards on its first render.
 *
 * HOW A TYPE IS TRACED TO ITS CHUNK
 * --------------------------------
 * Never by chunk name: a module resolved through a directory index emits
 * `index-<hash>.js` (`ai-chat-island` does), indistinguishable from the other
 * directory-index chunks. A type is traced where the browser finds it — the
 * island registry, a module of the entry's static closure, maps each type to a
 * loader whose body is an `import("./…")` — by the registry scan in
 * `island-reach.ts`, the one a static build uses to decide which files to write.
 * That scan is injected here as an {@link IslandChunkLookup}, so the two can
 * never disagree about which chunk an island is.
 *
 * WHY IT COVERS EVERY ISLAND TYPE, AND STAYS SCOPED PER PAGE
 * ---------------------------------------------------------
 * Every island type resolves, so every island a page renders gets its chunk
 * declared. The links are still scoped to the types the page renders: a page
 * with no island emits none, and a page mounting a menu does not declare the
 * data table's chunk. The hrefs come from the emitted bundle only, never from
 * config or request data.
 *
 * WHEN IT FAILS, IT FAILS OPEN
 * ---------------------------
 * A trace or a read that fails contributes no link and logs its cause. The page
 * then declares fewer preloads (or none), the waterfall returns, and every
 * island still mounts through its own `import` ([internal ref] D6). Never a broken
 * head, never an unmounted island.
 */

import { logError } from '@/infrastructure/logging/logger'

/** A manifest entry: island type -> the chunk paths its mount needs up front. */
export type IslandPreloadManifest = Readonly<Record<string, readonly string[]>>

/**
 * The `.js` files one build emitted, as paths relative to its output root.
 *
 * WHY A BUILD'S OWN OUTPUT LIST AND NOT A DIRECTORY LISTING
 * --------------------------------------------------------
 * The dev/watch path builds into `<tmpdir>/sovrium-islands-<pid>` — one
 * directory per PROCESS, not per build — and `Bun.build` does not clean its
 * `outdir` (measured: building twice into one directory leaves both
 * builds' content-hashed chunks side by side). Every rebuild therefore ADDS a
 * `crud-form-island-<hash>.js` rather than replacing one, and a rebuild happens
 * on every request while `isDevCacheDisabled()` holds.
 *
 * Reading the directory back then answers a different question from the one
 * {@link resolveChunk} is asking. It wants "which chunk did THIS build emit for
 * this island"; a listing answers "which chunks has this process ever emitted",
 * and after the second build that is two — so the island resolves to nothing and
 * its preload link silently disappears. The same shared directory produces the
 * zero case from the other side: two boots racing in one process can have one
 * reading the directory while the other is still writing into it.
 *
 * Scoping the listing to the build's own outputs removes both, because the
 * ambiguity was never in the resolver — it was in the question. `resolveChunk`
 * keeps logging zero and two as errors, and after this they mean what they say:
 * a build that really did emit the wrong number of chunks for an island.
 *
 * The two SHIPPING modes never had the problem and are unchanged: the compiled
 * binary resolves against its embedded asset map, and `dist/island-chunks` is
 * written once by the build script and never at runtime.
 */
export function toEmittedChunkPaths(
  outputPaths: readonly string[],
  root: string
): readonly string[] {
  const prefix = root.endsWith('/') ? root : `${root}/`
  return outputPaths
    .map((path) => path.split('\\').join('/'))
    .map((path) => (path.startsWith(prefix) ? path.slice(prefix.length) : path))
    .filter((path) => path.endsWith('.js'))
}

/**
 * Reads the emitted island bundle. Injected rather than imported so the three
 * shipping modes (dev tmpdir build, `dist/`, embedded-in-binary) share ONE
 * closure walk instead of each growing a private copy of it.
 */
export interface IslandChunkReader {
  /** Every emitted file, as a path RELATIVE to the `/assets/islands/` root. */
  readonly list: () => Promise<readonly string[]>
  /** Source text of one such path. Rejects if it does not exist. */
  readonly read: (relativePath: string) => Promise<string>
}

/**
 * Static (eager) module specifiers: `import … from 'x'`, bare `import 'x'`, and
 * `export … from 'x'`. Deliberately does NOT match `import('x')` — a dynamic
 * call is a split point, and preloading past it would drag the whole lazy graph
 * into the document. Mirrors `[internal ref]`, which
 * walks the same emitted output for the adjacent question.
 */
const STATIC_IMPORT_RE =
  /(?:^|[;}\s])(?:import|export)\s*(?:[\w*{}\s,$]*?\s*from\s*)?["']([^"']+)["']/g

/** Resolve `./sibling.js` against the directory of `fromPath`, both relative. */
export function resolveSibling(fromPath: string, specifier: string): string {
  const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : ''
  const segments = [...dir.split('/').filter(Boolean), ...specifier.split('/')]
  const stack = segments.reduce<readonly string[]>((acc, segment) => {
    if (segment === '.' || segment === '') return acc
    if (segment === '..') return acc.slice(0, -1)
    return [...acc, segment]
  }, [])
  return stack.join('/')
}

/**
 * Every chunk reachable from `start` through STATIC imports, `start` included.
 *
 * This is the set a browser must have before the module can evaluate, which is
 * precisely the set worth declaring in `<head>`: preloading only the island's
 * own chunk would still leave its sub-graph as a second round trip, and the
 * sub-graph is the whole reason `crud-form` lost the race.
 *
 * A chunk that cannot be read contributes nothing rather than aborting the walk
 * — a missing preload link degrades to today's behaviour, while a throw here
 * would take a page render with it.
 */
export function collectStaticClosure(
  reader: IslandChunkReader,
  start: string
): Promise<ReadonlySet<string>> {
  const seen = new Set<string>()

  const visit = async (path: string): Promise<void> => {
    if (seen.has(path)) return
    seen.add(path)

    const source = await reader.read(path).catch(() => undefined)
    if (source === undefined) return

    const specifiers = [...source.matchAll(STATIC_IMPORT_RE)]
      .map((match) => match[1])
      .filter((specifier): specifier is string => specifier !== undefined)
      // Only relative specifiers name an emitted chunk; a bare specifier in a
      // browser bundle is an unbundled external with no file to preload.
      .filter((specifier) => specifier.startsWith('.'))

    return Promise.all(specifiers.map((specifier) => visit(resolveSibling(path, specifier)))).then(
      () => undefined
    )
  }

  return visit(start).then(() => seen)
}

/**
 * The one emitted chunk for `chunkName`, or `undefined` with a logged error.
 *
 * Zero matches and two matches are BOTH failures, and both are logged rather
 * than thrown. The consequence of returning `undefined` is a missing preload
 * link, i.e. exactly the behaviour that shipped before this module existed —
 * degraded, not broken. Throwing would instead surface as a page that renders
 * no island runtime at all, which is worse than the problem.
 *
 * Used by the client runtime's named feature chunks
 * ({@link computeChunkPreloadManifest}); island types are traced through the
 * registry instead (see the header).
 */
function resolveChunk(
  files: readonly string[],
  islandType: string,
  chunkName: string,
  bundle: string
): string | undefined {
  const escaped = chunkName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp(`(?:^|/)${escaped}-[a-z0-9]+\\.js$`)
  const matches = files.filter((file) => pattern.test(file))

  if (matches.length === 1) return matches[0]

  logError(
    `[${bundle}] preload manifest: expected exactly one chunk named "${chunkName}-<hash>.js" for ` +
      `"${islandType}", found ${matches.length}${matches.length > 0 ? ` (${matches.join(', ')})` : ''}. ` +
      `No modulepreload will be emitted for it, so its mount races the load event again — see ` +
      `src/infrastructure/assets/island-preload-manifest.ts. Most likely the module was ` +
      `renamed or resolved to a directory index (give the file a unique basename).`
  )
  return undefined
}

/** The chunks the registry loads for an island type; `undefined` for a type it does not name. */
export type IslandChunkLookup = (islandType: string) => Promise<readonly string[] | undefined>

/**
 * The chunk paths a page rendering `islandTypes` declares as `modulepreload`,
 * relative to the island asset root: the entry's static closure (the entry
 * itself excluded — the page loads it by its own `<script>`, and under a name
 * that is not its file name in a prebuilt bundle), then each type's own chunk —
 * with its whole static closure for a {@link SUB_GRAPH_PRELOADED_ISLANDS} type.
 * Never rejects: a failure logs its cause and answers no links ([internal ref] D6).
 */
export type IslandPreloadResolver = (islandTypes: readonly string[]) => Promise<readonly string[]>

/**
 * The island types whose chunk is declared with its whole static sub-graph, the
 * two whose mount must win the race against `load` (see the header): without
 * the sub-graph, react-hook-form and the field renderers stay a second round
 * trip, which is what made `crud-form` lose the race. Every other island
 * declares its own chunk only.
 */
export const SUB_GRAPH_PRELOADED_ISLANDS: ReadonlySet<string> = new Set(['auth-form', 'crud-form'])

/**
 * The {@link IslandPreloadResolver} of one emitted bundle. Each closure is
 * walked once and remembered for the life of the bundle.
 *
 * WHY THE SET IS NARROW. Declaring every module of every rendered island's
 * closure (about 85 links on a page with a menu and a navigation menu) was
 * measured: over HTTP/1.1, the protocol `Bun.serve` speaks and the one a
 * TLS-terminating proxy speaks to it, the browser's six connections took those
 * links ahead of everything the body names later, and `DOMContentLoaded` and
 * the first island mount came about three times later. So a page declares what
 * the runtime needs to start (the entry's closure, FIRST, in document order)
 * and each island's own chunk, and its sub-graph keeps arriving through the
 * chunk's own imports.
 *
 * A type the registry does not name contributes nothing: its island cannot
 * mount, so there is nothing of it to preload. Nothing past an `import()` is
 * declared: that is a lazy graph the island may never open.
 *
 * @param reader - access to the emitted bundle
 * @param entryFile - the entry's path relative to the island asset root
 * @param chunksOf - the registry scan that traces a type to its chunk
 */
export function islandPreloadResolver(
  reader: IslandChunkReader,
  entryFile: string,
  chunksOf: IslandChunkLookup
): IslandPreloadResolver {
  const closures = new Map<string, Promise<ReadonlySet<string>>>()
  const closureOf = (path: string): Promise<ReadonlySet<string>> => {
    const known = closures.get(path)
    if (known !== undefined) return known
    const walked = collectStaticClosure(reader, path)
    closures.set(path, walked)
    return walked
  }
  const declaredFor = async (islandType: string): Promise<readonly string[]> => {
    const chunks = (await chunksOf(islandType)) ?? []
    if (!SUB_GRAPH_PRELOADED_ISLANDS.has(islandType)) return chunks
    const reached = await Promise.all(chunks.map(closureOf))
    return reached.flatMap((closure) => [...closure])
  }

  return async (islandTypes) => {
    try {
      const [entryClosure, declared] = await Promise.all([
        closureOf(entryFile),
        Promise.all([...new Set(islandTypes)].map(declaredFor)),
      ])
      const first = [...entryClosure].filter((path) => path !== entryFile).toSorted()
      const rest = new Set(declared.flat())
      return [
        ...first,
        ...[...rest].filter((path) => path !== entryFile && !first.includes(path)).toSorted(),
      ]
    } catch (error) {
      logError(
        '[ISLANDS] preload manifest: could not trace the islands of this page; it declares no ' +
          'modulepreload and its islands load through their own import() instead',
        error
      )
      return []
    }
  }
}

/**
 * The same walk over any split bundle: each key of `chunkNames` → the chunks
 * its `[name]` chunk needs before it can evaluate, minus the entry's own static
 * closure. The client runtime resolves its features with it (`client-entries.ts`).
 *
 * @param chunkNames - key → the `[name]` Bun gave that key's chunk
 * @param bundle - the label a resolution failure is logged under
 */
export async function computeChunkPreloadManifest(
  reader: IslandChunkReader,
  entryFile: string,
  chunkNames: Readonly<Record<string, string>>,
  bundle: string
): Promise<IslandPreloadManifest> {
  const files = await reader.list()
  const entryClosure = await collectStaticClosure(reader, entryFile)

  const entries = await Promise.all(
    Object.entries(chunkNames).map(async ([islandType, chunkName]) => {
      const chunk = resolveChunk(files, islandType, chunkName, bundle)
      if (chunk === undefined) return undefined
      const closure = await collectStaticClosure(reader, chunk)
      const needed = [...closure].filter((path) => !entryClosure.has(path)).toSorted()
      return needed.length > 0 ? ([islandType, needed] as const) : undefined
    })
  )

  return Object.fromEntries(entries.filter((entry) => entry !== undefined))
}
