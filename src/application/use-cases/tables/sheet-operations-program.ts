/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One batch of operations applied to a record's `sheet` field: the one road a
 * sheet document is written by.
 *
 * The batch is computed OUTSIDE any transaction, then committed by
 * compare-and-set:
 *
 *  1. read the stored document and its version (no lock held);
 *  2. refuse a batch the precheck refuses (`sheetBatchPrecheck`: too many
 *     operations, cells or work), on every attempt, so such a batch is
 *     answered 400 and never 409;
 *  3. decide whether the batch may land on that version (`mayApplyOn`): always
 *     on the version it was made on; on a newer one only when it changes
 *     content alone, writes no list of definitions (`mayApplyDefinitionsOn`)
 *     and nobody touched its cells since; otherwise 409;
 *  4. apply it (`applySheetBatch`), computing its formulas after its last
 *     operation (`recalculateSheet`), refusing it whole at a ceiling;
 *  5. commit through the record update orchestration, the update conditioned
 *     on the version read in step 1. Losing that race means another batch
 *     landed: back to step 1 on the newer version, at most
 *     {@link SHEET_MAX_REBASES} times, then 409 with the current version.
 *
 * The write is an ordinary record update of one field, so the table's update
 * permission, the field's write rule, the row rules, the business rules, the
 * realtime update, webhooks and automations all apply as they do to any
 * update. Its history entry holds the batch, never the document.
 */

