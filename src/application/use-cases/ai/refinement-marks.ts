/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `pending` mark a record write leaves on each AI field it hands a new
 * first draft to refine: written in the write's own transaction, beside the
 * first draft, so no read reports the earlier refinement against the new text.
 *
 * A field is marked when it refines on the write's operation (`computeOn`),
 * the write created the record or changed one of the field's sources, and the
 * field now holds a value (an empty source leaves it empty, and nothing then
 * refines it). Every mark is settled: the refinement the write starts ends it
 * `refined` or `failed`; a value the person typed into the field is recorded
 * `skipped` by the write phase; and a mark whose refinement never ran is
 * picked up again at boot (`resume-refinements.ts`).
 */

import { Effect, Ref } from 'effect'
import {
  AiComputeMarkScope,
  AiComputeMarkTurns,
  type AiComputeMark,
  type AiComputeMarkPlanner,
} from '@/application/ports/contracts/ai-compute-marks'
import { AiService } from '@/application/ports/services/ai-service'
import { areSourcesEmpty, type AiComputeKind } from '@/domain/models/app/tables/ai-compute-baseline'
import { isTypedAiValue, storedFormOf } from '@/domain/models/app/tables/ai-typed-value-service'
import { isAiComputeFieldType } from '@/domain/models/app/tables/fields/field-types/ai/ai-field-types'
import {
  DATETIME_FIELD_TYPES,
  readStoredValues,
} from '@/domain/models/app/tables/stored-value-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { App } from '@/domain/models/app'
import type { Fields } from '@/domain/models/app/tables/fields'

type AiField = Fields[number] & {
  readonly sourceFields: readonly string[]
  readonly computeOn?: string
  readonly review?: boolean
}

const isAiField = (field: Fields[number]): field is AiField => isAiComputeFieldType(field.type)

/** Whether the field refines on a write of this kind. */
const refinesOn = (field: AiField, event: 'insert' | 'update'): boolean => {
  const computeOn = field.computeOn ?? 'create'
  if (computeOn === 'manual') return false
  return event === 'insert'
    ? computeOn === 'create' || computeOn === 'both'
    : computeOn === 'update' || computeOn === 'both'
}

/** A stored value in a form two reads of it compare equal by. */
const comparable = (value: unknown): string =>
  value === null || value === undefined ? '' : JSON.stringify(value)

/** Whether the field holds a value: an empty first draft is not refined. */
const holdsValue = (value: unknown): boolean =>
  value !== null &&
  value !== undefined &&
  value !== '' &&
  !(Array.isArray(value) && value.length === 0) &&
  value !== '[]'

/** The fields a write's caller wrote for one committed row, as its road knows them. */
export type IncomingOf = (
  change: CommittedRowChange,
  changes: readonly CommittedRowChange[]
) => Readonly<Record<string, unknown>> | undefined

/** One record's write: its caller's fields are the incoming of every row it committed. */
export const incomingOne =
  (fields: Readonly<Record<string, unknown>>): IncomingOf =>
  () =>
    fields

/** A batch update: each row's fields by the record id the caller named. */
export const incomingById = (
  records: readonly {
    readonly id: string | number
    readonly fields: Readonly<Record<string, unknown>>
  }[]
): IncomingOf => {
  const byId = new Map(records.map((record) => [String(record.id), record.fields]))
  return (change) => byId.get(change.recordId)
}

/** A batch create: each inserted row's fields by position, the order the rows were written. */
export const incomingByPosition =
  (rows: readonly Readonly<Record<string, unknown>>[]): IncomingOf =>
  (change, changes) => {
    const inserted = changes.filter(
      (candidate) => candidate.tableName === change.tableName && candidate.event === 'insert'
    )
    return inserted.length === rows.length ? rows[inserted.indexOf(change)] : undefined
  }

/** The fields an upsert's merge values are typed by: the table's declared fields. */
type MergeFieldShapes = ReadonlyArray<{ readonly name: string; readonly type?: string | undefined }>

/**
 * A merge value in the form the stored row holds it, as the upsert's match
 * query compares it: a day as `YYYY-MM-DD` (a driver's `Date` or the text the
 * caller sent), an instant as its time, a number as a number, a checkbox as a
 * boolean (`readStoredValues`); anything else as its text.
 */
const mergeFormOf = (fields: MergeFieldShapes, name: string, value: unknown): string => {
  const read = readStoredValues({ fields }, { [name]: value })[name]
  if (read === null || read === undefined) return ''
  const type = fields.find((field) => field.name === name)?.type
  if (type !== undefined && DATETIME_FIELD_TYPES.has(type) && typeof read === 'string') {
    const instant = Date.parse(read)
    if (!Number.isNaN(instant)) return String(instant)
  }
  return typeof read === 'object' ? JSON.stringify(read) : String(read)
}

/**
 * An upsert or an import: each row's fields by the values of the fields it
 * matches on, compared in their stored form (`mergeFormOf`). Rows naming the
 * same merge values apply in order and the last wins, so its fields are the
 * ones every committed row of that key answers to.
 */
export const incomingByMergeFields =
  (
    rows: readonly Readonly<Record<string, unknown>>[],
    mergeOn: readonly string[],
    fields: MergeFieldShapes = []
  ): IncomingOf =>
  (change) =>
    rows.findLast((incoming) =>
      mergeOn.every(
        (field) =>
          mergeFormOf(fields, field, incoming[field]) ===
          mergeFormOf(fields, field, change.row?.[field])
      )
    )

