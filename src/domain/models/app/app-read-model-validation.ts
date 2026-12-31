/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  computedFormulaReads,
  currentUserPathOf,
  includeColumnOf,
  paramNameOf,
  queryOutputColumns,
  readModelLinkOf,
  READ_MODEL_CURRENT_USER_PATHS,
  RESERVED_READ_MODEL_PARAMS,
  tableOfApp,
} from './app-read-model-service'
import { minMaxKindOf } from './tables/min-max-order-service'
import type { ReadModel, ReadModelCode, ReadModelQuery } from './read-models'
import type { App, Table } from '@/domain/models/app'

/**
 * What a read model may declare against the app, checked when the config is
 * read (`sovrium validate` and boot alike), each refusal naming the read model
 * and what it named: a table, field, link or param that does not exist, a
 * reserved param name, a figure over a field it cannot compute, fields beside
 * figures without a grouping, two columns of one name, a computed column that
 * reads something other than its record, a code read model reading a table
 * the app does not declare, or a name an automation already has (a code read
 * model's failed runs are listed under its name, beside the automations').
 *
 * The schema holds the shapes; this holds every cross-reference, so the runner
 * meets only declarations it can compile.
 */

type Condition = NonNullable<ReadModelQuery['where']>[number]
type Metric = NonNullable<ReadModelQuery['metrics']>[number]

/** The figures that only a number answers. */
const NUMBER_OPS: ReadonlySet<string> = new Set(['sum', 'avg', 'p50', 'p75', 'p90', 'p95', 'p99'])

const fieldNamesOf = (table: Table): ReadonlySet<string> =>
  new Set(table.fields.map((field) => field.name))

/** The operators whose value is a list or a range, written in the config. */
const LIST_OPERATORS: ReadonlySet<string> = new Set(['between', 'in'])

/** A `between` or an `in` given a param or the reader: one value where a list is written. */
const listRefusal = (condition: Condition): readonly string[] => {
  const { value } = condition
  const given = paramNameOf(value) !== undefined || currentUserPathOf(value) !== undefined
  return LIST_OPERATORS.has(condition.operator) && given
    ? [
        `'${condition.operator}' on '${condition.field}' takes a list written in the config, not ${String(value)}; for a range given at read time, write two conditions, gte and lte, each with its own param.`,
      ]
    : []
}

/** The refusals of conditions over `table`'s fields, the params they read and their `$currentUser`. */
const conditionRefusals = (
  conditions: readonly Condition[],
  table: Table,
  params: ReadonlySet<string>
): readonly string[] =>
  conditions.flatMap((condition) => {
    const fieldRefusal = fieldNamesOf(table).has(condition.field)
      ? []
      : [
          `its condition reads field '${condition.field}', which table '${table.name}' does not declare`,
        ]
    const param = paramNameOf(condition.value)
    const paramRefusal =
      param === undefined || params.has(param)
        ? []
        : [`its condition reads param '${param}', which it does not declare`]
    const path = currentUserPathOf(condition.value)
    const userRefusal =
      path === undefined || READ_MODEL_CURRENT_USER_PATHS.has(path)
        ? []
        : [`its condition reads $currentUser.${path}; a read model reads $currentUser.id or .role`]
    return [...fieldRefusal, ...paramRefusal, ...userRefusal, ...listRefusal(condition)]
  })

/** The refusals of figures over `table`: an op without its field, a missing field, text summed. */
const metricRefusals = (app: App, metrics: readonly Metric[], table: Table): readonly string[] =>
  metrics.flatMap((metric) => {
    if (metric.field === undefined) {
      return metric.op === 'count'
        ? []
        : [`its metric '${metric.name}' needs a field for ${metric.op}`]
    }
    if (!fieldNamesOf(table).has(metric.field)) {
      return [
        `its metric '${metric.name}' reads field '${metric.field}', which table '${table.name}' does not declare`,
      ]
    }
    const kind = minMaxKindOf(app, table.name, metric.field)
    if (NUMBER_OPS.has(metric.op) && kind !== 'number') {
      return [
        `its metric '${metric.name}' computes ${metric.op} over '${metric.field}', which holds no number`,
      ]
    }
    return kind === 'refused'
      ? [
          `its metric '${metric.name}' computes ${metric.op} over '${metric.field}', which has no order`,
        ]
      : []
  })

/** The refusals of the includes: the link, and the linked fields, figures and conditions. */
const includeRefusals = (app: App, model: ReadModelQuery, base: Table): readonly string[] =>
  (model.include ?? []).flatMap((include) => {
    const link = readModelLinkOf(app, base, include.field)
    if (typeof link === 'string') return [`its include ${link}`]
    const related = link.relatedTable
    const shape =
      (include.fields === undefined) === (include.metrics === undefined)
        ? [`its include '${include.field}' answers either fields or metrics`]
        : []
    const fields = (include.fields ?? [])
      .filter((field) => !fieldNamesOf(related).has(field))
      .map(
        (field) =>
          `its include '${include.field}' reads field '${field}', which table '${related.name}' does not declare`
      )
    return [
      ...shape,
      ...fields,
      ...metricRefusals(app, include.metrics ?? [], related),
      ...conditionRefusals(include.where ?? [], related, new Set()),
    ]
  })

