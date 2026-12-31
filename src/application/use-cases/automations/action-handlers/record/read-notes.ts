/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { WriteContext, WriteGenerations } from '@/application/ports/services/write-context'
import {
  readSetClosureOf,
  type ReadSetApp,
} from '@/domain/models/app/tables/answer-read-set-service'
import type { ActionHandler } from '../shared'

/**
 * A step that reads rows of a table notes the table, with its write generation
 * at the time of the read, in the write context of the request that started
 * the run (`write-context.ts`): an automation entry point answers what its run
 * read (`X-Sovrium-Read-Set`), so a page binding it as a source knows which
 * writes make its answer stale. A read step notes its table; a write step
 * notes it only when it selected its rows with a `filter` (it read them to
 * find them). A step that failed read nothing to rely on, and notes nothing.
 * Outside a request the context notes nothing.
 */

/** The table a step's rendered props name, when they name one. */
const tableOf = (props: unknown): string | undefined => {
  const table =
    typeof props === 'object' && props !== null
      ? (props as Readonly<Record<string, unknown>>)['table']
      : undefined
  return typeof table === 'string' && table !== '' ? table : undefined
}

/** Whether a write step's rendered props select its rows with a filter. */
const filters = (props: unknown): boolean =>
  typeof props === 'object' &&
  props !== null &&
  (props as Readonly<Record<string, unknown>>)['filter'] !== undefined

/**
 * Note `table` as read by the request's run, with every table its rows can
 * carry data of (a lookup or a rollup's source, a linked record's label), each
 * at its current generation. The request's answer names only those its caller
 * may read.
 */
const noteTableRead = Effect.fn('automations.note-table-read')(function* (
  app: ReadSetApp & { readonly name: string },
  table: string
) {
  const generations = yield* WriteGenerations
  const read = yield* Effect.forEach(readSetClosureOf(app, [table]), (tableName) =>
    Effect.map(generations.current(app.name, tableName), (generation) => ({
      tableName,
      generation,
    }))
  )
  yield* (yield* WriteContext).noteRead(read)
})

/** The options of a write step: it reads its table only when a filter selects its rows. */
export const FILTERED = { filteredOnly: true } as const

/**
 * `handler`, noting the table it read once it succeeded. `filteredOnly`: a
 * write step, which reads its table only when a filter selects its rows.
 */
export const notingTableRead =
  (handler: ActionHandler, options: { readonly filteredOnly?: boolean } = {}): ActionHandler =>
  (action, app, automation, runContext) =>
    handler(action, app, automation, runContext).pipe(
      Effect.tap((outcome) => {
        const table = tableOf(action['props'])
        const reads = options.filteredOnly !== true || filters(action['props'])
        return outcome.status === 'success' && table !== undefined && reads
          ? noteTableRead(app, table)
          : Effect.void
      })
    )
