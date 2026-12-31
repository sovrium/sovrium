/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which field each column of a file fills, for the person about to import it:
 * from the names of the columns alone, before any row is read.
 */

import { Data, Effect } from 'effect'
import { ConfigSiblingReader } from '@/application/ports/services/config-sibling-reader'
import { importFieldsFor } from '@/domain/models/app/tables/import-reader-fields-service'
import { IMPORT_MATCH_FILE } from '@/domain/models/import/import-match-file'
import { matchColumns } from '@/domain/models/import/match-columns-service'
import { readMatchText } from '@/domain/models/import/match-text-service'
import { logError } from '@/infrastructure/logging'
import type { ImportColumnsResponse } from '@/domain/models/api/tables/record-import'
import type { App } from '@/domain/models/app'
import type { FieldWriter } from '@/domain/models/app/tables/field-write-permission-service'

/** The file is not one an import reads. */
class UnreadWords extends Data.TaggedError('UnreadWords')<{ readonly mistakes: string }> {
  override get message(): string {
    return this.mistakes
  }
}

/** The words the app lists, as its file stands now. */
const wordsNow = Effect.gen(function* () {
  const reader = yield* ConfigSiblingReader
  const text = yield* reader.text(IMPORT_MATCH_FILE)
  if (text === undefined) return undefined
  const read = readMatchText(text, Bun.YAML)
  return 'file' in read
    ? read.file.words
    : yield* new UnreadWords({ mistakes: read.errors.join('\n') })
}).pipe(
  Effect.tapCause((cause) =>
    Effect.sync(() =>
      logError(`[import] ${IMPORT_MATCH_FILE} could not be read; its words are left out`, cause)
    )
  ),
  // effect-swallow: logged with its cause above. A slip in the file costs its
  // author the words, not the reader her import: the fields' own names still match.
  Effect.orElseSucceed(() => undefined)
)

interface ColumnsQuestion {
  readonly tableName: string
  readonly columns: readonly string[]
  readonly caller: FieldWriter
}

/**
 * Where each column goes, naming only the fields the caller may fill: one she
 * may not read is not there for her at all.
 */
export const proposeColumns = (
  app: App,
  { tableName, columns, caller }: ColumnsQuestion
): Effect.Effect<ImportColumnsResponse, never, ConfigSiblingReader> =>
  Effect.gen(function* () {
    const table = app.tables?.find(({ name }) => name === tableName)
    if (table === undefined) return { columns: columns.map(() => ({})), options: [] }
    const words = yield* wordsNow
    const { known, fillable } = importFieldsFor(app, table, caller)
    return matchColumns({
      ...{ app, table, columns, words },
      isSeen: (field) => known.has(field),
      isFilled: (field) => fillable.has(field),
    })
  }).pipe(Effect.withSpan('tables.import-columns', { attributes: { 'table.name': tableName } }))
