/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { TranslationMemoryHashes } from '@/domain/models/app/languages/record-translation-service'
import type { Effect } from 'effect'

/** A read or a write of `system.record_translations` failed. */
export class RecordTranslationMemoryDatabaseError extends Data.TaggedError(
  'RecordTranslationMemoryDatabaseError'
)<{
  readonly cause: unknown
}> {}

/**
 * The record whose translations are remembered: its table's configured name
 * and its id. An instance serves one app, so the app's name is no part of it.
 */
export interface TranslatedRecordKey {
  readonly tableName: string
  readonly recordId: string
}

/** What the step remembers of one field translated into one language. */
export interface RecordTranslationMemory extends TranslationMemoryHashes {
  readonly fieldName: string
  readonly language: string
}

/**
 * Record Translation Memory Repository Port.
 *
 * The AI translation step's memory, in `system.record_translations`: for each
 * record, field and language it translated, the sha256 of the source text, of
 * the settings it applied and of the value it wrote. Hashes only, never a text.
 * The rows go with their record when it is deleted for good. Written with the
 * translations, in the one transaction of a `RecordWriteUnit`: inside it the
 * repository is bound to that transaction's handle.
 */
export class RecordTranslationMemoryRepository extends Context.Service<
  RecordTranslationMemoryRepository,
  {
    /** Every field and language remembered for the record. */
    readonly read: (
      key: TranslatedRecordKey
    ) => Effect.Effect<readonly RecordTranslationMemory[], RecordTranslationMemoryDatabaseError>
    /** Record (or replace) what the step wrote for each field and language. */
    readonly remember: (
      key: TranslatedRecordKey,
      rows: readonly RecordTranslationMemory[]
    ) => Effect.Effect<void, RecordTranslationMemoryDatabaseError>
  }
>()('RecordTranslationMemoryRepository') {}