/**
 * The marks one committed row leaves, in its own transaction:
 *
 * - `skipped` for an AI field the caller typed a value into (`isTypedAiValue`:
 *   on an update, one that differs from the value the field held): a person's
 *   value, never refined (and never resumed after a crash);
 * - `pending` for an AI field that refines on this operation, whose sources the
 *   write set or changed, and that now holds a first draft;
 * - `cleared` for such a field an update left empty: its status row goes.
 *
 * A reviewed field (`review: true`) holds no first draft: it is marked
 * `pending` when its sources hold something, the answer then waiting as a
 * proposal.
 */
export const refinementMarksOf = (
  appId: string,
  fields: readonly Fields[number][],
  change: CommittedRowChange,
  incoming: Readonly<Record<string, unknown>> | undefined
): readonly AiComputeMark[] => {
  const { event, row, previous } = change
  if ((event !== 'insert' && event !== 'update') || row === undefined) return []
  const key = { appId, tableName: change.tableName, recordId: change.recordId }
  const aiFields = fields.filter(isAiField)
  // Typed: a value the caller named that differs from the stored one (on a create, any value).
  const written = aiFields.filter(
    (field) =>
      incoming !== undefined &&
      field.name in incoming &&
      isTypedAiValue({
        op: event,
        kind: field.type as AiComputeKind,
        incoming: incoming[field.name],
        stored: previous?.[field.name],
      })
  )
  const writtenNames = new Set(written.map((field) => field.name))
  const redrafted = aiFields
    .filter((field) => !writtenNames.has(field.name))
    .filter((field) => refinesOn(field, event))
    .filter(
      (field) =>
        event === 'insert' ||
        field.sourceFields.some(
          (source) => comparable(row[source]) !== comparable(previous?.[source])
        )
    )
  const drafted = redrafted.filter((field) =>
    field.review === true ? !areSourcesEmpty(field.sourceFields, row) : holdsValue(row[field.name])
  )
  // A source emptied by an update leaves the field empty, and an empty field has no status.
  const cleared =
    event === 'update' ? redrafted.filter((field) => areSourcesEmpty(field.sourceFields, row)) : []
  return [
    ...written.map((field) => ({ ...key, fieldName: field.name, status: 'skipped' as const })),
    ...drafted.map((field) => ({ ...key, fieldName: field.name, status: 'pending' as const })),
    ...cleared.map((field) => ({ ...key, fieldName: field.name, status: 'cleared' as const })),
  ]
}

/** The reviewed fields whose proposal an update accepts, for one record it wrote. */
export type AcceptedOf = (recordId: string) => ReadonlySet<string>

const NOTHING_ACCEPTED: ReadonlySet<string> = new Set()

/** A write that accepts no proposal. */
const acceptsNothing: AcceptedOf = () => NOTHING_ACCEPTED

/**
 * A row's marks with the reviewed fields whose proposal the write accepts
 * (`accepted`, decided by the update before it wrote) marked `refined`: the
 * value a person wrote came from a proposal. Every other mark is kept.
 */
const acceptedAs = (
  marks: readonly AiComputeMark[],
  accepted: ReadonlySet<string>,
  written: {
    readonly key: Omit<AiComputeMark, 'fieldName' | 'status'>
    readonly fields: readonly AiField[]
    readonly incoming: Readonly<Record<string, unknown>> | undefined
  }
): readonly AiComputeMark[] =>
  accepted.size === 0
    ? marks
    : [
        ...marks.filter((mark) => !accepted.has(mark.fieldName)),
        ...[...accepted].map((fieldName) => {
          const kind = written.fields.find((field) => field.name === fieldName)?.type
          // The proposal the value equals: the mark turns only while that one still waits.
          const heldProposal = storedFormOf(kind as AiComputeKind, written.incoming?.[fieldName])
          return { ...written.key, fieldName, status: 'refined' as const, heldProposal }
        }),
      ]

/**
 * The planner for a write into `tableName`: the marks its committed rows owe.
 * `acceptedOf` names, per record, the reviewed fields whose proposal the
 * update accepts (a single update and a batch alike).
 * accepts.
 */
export const planRefinementMarks =
  (
    app: App,
    tableName: string,
    incomingOf: IncomingOf,
    acceptedOf: AcceptedOf = acceptsNothing
  ): AiComputeMarkPlanner =>
  (changes) => {
    const fields = (findTableByName(app.tables, tableName)?.fields ?? []).filter(isAiField)
    if (fields.length === 0) return []
    return changes
      .filter((change) => change.tableName === tableName)
      .flatMap((change) =>
        acceptedAs(
          refinementMarksOf(app.name, fields, change, incomingOf(change, changes)),
          acceptedOf(change.recordId),
          {
            key: { appId: app.name, tableName: change.tableName, recordId: change.recordId },
            fields,
            incoming: incomingOf(change, changes),
          }
        )
      )
  }

/**
 * Run a write into `tableName` with the marks it owes written in its own
 * transaction. With no AI provider configured nothing refines, so no field is
 * marked `pending`; a value a person wrote is still recorded `skipped`, and an
 * emptied field still loses its status.
 */
export const withRefinementMarks =
  (app: App, tableName: string, incomingOf: IncomingOf, acceptedOf: AcceptedOf = acceptsNothing) =>
  <A, E, R>(write: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | AiService> =>
    Effect.flatMap(AiService, (ai) => {
      const plan = planRefinementMarks(app, tableName, incomingOf, acceptedOf)
      const marks: AiComputeMarkPlanner = ai.isConfigured()
        ? plan
        : (changes) => plan(changes).filter((mark) => mark.status !== 'pending')
      // A fresh record of the accepted proposals that turned, read by the write's history entry.
      return write.pipe(
        Effect.provideService(AiComputeMarkScope, marks),
        Effect.provideServiceEffect(AiComputeMarkTurns, Ref.make<readonly AiComputeMark[]>([]))
      )
    }).pipe(Effect.withSpan('ai-compute.with-refinement-marks', { attributes: { tableName } }))
