/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A ceiling for each LAZY chunk of the client runtime, read by Performance Budget Drift through
 * `readClientFeatures` (`./client-feature-ceilings.ts`).
 *
 * WHY. Weighed only inside the chunk corpus, a lazy client chunk could grow by a third and move no
 * gate. The navigation engine loads on the first announced write of any app page, so it is not
 * paid only by a reader who follows a link. A lazy ISLAND has a row of its own for the same
 * reason: a total calibrated on megabytes cannot see a 20 KB chunk double.
 *
 * WHAT IS WEIGHED: the chunk's own bytes on disk, never its closure. Some of the client
 * runtime's lazy chunks are shared helpers; a closure would charge those once per chunk that
 * imports them, which is the inflation `island-mount-ceilings.ts` describes. A shared helper
 * has its own row here instead.
 *
 * WHAT IS NOT: a feature ENTRY chunk (`CLIENT_FEATURE_CEILINGS`, the click interceptor). Its
 * feature row already weighs it, closure included, and one chunk under two numbers is a row nobody
 * reads.
 *
 * THE KEY is the emitted name with its content hash stripped, as for the islands, and for the
 * same reason the value is a sorted list: Bun names a split chunk after its source module, so two
 * shared helpers both come out as `client-<hash>.js`. A group is compared elementwise, sorted.
 *
 * THREE WAYS TO FAIL, all findings: a chunk over its ceiling; a lazy chunk with no row (a new
 * chunk is budgeted before it ships, or a group gained a member); a row no chunk answers to (it
 * would silently cover the next chunk to take the name). There is no `--update` flag.
 *
 * CHANGING A ROW. Ceiling = measured + the larger of 10% and 256 B, rounded up to 10 B. Lower it
 * to that formula when the chunk shrinks. A raise is to measured + max(previous headroom, 256 B),
 * rounded up to 10 B (never "by the measured delta", which keeps single-digit headroom and stops
 * the next legitimate change; the rule and its reason are in the header of
 * `island-mount-ceilings.ts`), in a `chore(drift):` commit of the toolchain owner beside the
 * growth it absorbs, with the measurement, the per-chunk evidence and the reason in its message.
 * Read the live figures off the check's scope line.
 */

import { raiseAllowance } from './island-mount-ceilings'
import type { RuntimeModule } from './js-chunks'

type ChunkCeilings = Readonly<Record<string, readonly number[]>>

/** One row per lazy chunk of the client runtime; live figures are on the check's scope line. */
export const LAZY_CLIENT_CHUNK_CEILINGS: ChunkCeilings = {
  // The dialog that holds an account back while it is the only owner of an organisation,
  // loaded once a deletion was refused for that.
  'account-hold-dialog': [2250],
  // The press that makes the reader's feed address (the `calendarFeed` button action) and hands
  // it to the clipboard write the core asked for during the press.
  'calendar-feed-runtime': [800],
  // A section that arrived loading refills alone as a region: a refused refill waits its
  // `Retry-After` and tries again, after the last try it shows its failure state with Retry, and
  // the timer is cleared on `pagehide`. A list paged in the page address starts again from its
  // first window when its channel's filter changes, and a page holding a paged list loads its
  // window controls' chunk (`list-window-navigation`) by `import()`. `askRegions` repeats ~250 B
  // of `fetchRenderedPage`: folding them would change the eager core module.
  'channel-region-refresh': [3150],
  client: [1360, 2530], // the two helpers the filter-channel and select chunks share
  'edit-select-menu': [4790],
  'native-select-address': [4600],
  // A paged list's window controls (Load more, previous, next) followed in place, the list's
  // region redrawn from the server's answer and the focus kept; loaded by
  // `channel-region-refresh` only on a page that holds a paged list, and each control stays the
  // link the server drew until it loads.
  'list-window-navigation': [3570],
  // Sends an act that may ask an administrator for their passkey again and draws the dialog that
  // asks, with the passkey ceremony; loaded by the press of a console button marked for it.
  'passkey-confirm-dialog': [1980],
  // What a press does besides its request where the buttons are answers to one question: the
  // others held while it is open, and the words for a 404. Fetched on the first press of such a
  // button, which only the pages the engine draws have.
  'press-group': [750],
  'print-runtime': [1240],
  // A repeated sheet item fills a button's action through the navigation rule, reusing the shared
  // action-address walker.
  'request-address-fill': [4720],
  'shared-filter-channel': [350],
  // The navigation engine and the parts a write refreshes (`spa-nav-regions.ts`,
  // `spa-nav-parts.ts` and `spa-nav-shells.ts`), all behind the interceptor's `import()`.
  'spa-nav-engine': [30_670],
}

