/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Resume the refinements a stopped server left owed: every AI field a write
 * marked `pending` whose refinement never ran (a notification lost while the
 * listener was down, a process stopped between the commit and the enqueue).
 *
 * Run once at boot, in the background. Each field is refined from its record
 * as it stands then, its current value taken as the baseline, so the
 * refinement neither reads the mark as a late duplicate nor skips because of
 * it. A field whose refinement is in fact still running elsewhere loses
 * nothing: the write-back holds only on the record it read, and a refinement
 * that finds the field already refined for these sources does nothing.
 *
 * Bounded: the marks are read a page of {@link PAGE} at a time, in key order,
 * and each page is refined within the app's refinement pace (a few in flight
 * at once) before the next is read, so a large table never holds more than a
 * page in memory and never floods the provider.
 */

import { Effect } from 'effect'
import { AiComputeStatusRepository } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { AiService } from '@/application/ports/services/ai-service'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { showSourcesOf } from '@/domain/models/app/tables/ai-compute-build-request'
import { refusesComputedOutput } from '@/domain/models/app/tables/data-protection-service'
import { isAiComputeFieldType } from '@/domain/models/app/tables/fields/field-types/ai/ai-field-types'
import { refineAiComputeField } from './refine-field'
import type {
  AiComputeStatusKey,
  AiComputeStoreError,
} from '@/application/ports/repositories/ai/ai-compute-status-repository'
import type { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import type { App } from '@/domain/models/app'
import type { AiComputeKind } from '@/domain/models/app/tables/ai-compute-baseline'
import type { Fields } from '@/domain/models/app/tables/fields'

/** Marks read, and refined, per page. */
const PAGE = 200

/** Refinements of one page in flight at once (the app's pace bounds the provider calls). */
const PAGE_CONCURRENCY = 4

type AiComputeField = Extract<Fields[number], { readonly type: AiComputeKind }>

/** The table a status key names, by the config's name (or the name an older release recorded). */
const tableOf = (app: App, key: AiComputeStatusKey) =>
  (app.tables ?? []).find(
    (candidate) =>
      candidate.name === key.tableName || sanitizeTableName(candidate.name) === key.tableName
  )

/** The table and AI field a status key names, as the running config declares them. */
const declaredFieldOf = (app: App, key: AiComputeStatusKey) => {
  const table = tableOf(app, key)
  const field = table?.fields.find(
    (candidate): candidate is AiComputeField =>
      candidate.name === key.fieldName && isAiComputeFieldType(candidate.type)
  )
  return table === undefined || field === undefined ? undefined : { table, field }
}

/**
 * Settle or refine one marked field, as the record and the config now stand:
 *
 * - a field (or table) the config no longer declares, or a record that no
 *   longer exists: the mark is deleted, nothing is sent;
 * - a field now `manual`: settled `skipped`, nothing is sent;
 * - a record in the trash: nothing is sent and the mark stays, owed if the
 *   record is restored;
 * - otherwise the field is refined from its record as it stands.
 */
const resumeOne = (
  app: App,
  key: AiComputeStatusKey
): Effect.Effect<
  boolean,
  AiComputeStoreError,
  AiService | AiComputeStatusRepository | RefinementPacing
> =>
  Effect.gen(function* () {
    const store = yield* AiComputeStatusRepository
    const declared = declaredFieldOf(app, key)
    if (declared === undefined) {
      yield* store.deleteStatus(key)
      return false
    }
    const { table, field } = declared
    if (field.computeOn === 'manual') {
      yield* store.upsertStatus(key, 'skipped')
      return false
    }
    const presence = yield* store.readRecordPresence(key.tableName, key.recordId)
    if (presence === 'gone') yield* store.deleteStatus(key)
    if (presence !== 'live') return false
    const read = yield* store.readSnapshot(
      key.tableName,
      key.recordId,
      key.fieldName,
      field.sourceFields
    )
    if (read === undefined) return false
    yield* refineAiComputeField({
      ...key,
      kind: field.type,
      field,
      baselineValue: read.value,
      // No starting read: the refinement reads the record when its turn comes, so
      // one still running for this field ends before it and is seen in its result.
      showSources: showSourcesOf(app, table.name),
      refusesOutput: refusesComputedOutput(table),
    })
    return true
  })

/** Resume the page after `after`, then the next, until a page comes back short. */
const resumeFrom = (
  app: App,
  after: AiComputeStatusKey | undefined,
  resumed: number
): Effect.Effect<
  number,
  AiComputeStoreError,
  AiService | AiComputeStatusRepository | RefinementPacing
> =>
  Effect.gen(function* () {
    const store = yield* AiComputeStatusRepository
    const page = yield* store.listPending(app.name, after, PAGE)
    const outcomes = yield* Effect.forEach(page, (key) => resumeOne(app, key), {
      concurrency: PAGE_CONCURRENCY,
    })
    const total = resumed + outcomes.filter(Boolean).length
    const last = page.at(-1)
    return page.length < PAGE || last === undefined ? total : yield* resumeFrom(app, last, total)
  })

/**
 * Refine every field of `app` marked `pending` whose refinement is owed.
 * Resolves to how many it refined (or tried to). Nothing when the app has no
 * AI field, or no provider is configured.
 */
export const resumePendingRefinements = (
  app: App
): Effect.Effect<
  number,
  AiComputeStoreError,
  AiService | AiComputeStatusRepository | RefinementPacing
> =>
  Effect.gen(function* () {
    const hasAiField = (app.tables ?? []).some((table) =>
      table.fields.some((field) => isAiComputeFieldType(field.type))
    )
    if (!hasAiField || !(yield* AiService).isConfigured()) return 0
    return yield* resumeFrom(app, undefined, 0)
  }).pipe(Effect.withSpan('ai-compute.resume-pending-refinements'))
