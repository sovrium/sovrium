/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The conditions of a record action's filter on a link to many records.
 *
 * Such a field keeps no column on its table: its links are rows of a link
 * table. Compiled as a column, a condition on it matched no row or EVERY row on
 * SQLite, so a `delete` could empty the table. Each one is read through its
 * links instead, by the records API's own rewrite
 * (`linked-records-filter-service.ts`): `equals` and `in` keep the records
 * linked to one of the ids, `notEquals` and `notIn` those linked to none of
 * them, a record with no link included. A condition no rewrite answers fails
 * the step before any record is read or changed.
 *
 * A step that CHANGES records asks more of `notEquals` and `notIn`: a list with
 * no id, or an id the run may not read, would leave out no record, so it fails
 * too. Its message is the one of any value the step cannot use, and never says
 * whether a record has that id.
 */

import { Effect } from 'effect'
import {
  narrowLinkedRecordIds,
  relatedReaderOf,
} from '@/application/use-cases/tables/linked-row-visibility'
import { UncompilableFilterOperatorError } from '@/domain/errors'
import {
  isLinkedRecordsValue,
  LINKED_RECORDS_FILTER_OPERATORS,
  withComparedLinkedIds,
  withLinkedRecordsConditions,
  type LinkConditionReader,
} from '@/domain/models/app/tables/linked-records-filter-service'
import { isRecordKeyShaped, recordKeySpellings } from '@/domain/models/app/tables/record-id-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { runLinkReader } from './caller-gate'
import { filterLeaves, type FilterLeaf } from './filter-shape'
import type { AutomationContext } from '../shared'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  QueryFilter,
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/** How a field that stores nothing on its own table is linked, or `undefined` for any other field. */
const columnlessKindOf = (
  app: App,
  tableName: string,
  field: string
): 'many-to-many' | 'one-to-many' | 'button' | undefined => {
  const declared = findTableByName(app.tables, tableName)?.fields.find(({ name }) => name === field)
  if (declared?.type === 'button') return 'button'
  if (declared?.type !== 'relationship') return undefined
  const { relationType } = declared as { readonly relationType?: string }
  return relationType === 'many-to-many' || relationType === 'one-to-many'
    ? relationType
    : undefined
}

/** Why a many-to-many condition left as written cannot be judged. */
const unreadReason = (operator: string): string => {
  if (!LINKED_RECORDS_FILTER_OPERATORS.includes(operator)) {
    return `operator "${operator}" cannot be used on a many-to-many relationship. Accepted operators: ${LINKED_RECORDS_FILTER_OPERATORS.join(', ')}`
  }
  return ['contains', 'startsWith', 'endsWith'].includes(operator)
    ? `"${operator}" compares the names of the linked records, so it needs a text value and a \`displayField\` on the relationship`
    : `"${operator}" compares the ids of the linked records, and its value is not one`
}

/** What a step does with the records its filter keeps. */
type FilterUse = 'reads' | 'changes'

/** The refusal of an exclusion whose value cannot be used, the same words whatever the reason. */
const unusableExclusion = ({ field, operator }: FilterLeaf) =>
  new UncompilableFilterOperatorError(
    `filter on field '${field}': "${operator}" leaves out records by the ids in its value, and the step cannot use this value: it takes the ids of linked records the run may read`,
    operator,
    field
  )

/** The ids a rewritten `notEquals` or `notIn` leaves out, or `undefined` for any other condition. */
const idsLeftOut = (value: unknown): readonly string[] | undefined =>
  isLinkedRecordsValue(value) &&
  'ids' in value &&
  (value.operator === 'notEquals' || value.operator === 'notIn')
    ? value.ids
    : undefined

/**
 * Whether a rewritten condition leaves out the records linked to an id that
 * names no record at all (blank, or a word where the table's keys are numbers).
 * It would leave out nothing and keep every record, so a value that arrived
 * empty or wrong would hand the step the whole table. For a step that changes
 * records, so does a list with no id in it.
 */
const leavesOutNoRecord = (app: App, value: unknown, use: FilterUse): boolean => {
  const ids = idsLeftOut(value)
  if (ids === undefined || !isLinkedRecordsValue(value)) return false
  if (ids.length === 0) return use === 'changes'
  const related = findTableByName(app.tables, value.relatedTable)
  return ids.some(
    (id) =>
      id.trim() === '' ||
      (related !== undefined && !isRecordKeyShaped(id, related, app.auth?.scopeTables))
  )
}

/** Why one condition cannot be judged, or `undefined` when it can. `read` is it, rewritten. */
const refusalOfLeaf = (
  app: App,
  tableName: string,
  leaf: FilterLeaf,
  read: FilterLeaf | undefined
): string | undefined => {
  const kind = columnlessKindOf(app, tableName, leaf.field)
  if (kind === undefined) return undefined
  if (kind === 'button') return 'a button holds no value to compare'
  if (kind === 'one-to-many') {
    return 'a one-to-many relationship is stored on the related table, so a filter cannot compare it'
  }
  if (read === undefined || !isLinkedRecordsValue(read.value)) return unreadReason(leaf.operator)
  return undefined
}

