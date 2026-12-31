/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The stored row each record of a bulk write lands on, for the attachment
 * reference check: a key that row already holds in the same field is no new
 * reference, as her own read serves it. A batch update names its row by id; an upsert's record lands on
 * the rows its merge key matches that the caller may read, and on none when it
 * creates. A create holds nothing.
 */

import { Effect } from 'effect'
import { attachmentFieldsOf } from '@/application/use-cases/buckets/attachment-fields'
import { readHeldAttachmentRows } from '@/application/use-cases/tables/held-attachment-rows'
import { mergeMatchIds } from '@/application/use-cases/tables/upsert-merge-matches'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { logError } from '@/infrastructure/logging/logger'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { hiddenMatchesOf, unresolvableMergeField } from './upsert-row-gate'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

type Fields = Readonly<Record<string, unknown>>

/** The rows record `index` of a bulk write lands on; `undefined` when it is created. */
export type HeldRowsOf<R> = (
  index: number
) => Effect.Effect<readonly Fields[] | undefined, never, R>

/** The writer whose own read decides what a record holds: none for a visitor not signed in. */
const servedToOf = (session: { readonly userId: string }) => ({
  userId: isGuestSession(session.userId) ? undefined : session.userId,
})

/** A create's records land on no stored row. */
export const noHeldRows: HeldRowsOf<never> = () => Effect.undefined

/** Each record of a batch update lands on the row its id names. */
export const heldForBatchUpdate = (
  c: Context,
  app: App,
  records: readonly { readonly id: string | number; readonly fields: Fields }[]
) => {
  const { session, tableName } = getTableContext(c)
  const servedTo = servedToOf(session)
  return (index: number) => {
    const record = records[index]
    return readHeldAttachmentRows({
      ...{ session, app, tableName, servedTo },
      recordIds: record === undefined ? [] : [String(record.id)],
      fields: record?.fields ?? {},
    })
  }
}

/**
 * Each record of an upsert lands on the rows its merge key matches that the
 * caller may read. Nothing is looked up unless a record supplies an
 * attachment column; a lookup that fails leaves the record holding nothing.
 */
export const heldForUpsert = (
  c: Context,
  app: App,
  records: readonly { readonly fields: Fields }[],
  fieldsToMergeOn: readonly string[]
) =>
  Effect.gen(function* () {
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const columns = attachmentFieldsOf({ app, tableName }).map((field) => field.name)
    const supplies = records.some((record) => columns.some((name) => name in record.fields))
    const table = app.tables?.find((t) => t.name === tableName)
    // A merge field naming no column is never looked up: the upsert's own check answers it.
    if (!supplies || unresolvableMergeField(table, fieldsToMergeOn) !== undefined) return noHeldRows
    const scope = { c, app, table, tableName, userRole, userGroups, session, fieldsToMergeOn }
    const hidden = new Set(yield* hiddenMatchesOf({ ...scope, records }))
    return (index: number) => {
      const fields = records[index]?.fields ?? {}
      return mergeMatchIds({ tableName, fields, fieldsToMergeOn }).pipe(
        Effect.map((ids) => ids.filter((id) => !hidden.has(id))),
        Effect.tapCause((cause) =>
          Effect.sync(() => logError('[tables] could not match an upsert record', cause))
        ),
        // effect-swallow: an unmatched record holds nothing, so every key it
        // names is checked as new; the upsert's own lookup answers the failure.
        Effect.orElseSucceed((): readonly string[] => []),
        Effect.flatMap((recordIds) =>
          readHeldAttachmentRows({
            ...{ session, app, tableName, recordIds, fields },
            servedTo: servedToOf(session),
          })
        )
      )
    }
  })
