/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Colours set by hand through the records API: `cellColors` (fills) and
 * `cellTextColors` (text) beside `fields` on `PATCH /records/{id}`, and on each
 * entry of `PATCH /records/batch`. A text colour is judged exactly as a fill.
 *
 * Each colour is judged as a write of its field's value would be, with the
 * same answer when refused: a record she may not update is the answer a field
 * write there gets, before she is told whether the table keeps colours; a field
 * she may not write (or may not read, or that the table does not declare, on a
 * table holding a field kept from her) is the 404 a field write gets; a
 * computed field and an undeclared one shown to her are the 400 the field
 * write gets; a field a record-state lock freezes is that lock's refusal. Then
 * the colours are stored and the verb's own path runs, in one transaction: it
 * writes the `fields` (none, for a colour-only write) and answers the record
 * with its colours as stored; anything but a 200 (a date dependency's refusal
 * included) stores neither.
 * The colour write touches the colour column alone, so a colour-only change
 * moves no `updatedAt` and starts no automation, webhook, history entry or
 * realtime notice; it moves the table's write generation and is listed in the
 * write's receipt all the same, since a read answers it.
 */

import { Effect } from 'effect'
import { removingFilesOfRefusedWrite } from '@/application/use-cases/buckets/remove-files-of-stopped-write'
import {
  colourLockRefusalProgram,
  writeCellColorsProgram,
  writeWithCellColorsProgram,
} from '@/application/use-cases/tables/cell-colors-programs'
import { withRowGrants } from '@/application/use-cases/tables/permissions/record-write-reach'
import { createGetRecordProgram } from '@/application/use-cases/tables/read-record-programs'
import { undeclaredFieldMessage } from '@/application/use-cases/tables/record-rules'
import {
  batchUpdateRecordsRequestSchema,
  updateRecordRequestSchema,
} from '@/domain/models/api/tables/records'
import {
  batchUpdateRecordsResponseSchema,
  getRecordResponseSchema,
} from '@/domain/models/api/tables/tables'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import {
  cellColorsRefusal,
  keepsCellColors,
  type CellColorsWrite,
} from '@/domain/models/app/tables/cell-colors-service'
import { undeclaredWriteName } from '@/domain/models/app/tables/field-name-write-validation'
import { badRequest } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { pageReaderLanguage } from '@/presentation/api/runtime/page-write-language'
import { resolveRequestBaseUrl } from '@/presentation/api/runtime/request-origin'
import { respondWith, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { validatedBody } from '@/presentation/api/runtime/validate-request'
import { handleRouteError } from './error-handlers'
import { validateUpdateComputedFields, validateUpdateForbiddenFields } from './record-update-guards'
import { filterAllowedFieldsWithRole } from './record-update-permissions'
import { updateGates } from './record-write-gates'
import { guardForTable } from './row-level-guard'
import { checkGetReadGate, readRuleAdmits } from './row-level-read-helpers'
import { FieldValidationError, formatValidationError } from './validation'
import type { App, Table } from '@/domain/models/app'
import type { RequestServices } from '@/infrastructure/logging/request-effect'
import type { Context } from 'hono'

/** A records-API verb, as a program answering the request (every failure answered). */
type Verb = (c: Context, app: App) => Effect.Effect<Response, never, RequestServices>

/** One record's colours, as a write names them: fills and text colours. */
interface ColourWrite {
  readonly id: string
  readonly colors: CellColorsWrite
  readonly textColors?: CellColorsWrite | undefined
  /** Whether the verb's own path writes this record (its fields, and its gates). */
  readonly throughVerb: boolean
  /** Whether the colour is the record's only change: listed in the receipt as the record's write. */
  readonly alone: boolean
  /** The entry's position in a batch; absent for a single record. */
  readonly index?: number
}

/** Every field an entry colours, its fill or its text, as a write naming it (only names count). */
const colouredFields = (entry: ColourWrite): CellColorsWrite =>
  Object.fromEntries(
    [...Object.keys(entry.colors), ...Object.keys(entry.textColors ?? {})].map((field) => [
      field,
      null,
    ])
  )

/**
 * The answer a write of the coloured fields' values would get on the field
 * checks, or `undefined` when each colour may be set.
 */
const refuseColouredFields = (
  c: Context,
  app: App,
  table: Table,
  colours: readonly ColourWrite[]
): Response | undefined => {
  const { tableName, userRole, userGroups, session } = getTableContext(c)
  // Each coloured field, as a write naming it: only the names are judged.
  const named = Object.fromEntries(
    colours.flatMap((entry) => Object.entries(colouredFields(entry)))
  )
  const writer = { role: userRole, groups: userGroups, signedOut: isGuestSession(session.userId) }
  const { forbiddenFields } = filterAllowedFieldsWithRole(app, tableName, writer, named)
  const forbidden = validateUpdateForbiddenFields(forbiddenFields, c)
  if (forbidden) return forbidden
  const undeclared = undeclaredWriteName(app, tableName, writer, named)
  if (undeclared !== undefined) {
    const message = undeclaredFieldMessage(undeclared)
    return formatValidationError(new FieldValidationError({ message, field: undeclared }), c)
  }
  return validateUpdateComputedFields(table, named, c)
}

/** The record and row gates of each coloured record, judged before anything else of the colour. */
const refuseUnwritableRecords = (c: Context, app: App, table: Table, ids: readonly string[]) =>
  Effect.gen(function* () {
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const caller = yield* guardForTable(session, { userRole, userGroups }, table, app)
    const guard = caller && (yield* withRowGrants(table, caller, session.userId))
    const gates = { c, app, table, session, tableName, userRole, userGroups, guard, change: {} }
    return yield* Effect.reduce(
      ids,
      () => undefined as Response | undefined,
      (refusal, recordId) =>
        refusal === undefined ? updateGates({ ...gates, recordId }) : Effect.succeed(refusal)
    )
  })

/** A colour on a field a record-state lock freezes, refused as a write of that field is. */
const refuseLockedColours = (c: Context, app: App, colours: readonly ColourWrite[]) => {
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  const judged = colours.map((entry) => ({ ...entry, colors: colouredFields(entry) }))
  const scope = { app, tableName, session, userRole, userGroups }
  return colourLockRefusalProgram({ ...scope, colours: judged }).pipe(
    Effect.match({
      onFailure: (error) => handleRouteError(c, error),
      onSuccess: (refusal) => (refusal === undefined ? undefined : handleRouteError(c, refusal)),
    })
  )
}

/**
 * Judge the colours, run the verb when it has something of its own to do,
 * and store the colours once it answers 200.
 */
const writeWithColours = (
  c: Context,
  app: App,
  input: {
    readonly colours: readonly ColourWrite[]
    readonly verb: Effect.Effect<Response, never, RequestServices>
    /** The answer when every record is coloured alone, without the verb. */
    readonly colourOnly?: () => Response
  }
) =>
  Effect.gen(function* () {
    const { tableName, session } = getTableContext(c)
    const table = app.tables?.find((candidate) => candidate.name === tableName)
    if (table === undefined) return badRequest(c, cellColorsRefusal(tableName))
    // A record she may not update answers as a field write there does, before
    // she is told whether the table keeps colours at all.
    const gate = yield* refuseUnwritableRecords(
      c,
      app,
      table,
      input.colours.map((entry) => entry.id)
    )
    if (gate) return gate
    if (!keepsCellColors(table)) return badRequest(c, cellColorsRefusal(tableName))
    const refused = refuseColouredFields(c, app, table, input.colours)
    if (refused) return refused
    const locked = yield* refuseLockedColours(c, app, input.colours)
    if (locked) return locked
    const colourOnly = input.colours.filter((entry) => !entry.throughVerb)
    const alone = new Set(input.colours.filter((entry) => entry.alone).map((entry) => entry.id))
    const stored =
      input.colourOnly !== undefined && colourOnly.length === input.colours.length
        ? Effect.map(writeCellColorsProgram(app, table, input.colours, alone), input.colourOnly)
        : writeWithCellColorsProgram(
            { app, author: session.userId, table, entries: input.colours, alone },
            input.verb,
            (answer) => answer.status === 200
          )
    return yield* stored.pipe(
      Effect.match({ onFailure: (error) => handleRouteError(c, error), onSuccess: (a) => a })
    )
  })

/**
 * The record as a read of it answers, its colours as they now stand: the
 * answer of a write that changed only colours, to a writer who may read the
 * record. `unchanged` (the verb's answer, what a field write of hers answers)
 * stands for one who may not read the table, or whose read of the record
 * answers anything but 200 (a row her read rule hides): the colour is stored
 * all the same.
 */
const colouredRecordAnswer = (c: Context, app: App, unchanged: Response) =>
  Effect.gen(function* () {
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const table = app.tables?.find((candidate) => candidate.name === tableName)
    const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)
    if (checkGetReadGate({ c, app, table, userRole, userGroups, guard }) !== undefined) {
      return unchanged
    }
    const read = yield* respondWith(
      c,
      createGetRecordProgram({
        ...{ session, tableName, app, userRole, userGroups },
        ...{ recordId: c.req.param('recordId') ?? '', includeDeleted: false },
        ...{ origin: resolveRequestBaseUrl(c), admits: readRuleAdmits(guard, table) },
        pageLanguage: pageReaderLanguage(c, app),
      }),
      getRecordResponseSchema
    )
    return read.status === 200 ? read : unchanged
  })