/** Every id a condition compares in each form a stored key can have (`01` is record 1). */
const inStoredSpellings = (app: App, filter: QueryFilter): QueryFilter =>
  withComparedLinkedIds(filter, ({ relatedTable, ids }) => {
    const related = findTableByName(app.tables, relatedTable)
    if (related === undefined) return ids
    return [...new Set(ids.flatMap((id) => recordKeySpellings(id, related, app.auth?.scopeTables)))]
  })

/**
 * `filter` with every condition on a many-to-many field read through its links
 * for `reader`, or the refusal of the first one that cannot be.
 */
const linksRead = (
  app: App,
  tableName: string,
  filter: QueryFilter,
  { reader, use }: { readonly reader: LinkConditionReader; readonly use: FilterUse }
): Effect.Effect<QueryFilter, UncompilableFilterOperatorError> => {
  // Judged on every id as written, whoever reads: a refusal never tells her which links she may read.
  const whole = withLinkedRecordsConditions(filter, { app, tableName, reader: 'system' })
  const read = filterLeaves(whole)
  const [refusal] = filterLeaves(filter).flatMap((leaf, position) => {
    const reason = refusalOfLeaf(app, tableName, leaf, read[position])
    if (reason === undefined && leavesOutNoRecord(app, read[position]?.value, use)) {
      return [unusableExclusion(leaf)]
    }
    return reason === undefined
      ? []
      : [
          new UncompilableFilterOperatorError(
            `filter on field '${leaf.field}': ${reason}`,
            leaf.operator,
            leaf.field
          ),
        ]
  })
  if (refusal !== undefined) return Effect.fail(refusal)
  const asked =
    reader === 'system' ? whole : withLinkedRecordsConditions(filter, { app, tableName, reader })
  return Effect.succeed(inStoredSpellings(app, asked))
}

/**
 * The first condition of `filter` leaving out an id that `narrowed`, the same
 * filter as the run's starter reads its links, no longer compares: she may not
 * read that record, or no record has that id.
 */
const exclusionNarrowed = (
  app: App,
  tableName: string,
  filter: QueryFilter,
  narrowed: QueryFilter
): FilterLeaf | undefined => {
  const whole = filterLeaves(
    withLinkedRecordsConditions(filter, { app, tableName, reader: 'system' })
  )
  const left = filterLeaves(narrowed)
  return filterLeaves(filter).find((_leaf, position) => {
    const value = whole[position]?.value
    const kept = idsLeftOut(left[position]?.value) ?? []
    const related = isLinkedRecordsValue(value)
      ? findTableByName(app.tables, value.relatedTable)
      : undefined
    return (idsLeftOut(value) ?? []).some(
      (id) =>
        related === undefined ||
        !recordKeySpellings(id, related, app.auth?.scopeTables).some((key) => kept.includes(key))
    )
  })
}

/** Whether a condition of `filter` names a field that stores nothing on `tableName`. */
const namesColumnlessField = (app: App, tableName: string, filter: QueryFilter): boolean =>
  filterLeaves(filter).some(({ field }) => columnlessKindOf(app, tableName, field) !== undefined)

/** `filter` with its links read as the system: every link counts, nothing is withheld. */
export const linksReadAsSystem = (
  app: App,
  tableName: string,
  filter: QueryFilter,
  use: FilterUse
): Effect.Effect<QueryFilter, UncompilableFilterOperatorError> =>
  linksRead(app, tableName, filter, { reader: 'system', use }).pipe(
    Effect.withSpan('automations.links-read-as-system', { attributes: { 'table.name': tableName } })
  )

/**
 * `filter` with its links read for the run: as its starter for a run started by
 * hand, where a link she may not read counts as none, and as the system for any
 * other. Judge the fields the filter names first; add the starter's own row
 * rule after, which compares the links as stored. A step that changes records
 * fails instead when she may not read a record its filter leaves out.
 */
export const linksReadForRun = (input: {
  readonly app: App
  readonly automation: AutomationContext
  readonly tableName: string
  readonly filter: QueryFilter
  readonly use: FilterUse
}): Effect.Effect<
  QueryFilter,
  TableReadError | UncompilableFilterOperatorError,
  AuthRepository | DataSourceRepository | TableRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { app, automation, tableName, filter, use } = input
    if (!namesColumnlessField(app, tableName, filter)) return filter
    const reader = yield* runLinkReader(app, automation)
    if (reader === undefined) return yield* linksReadAsSystem(app, tableName, filter, use)
    const asked = { reader: relatedReaderOf(reader), use }
    const read = yield* linksRead(app, tableName, filter, asked)
    const narrowed = yield* narrowLinkedRecordIds(app, read, reader)
    if (use === 'reads') return narrowed
    const refused = exclusionNarrowed(app, tableName, filter, narrowed)
    return refused === undefined ? narrowed : yield* Effect.fail(unusableExclusion(refused))
  }).pipe(
    Effect.withSpan('automations.links-read-for-run', {
      attributes: { 'table.name': input.tableName },
    })
  )
