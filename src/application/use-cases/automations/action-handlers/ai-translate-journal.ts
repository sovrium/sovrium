/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The translate step's write as one write of its run. In a run that undoes its
 * writes on failure (`onFailure: rollback`), the transaction writing the
 * translations and their memory is entered in the run's write journal around
 * it, with the memory of what it writes as it was before, so undoing it puts
 * the values and the memory back (`run/run-write-journal.ts`). The update
 * inside the transaction is not entered a second time.
 */

import type { ActionRunContext } from './shared'
import type { RecordTranslationMemory } from '@/application/ports/repositories/ai/record-translation-memory-repository'
import type { Effect } from 'effect'

/** The run a translation is written in, and the memory of the record before it. */
export interface WriteContext {
  readonly runContext: ActionRunContext | undefined
  readonly memoryBefore: readonly RecordTranslationMemory[]
}

/** The run's context without its write journal: the write inside the transaction is not entered twice. */
export const withoutJournal = (
  runContext: ActionRunContext | undefined
): ActionRunContext | undefined => {
  if (runContext?.writeJournal === undefined) return runContext
  const { writeJournal: _journalled, ...rest } = runContext
  return rest
}

/** What the transaction writes: the record, its values by field and language, and their memory. */
export interface TranslationWrite {
  readonly tableName: string
  readonly recordId: string
  readonly writes: Readonly<Record<string, Readonly<Record<string, string>>>>
  readonly remembered: readonly RecordTranslationMemory[]
}

/**
 * The transaction as one write of the run, when the run journals its writes:
 * entered before it with the memory of what it writes as it was, completed
 * once it committed. Without a journal, the transaction as it is.
 */
export const journalledWrite = <A, E, R>(
  write: TranslationWrite,
  context: WriteContext,
  transaction: Effect.Effect<A, E, R>
) => {
  const journal = context.runContext?.writeJournal
  if (journal === undefined) return transaction
  const written = write.remembered.map(({ fieldName, language }) => ({ fieldName, language }))
  const before = context.memoryBefore.filter((row) =>
    written.some((item) => item.fieldName === row.fieldName && item.language === row.language)
  )
  const { tableName, recordId } = write
  return journal.around(
    {
      ...{ tableName, recordId, kind: 'update', fields: write.writes },
      translationMemory: { written, before },
    },
    transaction,
    () => recordId
  )
}