/** `PATCH /records/{id}`: a `cellColors` and/or `cellTextColors` beside the fields, or alone. */
export const withColourUpdate = (c: Context, app: App, verb: Verb) =>
  runHandlerEffect(
    c,
    Effect.gen(function* () {
      const result = yield* validatedBody(c, updateRecordRequestSchema)
      if (!result.success) return yield* verb(c, app)
      const { cellColors, cellTextColors } = result.data
      if (cellColors === undefined && cellTextColors === undefined) return yield* verb(c, app)
      const id = c.req.param('recordId') ?? ''
      // With no field to write, the verb still runs its gates; the answer is
      // then the record as read, its colours as now stored.
      const colourOnly = Object.keys(result.data.fields ?? {}).length === 0
      const colours = [
        {
          ...{ id, colors: cellColors ?? {}, textColors: cellTextColors },
          ...{ throughVerb: true, alone: colourOnly },
        },
      ]
      const answered = colourOnly
        ? Effect.filterOrElse(
            verb(c, app),
            (answer) => answer.status !== 200,
            (answer) => colouredRecordAnswer(c, app, answer)
          )
        : verb(c, app)
      return yield* writeWithColours(c, app, { colours, verb: answered })
      // Around the colours' transaction: whether the update lasts is its commit's to say.
    }).pipe(removingFilesOfRefusedWrite)
  )

