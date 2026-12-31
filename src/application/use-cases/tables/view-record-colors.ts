/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The colours a view's `colors` give the records it returns to one reader.
 *
 * Which fields a rule may read is the reader's question, not the view's: a
 * signed-in reader whom the table's own read admits is coloured by the fields
 * she may read unmasked, shown by the view or not; anyone else (a visitor of a
 * public view, a reader the view's own grant lets in) by the view's `fields`
 * she may read unmasked. A rule naming any other field is dropped before a
 * record is judged, so a colour never depends on a value she cannot read.
 *
 * A rule may read a field the view does not show (an admin coloured by a note
 * only admins read), so the read fetches those too ({@link colourReadFields})
 * and {@link withViewColors} takes them back off before the page is answered.
 */

import { Effect } from 'effect'
import { matchesViewFilter } from '@/domain/models/app/automations/record-view-entry-service'
import { unmaskedFieldReader } from '@/domain/models/app/tables/field-read-filter-service'
import {
  resolveRuleColors,
  resolveViewColors,
  ruleFieldNames,
  rulesForReader,
  scaleFieldsNeedingBounds,
  scalesForReader,
  type ScaleBounds,
} from '@/domain/models/app/tables/views/view-colors-service'
import { viewFiltersForReader } from '@/domain/models/app/tables/views/view-read-service'
import { createAggregateRecordsProgram } from './aggregate-records-program'
import { tableReadAdmits, TableNotFoundError, type TableCaller } from './table-operations'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  QueryFilter,
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { ValidationError } from '@/domain/errors'
import type { ListRecordsResponse } from '@/domain/models/api/tables/tables'
import type { App } from '@/domain/models/app'
import type { RelativeDateClock } from '@/domain/models/app/pages/components/relative-date-filter'
import type { CurrentUserFacts } from '@/domain/models/app/pages/current-user-ref'
import type { ViewColorRule, ViewColorScale } from '@/domain/models/app/tables/views/colors'

type AppTable = NonNullable<App['tables']>[number]
type AppView = NonNullable<AppTable['views']>[number]
type ViewRecord = ListRecordsResponse['records'][number]

/** The rules and scales one reader is coloured by, with the fields they read. */
export interface ViewColouring {
  readonly rules: readonly ViewColorRule[]
  readonly scales: readonly ViewColorScale[]
  /** Every field the reader's rules and scales read or colour. */
  readonly fields: readonly string[]
}

/** The colouring of `view` for `caller`: the rules every field of which she may read unmasked. */
export const viewColouringFor = (
  app: App,
  table: AppTable,
  view: AppView,
  caller: TableCaller
): ViewColouring => {
  if ((view.colors ?? []).length === 0) return { rules: [], scales: [], fields: [] }
  const permissionCaller = { role: caller.role, groups: caller.groups }
  const readsWhole = unmaskedFieldReader(app, table.name, permissionCaller)
  const beyondView = caller.anonymous !== true && tableReadAdmits(app, table, caller)
  const shownByView = (field: string): boolean =>
    beyondView || view.fields === undefined || view.fields.includes(field)
  const readable = (field: string): boolean => shownByView(field) && readsWhole(field)
  const rules = rulesForReader(view.colors, readable)
  const scales = scalesForReader(view.colors, readable)
  const fields = [...rules.flatMap(ruleFieldNames), ...scales.map((scale) => scale.target)]
  return { rules, scales, fields: [...new Set(fields)] }
}

/** A min/max answer read as a number, when it is one. */
const boundOf = (answer: unknown, field: string): number | undefined => {
  const value =
    typeof answer === 'object' && answer !== null
      ? (answer as Readonly<Record<string, unknown>>)[field]
      : undefined
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/**
 * The lowest and highest value of each field a scale of the reader's reads
 * without both ends set, over every row the view returns to HER: ONE `MIN` and
 * `MAX` read through the aggregate read, on the view's filter (the table's row
 * rule folded in by the route) narrowed to the rows she may read, values bound
 * as parameters and fields through the validated-identifier path. Nothing is
 * read when no scale needs it.
 */
export const readScaleBounds = (input: {
  readonly app: App
  readonly tableName: string
  readonly session: Readonly<UserSession>
  readonly userRole: string
  readonly userGroups?: readonly string[] | undefined
  readonly filter: QueryFilter | undefined
  readonly scales: readonly ViewColorScale[]
}): Effect.Effect<
  ScaleBounds,
  TableReadError | ValidationError | TableNotFoundError,
  TableRepository | AuthRepository | DataSourceRepository | OrganizationBoundary
> => {
  const fields = scaleFieldsNeedingBounds(input.scales)
  if (fields.length === 0) return Effect.succeed({})
  return createAggregateRecordsProgram({
    session: input.session,
    tableName: input.tableName,
    app: input.app,
    userRole: input.userRole,
    userGroups: input.userGroups,
    filter: input.filter,
    includeDeleted: false,
    aggregate: { min: fields, max: fields },
  }).pipe(
    Effect.map(({ aggregations }) =>
      Object.fromEntries(
        fields.map((field) => [
          field,
          { min: boundOf(aggregations.min, field), max: boundOf(aggregations.max, field) },
        ])
      )
    ),
    // A reader who may read no row of the table is answered as if it did not exist.
    Effect.catchTag('NotFoundError', () =>
      Effect.fail(new TableNotFoundError({ message: 'Table not found' }))
    ),
    Effect.withSpan('tables.read-scale-bounds')
  )
}

const splitList = (list: string | undefined): readonly string[] =>
  (list ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0)

/**
 * The `?fields=` the read asks for: the served selection, widened by the
 * fields the colouring reads that it leaves out. `undefined` (every column)
 * stays as it is.
 */
export const colourReadFields = (
  served: string | undefined,
  colouring: ViewColouring
): { readonly read: string | undefined; readonly extras: readonly string[] } => {
  if (served === undefined) return { read: undefined, extras: [] }
  const servedList = splitList(served)
  const extras = colouring.fields.filter((field) => !servedList.includes(field))
  return { read: extras.length === 0 ? served : [...servedList, ...extras].join(','), extras }
}

/** A field-keyed block with the `extras` taken off; absent when nothing is left. */
const withoutKeys = <V>(
  block: Readonly<Record<string, V>> | undefined,
  extras: readonly string[]
): Readonly<Record<string, V>> | undefined => {
  if (block === undefined) return undefined
  const kept = Object.entries(block).filter(([key]) => !extras.includes(key))
  return kept.length === 0 ? undefined : Object.fromEntries(kept)
}

/**
 * A record with the fields read only for its colours taken back off, and its
 * hand colours narrowed to the fields it serves.
 */
const withoutExtras = (record: ViewRecord, extras: readonly string[]): ViewRecord => {
  const {
    _display: display,
    _writeOnly: writeOnly,
    _cellColors: hand,
    _cellTextColors: handText,
    ...rest
  } = record
  const fields = withoutKeys(record.fields, extras) ?? {}
  const keptDisplay = withoutKeys(display, extras)
  const keptWriteOnly = withoutKeys(writeOnly, extras)
  const served = <V>(colors: Readonly<Record<string, V>> | undefined) =>
    withoutKeys(
      colors,
      Object.keys(colors ?? {}).filter((key) => !(key in fields))
    )
  const keptHand = served(hand)
  const keptHandText = served(handText)
  return {
    ...rest,
    fields,
    ...(keptDisplay !== undefined && { _display: keptDisplay }),
    ...(keptWriteOnly !== undefined && { _writeOnly: keptWriteOnly }),
    ...(keptHand !== undefined && { _cellColors: keptHand }),
    ...(keptHandText !== undefined && { _cellTextColors: keptHandText }),
  }
}

/**
 * Each record with the colours the view gives it for this reader (`_colors`,
 * absent when nothing colours it): per cell a matching rule, then a scale, then
 * the hand colour she may read; the row from the rules. The fields read only
 * for them are taken back off. A condition naming the reader reads as hers; it
 * is judged in memory, as the view's own filter is, with one text folding on
 * both engines so both colour alike.
 */
export const withViewColors = (
  records: readonly ViewRecord[],
  input: {
    readonly colouring: ViewColouring
    readonly extras: readonly string[]
    readonly table: AppTable
    /** The app's tables, where the field a lookup copies is declared. */
    readonly tables: App['tables']
    readonly reader: CurrentUserFacts | undefined
    /** The clock of the read: a relative date in a rule's `when` reads as the view's filter does. */
    readonly clock: RelativeDateClock
    readonly bounds: ScaleBounds
  }
): readonly ViewRecord[] => {
  const { colouring, extras, table, reader, clock } = input
  const rules = colouring.rules.map((rule) => ({
    ...rule,
    when: viewFiltersForReader(
      rule.when,
      reader,
      clock,
      { fields: table.fields },
      input.tables
    ) as ViewColorRule['when'],
  }))
  const matches = (condition: unknown, values: Readonly<Record<string, unknown>>) =>
    matchesViewFilter(condition, values, table.fields, 'postgres')
  return records.map((record) => {
    const served = withoutExtras(record, extras)
    const colors = resolveViewColors({
      record: record.fields,
      ruled: rules.length === 0 ? undefined : resolveRuleColors(rules, record.fields, matches),
      scales: colouring.scales,
      bounds: input.bounds,
      handColors: served._cellColors,
    })
    return colors === undefined ? served : { ...served, _colors: colors }
  })
}