/** The refusals of the groupings: a field that exists, and a period only on a date. */
const groupRefusals = (app: App, model: ReadModelQuery, base: Table): readonly string[] =>
  (model.groupBy ?? []).flatMap((group) => {
    const field = typeof group === 'string' ? group : group.field
    if (!fieldNamesOf(base).has(field)) {
      return [`its groupBy reads field '${field}', which table '${base.name}' does not declare`]
    }
    const kind = minMaxKindOf(app, base.name, field)
    return typeof group !== 'string' && kind !== 'date' && kind !== 'date-time'
      ? [`its groupBy cuts '${field}' by ${group.bucket}, which holds no date`]
      : []
  })

/** The refusals of what an answer of groups or totals cannot also hold. */
const aggregateShapeRefusals = (model: ReadModelQuery): readonly string[] => {
  const grouped = model.groupBy !== undefined
  const aggregate = grouped || model.metrics !== undefined
  return [
    ...(!grouped && model.fields !== undefined && model.metrics !== undefined
      ? [
          'it answers fields beside metrics without a groupBy; group them, or answer one or the other',
        ]
      : []),
    ...(aggregate && model.computed !== undefined
      ? ['its computed columns are per record, so it cannot also answer groups or metrics']
      : []),
    ...(aggregate && model.include !== undefined
      ? ['its includes are per record, so it cannot also answer groups or metrics']
      : []),
  ]
}

/**
 * The refusals of the answer's columns: twins, `id`, and a sort over no
 * column, or over an include, whose column holds linked records, not a value.
 */
const columnRefusals = (model: ReadModelQuery): readonly string[] => {
  const columns = queryOutputColumns(model)
  const twins = [...new Set(columns.filter((column, index) => columns.indexOf(column) !== index))]
  const included = new Set((model.include ?? []).map(includeColumnOf))
  const sortable = new Set(columns.filter((column) => !included.has(column)))
  return [
    ...twins.map((column) => `it answers two columns named '${column}'`),
    ...(columns.includes('id') ? ["it names a column 'id', which is the record's own"] : []),
    ...(model.sort ?? [])
      .filter((rule) => !sortable.has(rule.field))
      .map((rule) =>
        included.has(rule.field)
          ? `it sorts by '${rule.field}', an include, which holds linked records rather than a value`
          : `it sorts by '${rule.field}', which is not a column of its answer`
      ),
  ]
}

/** The refusals of the answer's shape. */
const shapeRefusals = (model: ReadModelQuery): readonly string[] => [
  ...aggregateShapeRefusals(model),
  ...columnRefusals(model),
]

/** The refusals of its params: reserved names and twins. */
const paramRefusals = (model: ReadModel): readonly string[] => {
  const names = (model.params ?? []).map((param) => param.name)
  return [
    ...names
      .filter((name) => RESERVED_READ_MODEL_PARAMS.has(name))
      .map((name) => `its param '${name}' takes a name the API reserves (limit, offset, sort)`),
    ...[...new Set(names.filter((name, index) => names.indexOf(name) !== index))].map(
      (name) => `it declares param '${name}' twice`
    ),
  ]
}

/** Every refusal of one `query` read model. */
const queryRefusals = (app: App, model: ReadModelQuery): readonly string[] => {
  const base = tableOfApp(app, model.table)
  if (base === undefined) return [`it reads table '${model.table}', which the app does not declare`]
  const params = new Set((model.params ?? []).map((param) => param.name))
  const fields = (model.fields ?? [])
    .filter((field) => !fieldNamesOf(base).has(field))
    .map((field) => `it reads field '${field}', which table '${base.name}' does not declare`)
  const computed = (model.computed ?? []).flatMap((column) => {
    const reads = computedFormulaReads(column.formula, base)
    return 'refusal' in reads
      ? [`its computed column '${column.name}' is refused: ${reads.refusal}`]
      : []
  })
  return [
    ...fields,
    ...includeRefusals(app, model, base),
    ...computed,
    ...conditionRefusals(model.where ?? [], base, params),
    ...groupRefusals(app, model, base),
    ...metricRefusals(app, model.metrics ?? [], base),
    ...shapeRefusals(model),
  ]
}

/** Every refusal of one `code` read model: a table its `reads` names that the app does not declare. */
const codeRefusals = (app: App, model: ReadModelCode): readonly string[] =>
  model.reads
    .filter((table) => tableOfApp(app, table) === undefined)
    .map((table) => `its reads name table '${table}', which the app does not declare`)

/** Every refusal of one read model, of either kind. */
const readModelRefusals = (
  app: App,
  model: ReadModel,
  automations: ReadonlySet<string>
): readonly string[] => [
  ...(automations.has(model.name) ? ['an automation has the same name; rename one of them'] : []),
  ...paramRefusals(model),
  ...(model.kind === 'query' ? queryRefusals(app, model) : codeRefusals(app, model)),
]

/** Every refusal of the app's read models, each naming its read model. Pure. */
export const validateReadModels = (app: App): readonly string[] => {
  const automations = new Set((app.automations ?? []).map((automation) => automation.name))
  return (app.readModels ?? []).flatMap((model) =>
    readModelRefusals(app, model, automations).map(
      (refusal) => `Read model '${model.name}': ${refusal}`
    )
  )
}