/** `PATCH /records/batch`: each entry's `cellColors` and `cellTextColors`, stored together or not at all. */
export const withColourBatch = (c: Context, app: App, verb: Verb) =>
  // Noted around the colours' transaction, as on a single update.
  runHandlerEffect(c, removingFilesOfRefusedWrite(colourBatch(c, app, verb)))

/** {@link withColourBatch}'s program. */
const colourBatch = (c: Context, app: App, verb: Verb) =>
  Effect.gen(function* () {
    const result = yield* validatedBody(c, batchUpdateRecordsRequestSchema)
    if (!result.success) return yield* verb(c, app)
    const colours = result.data.records.flatMap((entry, index) =>
      entry.cellColors === undefined && entry.cellTextColors === undefined
        ? []
        : [
            {
              id: entry.id,
              colors: entry.cellColors ?? {},
              textColors: entry.cellTextColors,
              throughVerb: Object.keys(entry.fields).length > 0,
              alone: Object.keys(entry.fields).length === 0,
              index,
            },
          ]
    )
    if (colours.length === 0) return yield* verb(c, app)
    return yield* writeWithColours(c, app, {
      colours,
      verb: verb(c, app),
      colourOnly: () =>
        shapedJson(c, { updated: colours.length }, batchUpdateRecordsResponseSchema),
    })
  })
