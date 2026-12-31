/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A `query` read model planned for one reader: every column she may not read
 * left out with what derives from it, every include over a table she may not
 * read left out, every table's rows narrowed to hers, and every param bound as
 * a value. The repository compiles the plan as it stands.
 *
 * How nothing unreadable leaks, clause by clause:
 *
 * - `fields`, `computed`: a field she may not read is not selected, and a
 *   computed column reading one is not computed;
 * - `metrics`: a figure over a field she may not read is not computed, and
 *   every figure runs over her rows only, so a count counts what she could list;
 * - `include`: a table she may not read is not joined, nor a link whose field
 *   she may not read (on the base table, or the linked table's for a link to
 *   many); a many-to-many link is judged by its field on the base table, as a
 *   link to many; a linked field or figure she may not read is left out; her
 *   row rule applies to the linked rows;
 * - `where`: the declaration's own conditions apply as written (the author's
 *   statement, not hers), compared as the records list compares a condition
 *   for her (`withReaderConditions`, then `withReaderLinkConditions`: a link to
 *   a record she may not read matches as one no record holds); a condition she
 *   could steer with a param on a field she may not read was refused before
 *   this plan (the 404 ladder);
 * - `groupBy`: a grouping on a field she may not read was refused before this
 *   plan, since every group would name its values; a date-time is cut in the
 *   instance's zone (or its field's own), the same days for every reader;
 * - `sort`: a declared rule over a column she does not get is dropped, so the
 *   order cannot rank by a value she may not read; her own `sort` was already
 *   refused unless it names a sortable column of her answer (never an
 *   include, whose column is a list or an object, not a value).
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  bucketZoneOf,
  computedFormulaReads,
  currentUserPathOf,
  groupColumnOf,
  includeColumnOf,
  paramNameOf,
  readModelLinkOf,
  toOneLinkTableOf,
} from '@/domain/models/app/app-read-model-service'
import { parseSovriumTimezone } from '@/domain/models/process-env/timezone'
import { withReaderConditions } from '../list-filter-for-reader'
import { withReaderLinkConditions } from '../lookup-read-masks'
import { getRelationshipDisplaySpecs } from '../relationship-display-fields'
import { andFilters, NO_ROW, type ReadModelReader, type TableAccess } from './read-model-access'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  PlannedReadModelInclude,
  PlannedReadModelLabel,
  PlannedReadModelMetric,
  PlannedReadModelSort,
  ReadModelQueryPlan,
} from '@/application/ports/repositories/tables/read-model-query-repository'
import type {
  QueryFilterNode,
  TableReadError,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App, Table } from '@/domain/models/app'
import type { ReadModelQuery } from '@/domain/models/app/read-models'
import type { ReadModelParamValue } from '@/domain/models/app/read-models/read-model-params-service'

type Condition = NonNullable<ReadModelQuery['where']>[number]

/** A page filter operator, as the records filter names it. */
const OPERATORS: Readonly<Record<string, string>> = {
  eq: 'equals',
  neq: 'notEquals',
  contains: 'contains',
  startsWith: 'startsWith',
  gt: 'greaterThan',
  lt: 'lessThan',
  gte: 'greaterThanOrEqual',
  lte: 'lessThanOrEqual',
  in: 'in',
  isEmpty: 'isEmpty',
  isNotEmpty: 'isNotEmpty',
}

/** What a condition's value resolves to: a value, nothing (dropped), or no row at all. */
type Resolved = { readonly value: unknown } | 'drop' | 'no-row'

const resolveValue = (
  value: unknown,
  params: ReadonlyMap<string, ReadModelParamValue>,
  reader: ReadModelReader
): Resolved => {
  const param = paramNameOf(value)
  if (param !== undefined) {
    const given = params.get(param)
    return given === undefined ? 'drop' : { value: given }
  }
  const path = currentUserPathOf(value)
  if (path === undefined) return { value }
  // A visitor is nobody: a condition on who she is admits no row.
  if (reader.signedOut) return 'no-row'
  return { value: path === 'id' ? reader.session.userId : reader.role }
}

/** One condition as a records filter node, or what its value resolved to instead. */
const conditionNode = (
  condition: Condition,
  params: ReadonlyMap<string, ReadModelParamValue>,
  reader: ReadModelReader
): QueryFilterNode | 'drop' | 'no-row' => {
  if (condition.operator === 'isEmpty' || condition.operator === 'isNotEmpty') {
    return { field: condition.field, operator: condition.operator, value: undefined }
  }
  const resolved = resolveValue(condition.value, params, reader)
  if (typeof resolved === 'string') return resolved
  if (condition.operator === 'between') {
    const [low, high] = Array.isArray(resolved.value) ? resolved.value : []
    return {
      and: [
        { field: condition.field, operator: 'greaterThanOrEqual', value: low },
        { field: condition.field, operator: 'lessThanOrEqual', value: high },
      ],
    }
  }
  const operator = OPERATORS[condition.operator] ?? 'equals'
  return { field: condition.field, operator, value: resolved.value }
}