/** The stable identity of an emitted chunk: its name without the content hash. */
export const lazyChunkKey = (chunkName: string): string =>
  chunkName.replace(/-[a-z0-9]{8}\.js$/, '').replace(/\.js$/, '')

export interface LazyChunkMeasure {
  readonly key: string
  /** Own bytes of each chunk of the group, ascending. */
  readonly bytes: readonly number[]
  /** The committed ceilings of the group, ascending; `undefined` when the group has no row. */
  readonly ceilings: readonly number[] | undefined
}

/** Group the lazy chunks by key, leaving out the feature entries their own rows weigh. */
export const measureLazyClientChunks = (
  lazy: readonly RuntimeModule[],
  featureEntryPrefixes: readonly string[],
  ceilings: ChunkCeilings = LAZY_CLIENT_CHUNK_CEILINGS
): readonly LazyChunkMeasure[] => {
  const groups = new Map<string, number[]>()
  for (const chunk of lazy) {
    if (featureEntryPrefixes.some((prefix) => chunk.name.startsWith(prefix))) continue
    const key = lazyChunkKey(chunk.name)
    groups.set(key, [...(groups.get(key) ?? []), chunk.size])
  }
  return [...groups.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([key, bytes]) => ({
      key,
      bytes: bytes.toSorted((a, b) => a - b),
      ceilings: ceilings[key]?.toSorted((a, b) => a - b),
    }))
}

const FIX = 'scripts/lib/drift/lazy-client-chunk-ceilings.ts'

/** The findings for a set of measures; empty when every lazy chunk has a row and fits it. */
export const lazyClientChunkFindings = (
  measures: readonly LazyChunkMeasure[],
  ceilings: ChunkCeilings = LAZY_CLIENT_CHUNK_CEILINGS
): readonly string[] => {
  const measured = new Set(measures.map((m) => m.key))
  return [
    ...measures.flatMap(({ key, bytes, ceilings: row }) => {
      if (row === undefined) {
        return [
          `LAZY CLIENT CHUNK "${key}" HAS NO CEILING — ${bytes.join(' B, ')} B. A new lazy chunk of ` +
            `the client runtime gets a row in ${FIX} before it ships.`,
        ]
      }
      if (row.length !== bytes.length) {
        return [
          `LAZY CLIENT CHUNK "${key}" — ${bytes.length} chunk(s) built (${bytes.join(' B, ')} B) ` +
            `against ${row.length} ceiling(s). Give each chunk of the group its own number in ${FIX}.`,
        ]
      }
      return bytes.flatMap((size, index) => {
        const ceiling = row[index] ?? 0
        return size > ceiling
          ? [
              `LAZY CLIENT CHUNK "${key}" OVER ITS CEILING by ${size - ceiling} B — ${size} B, ` +
                `ceiling ${ceiling} B. It loads on first use, on top of the page's own scripts. ` +
                `Trim it or split what a first use does not need behind a further import(); a ` +
                `raise is an edit of ${FIX} with its reason. ${raiseAllowance(size, ceiling, 10)}`,
            ]
          : []
      })
    }),
    ...Object.keys(ceilings)
      .filter((key) => !measured.has(key))
      .map(
        (key) =>
          `LAZY CLIENT CHUNK "${key}" HAS A CEILING AND NO CHUNK — the build emits no lazy client ` +
          `chunk of that name. Delete the row in ${FIX}, or find where the chunk went.`
      ),
  ]
}

/** The scope-line fragment: every lazy chunk's reading against its ceiling. */
export const lazyClientChunkScope = (measures: readonly LazyChunkMeasure[]): string =>
  `lazy client chunks ${measures
    .map(
      ({ key, bytes, ceilings }) => `${key} ${bytes.join('+')} / ${ceilings?.join('+') ?? 'none'} B`
    )
    .join(', ')}`
