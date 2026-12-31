/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What every configuration the app was started with says of its automations,
 * read from the ledger of its starts. Read once per server
 * (`run-history-judge-live.ts`), one page of configurations at a time, and kept
 * as what they say, never as the configurations themselves.
 */

import { Data, Effect } from 'effect'
import { BootLedgerRepository } from '@/application/ports/repositories/admin/boot-ledger-repository'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { logError } from '@/infrastructure/logging/logger'
import { mergedReadings, readingsOf, type KeptReadings, type Readings } from './run/run-judge'
import type { App } from '@/domain/models/app'

/** How many configurations one read of the ledger brings back. */
const PAGE = 10

/** A configuration the ledger keeps, and nobody can read any more. */
class UnreadableConfiguration extends Data.TaggedError('UnreadableConfiguration')<{
  readonly cause: unknown
}> {}

/** The ledger keeps what a start decoded: a value of another shape was not written by it. */
const isConfiguration = (kept: unknown): kept is App =>
  isRecord(kept) && typeof kept['name'] === 'string'

/** What `text`, a configuration as the ledger keeps it, says; `undefined` when it cannot be read. */
const readKept = (address: string, text: string | undefined) =>
  Effect.try({
    try: (): Readings => {
      const kept: unknown = JSON.parse(text ?? '')
      if (!isConfiguration(kept)) {
        // eslint-disable-next-line functional/no-throw-statements -- caught below: it names why the configuration is not read
        throw new TypeError('it is no configuration')
      }
      return readingsOf(kept)
    },
    catch: (cause) => new UnreadableConfiguration({ cause }),
  }).pipe(
    Effect.tapError(({ cause }) =>
      Effect.sync(() => {
        logError(
          `[automations] the configuration ${address} the app started with could not be read: the runs an earlier version recorded read as if it could open accounts`,
          cause
        )
      })
    ),
    // effect-swallow: logged above; a configuration that cannot be read counts as one that hides.
    Effect.orElseSucceed(() => undefined)
  )

const pagesOf = <T>(items: readonly T[]): ReadonlyArray<readonly T[]> =>
  Array.from({ length: Math.ceil(items.length / PAGE) }, (_, page) =>
    items.slice(page * PAGE, (page + 1) * PAGE)
  )

/** What the configurations kept say together. */
export const loadKeptReadings = Effect.fn('automations.load-kept-readings')(function* () {
  const ledger = yield* BootLedgerRepository
  const starts = yield* ledger.listStarts
  // A start that went back to an earlier configuration keeps it twice: it is read once.
  const distinct = [...new Map(starts.map((start) => [start.configHash, start])).values()]
  // One page after the other: a page may be a megabyte of text.
  const pages = yield* Effect.forEach(pagesOf(distinct), (page) =>
    Effect.gen(function* () {
      const texts = yield* ledger.readSnapshotTexts(page.map(({ id }) => id))
      return yield* Effect.forEach(page, ({ id, configHash }) =>
        readKept(configHash, texts.get(id))
      )
    })
  )
  const read = pages.flat()
  const times = starts.map(({ bootedAt }) => bootedAt.getTime())
  return {
    readings: mergedReadings(
      read.flatMap((readings) => (readings === undefined ? [] : [readings]))
    ),
    since: times.length === 0 ? undefined : new Date(Math.min(...times)),
    unreadable: read.includes(undefined),
    appNames: [...new Set(starts.map(({ appName }) => appName))],
  } satisfies KeptReadings
})