/** The conditions as one filter: the absent ones dropped, a condition on nobody admitting no row. */
const conditionsFilter = (
  conditions: readonly Condition[],
  params: ReadonlyMap<string, ReadModelParamValue>,
  reader: ReadModelReader
): QueryFilterNode | undefined => {
  const nodes = conditions.map((condition) => conditionNode(condition, params, reader))
  if (nodes.includes('no-row')) return NO_ROW
  return andFilters(...nodes.filter((node): node is QueryFilterNode => typeof node !== 'string'))
}

/**
 * The declared conditions over `tableName` as the records list compares them
 * for her: a many-to-many, translated, related-text, list-of-people or masked
 * field rewritten (`withReaderConditions`), then every linked-record id held
 * to the records she may read (`withReaderLinkConditions`).
 */
const readerConditions = (
  app: App,
  tableName: string,
  conditions: QueryFilterNode | undefined,
  reader: ReadModelReader
): Effect.Effect<
  QueryFilterNode | undefined,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    if (conditions === undefined) return undefined
    const conditionReader = {
      role: reader.role,
      groups: reader.groups,
      signedOut: reader.signedOut,
    }
    const rewritten = withReaderConditions(
      { and: [conditions] },
      { app, tableName, reader: conditionReader }
    )
    const linkReader = { session: reader.session, role: reader.role, groups: reader.groups }
    const held = yield* withReaderLinkConditions({ app, filter: rewritten }, linkReader)
    return andFilters(...(held?.and ?? []))
  })

/** The figures over `access`'s table she may compute: a count, or one over a field she reads. */
const readableMetrics = (
  metrics: readonly PlannedReadModelMetric[] | undefined,
  access: TableAccess
): readonly PlannedReadModelMetric[] =>
  (metrics ?? []).filter((metric) => metric.field === undefined || access.readable(metric.field))

/** How the SQL reaches an include's linked rows. */
const plannedLink = (
  link: Exclude<ReturnType<typeof readModelLinkOf>, string>,
  base: Table
): PlannedReadModelInclude['link'] =>
  link.kind === 'many-to-many'
    ? { kind: link.kind, linkTable: link.linkTable, sourceTable: base.name }
    : { kind: link.kind, column: link.column }

/**
 * The includes she may read, each narrowed to the linked rows and fields she
 * may read: a link through a field she may not read on the base table (or, to
 * many, through the linked table's field holding the base id) is not followed,
 * since the linked records would name the value it holds.
 */
const plannedIncludes = (
  app: App,
  model: ReadModelQuery,
  base: Table,
  input: {
    readonly access: ReadonlyMap<string, TableAccess | undefined>
    readonly baseAccess: TableAccess
    readonly reader: ReadModelReader
  }
) =>
  Effect.map(
    Effect.forEach(model.include ?? [], (include) =>
      Effect.gen(function* () {
        const link = readModelLinkOf(app, base, include.field)
        if (typeof link === 'string' || !input.baseAccess.readable(include.field)) return []
        const access = input.access.get(link.relatedTable.name)
        if (access === undefined) return []
        if (link.kind === 'to-many' && !access.readable(link.column)) return []
        const declared = conditionsFilter(include.where ?? [], new Map(), input.reader)
        const conditions = yield* readerConditions(
          app,
          link.relatedTable.name,
          declared,
          input.reader
        )
        const shared = {
          column: includeColumnOf(include),
          table: link.relatedTable.name,
          link: plannedLink(link, base),
          rows: andFilters(access.rows, conditions),
        }
        if (include.fields !== undefined) {
          const fields = include.fields.filter((field) => access.readable(field))
          return fields.length === 0 ? [] : [{ ...shared, fields }]
        }
        const metrics = readableMetrics(include.metrics, access)
        return metrics.length === 0 ? [] : [{ ...shared, metrics }]
      })
    ),
    (planned): readonly PlannedReadModelInclude[] => planned.flat()
  )

/**
 * The links to one record among the answer's `columns`, and the label of each
 * the reader gets: the display field its relationship declares, when she may
 * read that field and the linked table, read among the linked records she may
 * read, as the records list labels a link.
 */
