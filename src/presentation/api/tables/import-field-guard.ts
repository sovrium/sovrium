/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { readonlyFieldWriteMessage } from '@/domain/models/app/tables/computed-field-write-validation'
import { unfillableFieldNamed } from '@/domain/models/app/tables/import-fillable-field-service'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { refuseImportLookup } from './batch-write-guards'
import { refuseEngineKeptColumns } from './engine-column-guard'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/** The rows of an import or of its check, as they are sent. */
interface SentRows {
  readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
  readonly strategy: string
}

/**
 * Refuse rows naming a field no file can fill (`isFillableByFile`), or a column
 * the engine keeps: `400` naming it, for the whole request. The check and the
 * import ask it alike, so what one announces the other does.
 *
 * It names a field, so it is answered to a caller who may create in the table
 * only: whoever asks judges that grant first.
 */
export const refuseUnfillableFields = (
  c: Context,
  app: App,
  { records, strategy }: SentRows
): Response | undefined => {
  const { tableName, userRole, userGroups } = getTableContext(c)
  const rows = records.map(({ fields }) => fields)
  const kept = refuseEngineKeptColumns(c, app, rows, strategy === 'overwrite' ? 'update' : 'create')
  if (kept) return kept
  const writer = { role: userRole, groups: userGroups }
  const name = unfillableFieldNamed(app, tableName, writer, rows)
  if (name === undefined) return undefined
  const message = readonlyFieldWriteMessage(name)
  return c.json({ success: false, message, code: 'VALIDATION_ERROR' }, 400)
}

/**
 * {@link refuseUnfillableFields}, for an import that has judged nothing yet: a
 * caller who may not create in the table, or who names a recognising field she
 * may not compare, is answered that first.
 */
export const refuseUnfillableRows = (
  c: Context,
  app: App,
  request: SentRows & { readonly mergeOn?: string | undefined }
) =>
  Effect.gen(function* () {
    const refusal = refuseUnfillableFields(c, app, request)
    if (refusal === undefined) return undefined
    // `skip` compares on a field she may not read as on one no record fills.
    const comparedOn = request.strategy === 'skip' ? undefined : request.mergeOn
    return (yield* refuseImportLookup(c, app, comparedOn)) ?? refusal
  })