import { Effect, Option } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { StaleWriteError } from '@/domain/errors'
import {
  SHEET_DEFAULT_MAX_BYTES,
  SHEET_DEFAULT_MAX_CELLS,
} from '@/domain/models/app/tables/fields/field-types/advanced'
import {
  applySheetBatch,
  mayApplyOn,
  sheetBatchPrecheck,
  type SheetBatchApplied,
  type SheetBatchRefusal,
  type SheetLimits,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-batch-service'
import { mayApplyDefinitionsOn } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-definitions-service'
import { readStoredSheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-read-service'
import {
  sheetFieldSetOf,
  sheetSummaryOfStored,
  type StoredSheetDocument,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import { SHEET_ENGINES } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-engines-service'
import { recalculateSheet } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-recalculation-service'
import {
  markedSheetWrite,
  type MarkedSheetDocument,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-write-validation'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { recordWriteRequester } from './record-create-orchestration'
import { updateRecordWithSideEffects } from './record-write-roads'
import { logUnreadableSheet } from './sheet-read-log'
import type { LinkReader } from './linked-row-visibility'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { SheetOperationsRequest } from '@/domain/models/api/tables/operations'
import type { App } from '@/domain/models/app'

/** How many times a batch that lost the version race is applied again before the 409. */
export const SHEET_MAX_REBASES = 3

/** Where the summary is recorded: the field's id, and the ids of every sheet field of the table. */
export interface SheetSummaryKeys {
  readonly summaryKey: string
  readonly summaryKeys: readonly string[]
}

/** What became of a batch. */
export type SheetBatchOutcome =
  | {
      readonly kind: 'stored'
      readonly version: number
      readonly rebased: boolean
      readonly cells: SheetBatchApplied['reached']
    }
  | { readonly kind: 'conflict'; readonly version: number }
  | { readonly kind: 'refused'; readonly refusal: SheetBatchRefusal }
  | { readonly kind: 'missing' }
  | { readonly kind: 'unreadable' }

/** Where a batch reads the stored document and commits the one it computed. */
export interface SheetDocumentStore<E, R> {
  /** The column's stored value, or none when the record is not there. */
  readonly read: Effect.Effect<Option.Option<unknown>, E, R>
  /** Store `document` if the column still holds the version it was computed on. */
  readonly commit: (document: MarkedSheetDocument) => Effect.Effect<'stored' | 'stale', E, R>
}

/**
 * What a batch meets before it is applied to `stored`: the precheck's refusal
 * first (so a batch that would be refused is never compared with the log),
 * then the conflict when it may not land on this version.
 */
const declinedBefore = (
  stored: StoredSheetDocument,
  request: SheetOperationsRequest,
  limits: SheetLimits
): SheetBatchOutcome | undefined => {
  const refusal = sheetBatchPrecheck(stored, request.operations, limits, SHEET_ENGINES)
  if (refusal !== undefined) return { kind: 'refused', refusal }
  return mayApplyOn(stored, request.version, request.operations) &&
    mayApplyDefinitionsOn(stored.version, request.version, request.operations)
    ? undefined
    : { kind: 'conflict', version: stored.version }
}

/** What the conditioned write carries: the version it holds on, its history, the summary and the text. */
const writeMarkOf = (
  stored: StoredSheetDocument,
  applied: SheetBatchApplied,
  request: SheetOperationsRequest,
  keys: SheetSummaryKeys
) => ({
  expectedVersion: stored.version,
  history: {
    fromVersion: stored.version,
    toVersion: applied.document.version,
    operations: request.operations,
  },
  summary: sheetSummaryOfStored(applied.document, applied.bytes),
  serialized: applied.serialized,
  ...keys,
})

/**
 * The batch, read, decided, applied and committed against `store`, rebased on
 * a newer version at most {@link SHEET_MAX_REBASES} times.
 */
export const runSheetBatch = <E, R>(
  store: SheetDocumentStore<E, R>,
  request: SheetOperationsRequest,
  limits: SheetLimits,
  keys: SheetSummaryKeys
): Effect.Effect<SheetBatchOutcome, E, R> => {
  const attempt = (lost: number): Effect.Effect<SheetBatchOutcome, E, R> =>
    Effect.gen(function* () {
      const raw = yield* store.read
      if (Option.isNone(raw)) return { kind: 'missing' } as const
      const stored = readStoredSheetDocument(raw.value)
      // A stored value that is not a document fails closed: nothing is stored over it.
      if (stored === undefined) return { kind: 'unreadable' } as const
      const declined = declinedBefore(stored, request, limits)
      if (declined !== undefined) return declined
      const applied = applySheetBatch(
        stored,
        request.operations,
        limits,
        recalculateSheet(stored),
        SHEET_ENGINES
      )
      if (applied.kind === 'refused') return { kind: 'refused', refusal: applied } as const
      const mark = writeMarkOf(stored, applied, request, keys)
      const committed = yield* store.commit(markedSheetWrite(applied.document, mark))
      if (committed === 'stored') {
        const rebased = stored.version !== request.version
        const { version } = applied.document
        return { kind: 'stored', version, rebased, cells: applied.reached } as const
      }
      if (lost < SHEET_MAX_REBASES) return yield* attempt(lost + 1)
      const current = yield* store.read
      const latest = Option.isSome(current) ? readStoredSheetDocument(current.value) : undefined
      return latest === undefined
        ? ({ kind: 'unreadable' } as const)
        : ({ kind: 'conflict', version: latest.version } as const)
    })
  return attempt(0).pipe(Effect.withSpan('tables.run-sheet-batch'))
}

/** Who sends a batch, to which record's field, and what the record write needs. */
export interface SheetOperationsInput {
  readonly session: Readonly<UserSession>
  readonly app: App
  readonly tableName: string
  readonly recordId: string
  readonly field: string
  readonly userRole: string
  readonly userGroups: readonly string[]
  readonly request: SheetOperationsRequest
  readonly linkReader?: LinkReader | undefined
  readonly origin?: string | undefined
  /** Forgets derived variants of a stored file a write replaced (none for a sheet). */
  readonly forgetDerivedVariants: (key: string) => void
}

/** The summary keys of `field`: its id, and the ids of every sheet field of the table. */
const summaryKeysOf = (app: App, tableName: string, field: string): SheetSummaryKeys => {
  const keys = sheetFieldSetOf(app.tables, tableName)
  return { summaryKey: keys.get(field) ?? field, summaryKeys: [...keys.values()] }
}

/** The field's own bounds, its defaults where it declares none. */
const limitsOf = (app: App, tableName: string, field: string): SheetLimits => {
  const declared = findTableByName(app.tables, tableName)?.fields.find((f) => f.name === field)
  const bound = (key: 'maxCells' | 'maxBytes'): number | undefined => {
    const value: unknown = declared === undefined ? undefined : Reflect.get(declared, key)
    return typeof value === 'number' ? value : undefined
  }
  return {
    maxCells: bound('maxCells') ?? SHEET_DEFAULT_MAX_CELLS,
    maxBytes: bound('maxBytes') ?? SHEET_DEFAULT_MAX_BYTES,
  }
}

/** The record's column, read as the caller, and the conditioned record update. */
const recordStore = (input: SheetOperationsInput) => ({
  read: Effect.gen(function* () {
    const repo = yield* TableRepository
    const row = yield* repo.getRecord(input.session, input.tableName, input.recordId)
    return row === null ? Option.none() : Option.some(row[input.field])
  }),
  commit: (document: MarkedSheetDocument) => {
    const { session, app, tableName, recordId, userRole, userGroups } = input
    return updateRecordWithSideEffects({
      ...{ session, app, tableName, recordId, userRole, userGroups },
      fields: { [input.field]: document },
      requester: recordWriteRequester(session.userId, userRole),
      forgetDerivedVariants: input.forgetDerivedVariants,
      ...(input.linkReader === undefined ? {} : { linkReader: input.linkReader }),
      ...(input.origin === undefined ? {} : { origin: input.origin }),
    }).pipe(
      Effect.as('stored' as const),
      // effect-swallow: a lost version race is the rebase loop's signal, never a failure.
      Effect.catchIf(
        (error): error is StaleWriteError => error instanceof StaleWriteError,
        () => Effect.succeed('stale' as const)
      )
    )
  },
})

/**
 * Apply one batch to a record's `sheet` field, as `input.session` may. A
 * stored value that does not read as a document is logged once, naming the
 * table, the record and the field, never the content.
 */
export const applySheetOperations = (input: SheetOperationsInput) =>
  runSheetBatch(
    recordStore(input),
    input.request,
    limitsOf(input.app, input.tableName, input.field),
    summaryKeysOf(input.app, input.tableName, input.field)
  ).pipe(
    Effect.tap((outcome) =>
      outcome.kind === 'unreadable'
        ? Effect.sync(() => logUnreadableSheet(input.tableName, input.recordId, input.field))
        : Effect.void
    ),
    Effect.withSpan('tables.apply-sheet-operations', {
      attributes: { tableName: input.tableName, field: input.field },
    })
  )