const plannedLinks = (
  app: App,
  base: Table,
  columns: readonly string[],
  input: Pick<PlanInput, 'access' | 'reader'>
): { readonly links: readonly string[]; readonly labels: readonly PlannedReadModelLabel[] } => {
  const links = columns.filter((column) => toOneLinkTableOf(app, base, column) !== undefined)
  const { role, groups, signedOut } = input.reader
  const specs = getRelationshipDisplaySpecs(app, base.name, { role, groups, signedOut })
  const labels = links.flatMap((column) => {
    const spec = specs.find((candidate) => candidate.fieldName === column)
    const access = spec === undefined ? undefined : input.access.get(spec.relatedTable)
    if (spec === undefined || access === undefined || !access.readable(spec.displayField)) return []
    return [
      { column, table: spec.relatedTable, displayField: spec.displayField, rows: access.rows },
    ]
  })
  return { links, labels }
}

/** The tables the links' labels of `model` may read, beside the ones its read names. */
export const labelTablesOf = (app: App, model: ReadModelQuery, base: Table): readonly Table[] =>
  [
    ...(model.fields ?? []),
    ...(model.groupBy ?? []).flatMap((group) => (typeof group === 'string' ? [group] : [])),
  ].flatMap((column) => {
    const linked = toOneLinkTableOf(app, base, column)
    return linked === undefined ? [] : [linked]
  })

/** The planned columns of the answer, the order rules over them, and the reader's own rule. */
const plannedSort = (
  model: ReadModelQuery,
  columns: ReadonlySet<string>,
  asked: PlannedReadModelSort | undefined
): readonly PlannedReadModelSort[] => {
  if (asked !== undefined) return [asked]
  return (model.sort ?? [])
    .filter((rule) => columns.has(rule.field))
    .map((rule) => ({ column: rule.field, direction: rule.direction ?? 'asc' }))
}

/** What one read of `model` reads, planned for its reader. */
export interface PlanInput {
  readonly app: App
  readonly model: ReadModelQuery
  readonly base: Table
  readonly access: ReadonlyMap<string, TableAccess | undefined>
  readonly baseAccess: TableAccess
  readonly reader: ReadModelReader
  readonly params: ReadonlyMap<string, ReadModelParamValue>
  readonly page: { readonly limit: number; readonly offset: number }
  readonly sort: PlannedReadModelSort | undefined
}

/**
 * The plan's columns an order may name: every column of the answer but an
 * include's, which holds a list or an object rather than a value to rank by.
 */
export const plannedColumns = (plan: Omit<ReadModelQueryPlan, 'sort'>): ReadonlySet<string> =>
  new Set([
    ...plan.groups.map((group) => group.field),
    ...plan.fields,
    ...plan.computed.map((computed) => computed.name),
    ...plan.metrics.map((metric) => metric.name),
  ])

/** Plan one read of a `query` read model for its reader. */
export const planQueryReadModel = (
  input: PlanInput
): Effect.Effect<
  ReadModelQueryPlan,
  TableReadError,
  TableRepository | DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { app, model, base, baseAccess, reader, params } = input
    const { readable } = baseAccess
    const operatorZone = parseSovriumTimezone(yield* ProcessEnv).zoneId
    const groups = (model.groupBy ?? []).map((group) => {
      if (typeof group === 'string') return { field: groupColumnOf(group) }
      const zone = bucketZoneOf(app, base, group.field, operatorZone)
      return { field: group.field, bucket: group.bucket, ...(zone === undefined ? {} : { zone }) }
    })
    const computed = (model.computed ?? []).filter((column) => {
      const reads = computedFormulaReads(column.formula, base)
      return 'reads' in reads && reads.reads.every(readable)
    })
    const declared = conditionsFilter(model.where ?? [], params, reader)
    const conditions = yield* readerConditions(app, base.name, declared, reader)
    const fields = (model.fields ?? []).filter(readable)
    const unbucketed = groups.flatMap((group) => ('bucket' in group ? [] : [group.field]))
    const unsorted = {
      ...plannedLinks(app, base, [...fields, ...unbucketed], input),
      table: base.name,
      rows: andFilters(baseAccess.rows, conditions),
      fields,
      groups,
      computed,
      baseFields: base.fields.map((field) => ({ name: field.name, type: field.type })),
      includes: yield* plannedIncludes(app, model, base, input),
      metrics: readableMetrics(model.metrics, baseAccess),
      limit: input.page.limit,
      offset: input.page.offset,
      cap: model.limit,
    }
    return { ...unsorted, sort: plannedSort(model, plannedColumns(unsorted), input.sort) }
  }).pipe(
    Effect.withSpan('tables.plan-query-read-model', {
      attributes: { 'read-model.name': input.model.name },
    })
  )
