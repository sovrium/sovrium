/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The sidebar islands mount without TanStack's query observer: part of
 * `Island Payload Budget`'s fifth assertion (LAZY RUNTIME).
 *
 * A sidebar is on nearly every page, so whatever its islands load at mount,
 * every page pays. A badge read through a TanStack query would bring the
 * observer (about 8 KB, plus four more files) into `sidebar-badge-island` and
 * `sidebar-disclosure-island`: about 10 KB on every page for one number. The
 * badge reads with a plain request and registers its read with the write
 * runtime (`runtime/page-write-state.ts`).
 *
 * Nothing else would catch that import: the per-island byte ceilings absorb
 * part of it in headroom, and the chunk-count ratchet names a count, not a
 * cause. So this names the cause: no island listed in
 * {@link QUERY_FREE_ISLANDS} has the observer in its static mount closure.
 *
 * The observer is found by {@link QUERY_OBSERVER_MARKER}, a result property
 * only `QueryObserver#createResult` writes, which survives minification. Two
 * floors keep the assertion from passing vacuously: the marker must match
 * some built chunk (else Bun or query-core changed shape and the marker is
 * dead), and every listed island must be built as an `import()` root (else it
 * was renamed or removed and its row guards nothing).
 *
 * Not covered: the observer reached through an `import()` inside a sidebar
 * island (that is lazy, and allowed), and any island not listed.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { basename, join } from 'node:path'

/**
 * The islands on nearly every page, keyed as Island Payload Budget keys a
 * chunk. A new sidebar island joins here in the commit that adds it.
 */
export const QUERY_FREE_ISLANDS: readonly string[] = [
  'sidebar-badge-island',
  'sidebar-disclosure-island',
  'sidebar-drawer-island',
  'sidebar-fetched-children',
  'sidebar-fetched-lucide-icon',
  'sidebar-groups-island',
]

/** A result property only the query observer writes; survives minification. */
export const QUERY_OBSERVER_MARKER = 'isFetchedAfterMount'

const keyOf = (chunkName: string): string => chunkName.replace(/-[a-z0-9]{8}\.js$/, '')

const holds = (file: string): boolean => readFileSync(file, 'utf-8').includes(QUERY_OBSERVER_MARKER)

/**
 * Findings for the query-free islands, empty when they hold. `lazyRoots` and
 * `closureOf` are Island Payload Budget's walk over the build in `chunkDir`.
 */
export const checkQueryFreeIslands = (
  chunkDir: string,
  lazyRoots: ReadonlySet<string>,
  closureOf: (root: string) => ReadonlySet<string>
): readonly string[] => {
  const chunks = readdirSync(chunkDir)
    .filter((name) => name.endsWith('.js'))
    .map((name) => join(chunkDir, name))
  if (!chunks.some(holds)) {
    return [
      `QUERY OBSERVER MARKER \`${QUERY_OBSERVER_MARKER}\` MATCHES NO BUILT CHUNK: the query-free ` +
        `islands assertion cannot fire. Replace QUERY_OBSERVER_MARKER in ` +
        `scripts/lib/drift/query-free-islands.ts with a string QueryObserver still emits.`,
    ]
  }
  const roots = [...lazyRoots].filter((root) => QUERY_FREE_ISLANDS.includes(keyOf(basename(root))))
  const found = new Set(roots.map((root) => keyOf(basename(root))))
  const stale = QUERY_FREE_ISLANDS.filter((key) => !found.has(key)).map(
    (key) =>
      `QUERY-FREE ISLAND \`${key}\` IS NOT BUILT AS AN import() ROOT: renamed or removed? ` +
      `Update QUERY_FREE_ISLANDS in scripts/lib/drift/query-free-islands.ts.`
  )
  const loaded = roots.flatMap((root) => {
    const carriers = [...closureOf(root)].filter(holds).map((file) => basename(file))
    return carriers.length === 0
      ? []
      : [
          `QUERY OBSERVER IN THE MOUNT CLOSURE of \`${basename(root)}\` (${carriers.join(', ')}): ` +
            `a sidebar island is on nearly every page, so every page now downloads the observer ` +
            `(about 10 KB with its chunks). Read with a plain request and register the read with ` +
            `the write runtime (islands/runtime/page-write-state.ts), as the sidebar badge does.`,
        ]
  })
  return [...stale, ...loaded]
}
