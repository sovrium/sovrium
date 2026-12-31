/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Decode rules for a field's distribution on a chart or a KPI, refused when the
 * config is read rather than by the read on every page load:
 *
 * - `chartAggregate.bins` cuts a NUMBER grouping field (the fields a `sum`
 *   takes), and is not combined with `interval` (a date is bucketed by
 *   calendar), `fillEmpty` (bins are always filled), `limit` or `order` (bins
 *   are ordered by value, and folding ranges into « Other » breaks the axis);
 * - `countDistinct` and `countEmpty` count the values of a field, so a
 *   `chartAggregate` or a `kpiAggregate` asking one names its `field`.
 *
 * A chart whose source table or grouping field is not declared is left to the
 * rules that name it. Runs over the RAW config at the shared decode boundary,
 * so boot, `sovrium validate` and a watch reload reach the same verdict. Pure.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { minMaxKindOf } from '@/domain/models/app/tables/min-max-order-service'

type RawRecord = Readonly<Record<string, unknown>>

interface TablesView {
  readonly tables?: readonly {
    readonly name: string
    readonly fields: readonly { readonly name: string; readonly type: string }[]
  }[]
}

/** The keys a cut by range cannot be combined with. */
const EXCLUSIVE_KEYS = ['interval', 'fillEmpty', 'limit', 'order'] as const

const VALUE_COUNTS: ReadonlySet<unknown> = new Set(['countDistinct', 'countEmpty'])

/** Every object at any depth. */
function collectNodes(node: unknown): readonly RawRecord[] {
  if (Array.isArray(node)) return node.flatMap(collectNodes)
  if (!isRecord(node)) return []
  return [node, ...Object.values(node).flatMap(collectNodes)]
}

/** The view of the declared tables `minMaxKindOf` reads, from the raw config. */
function tablesOf(config: RawRecord): TablesView {
  const tables = Array.isArray(config['tables']) ? config['tables'] : []
  return {
    tables: tables.filter(isRecord).map((table) => ({
      name: String(table['name']),
      fields: (Array.isArray(table['fields']) ? table['fields'] : [])
        .filter(isRecord)
        .map((field) => ({ name: String(field['name']), type: String(field['type']) })),
    })),
  }
}

/** The refusals of one chart's `bins`. */
function binsViolations(
  node: RawRecord,
  aggregate: RawRecord,
  tables: TablesView
): readonly string[] {
  if (aggregate['bins'] === undefined) return []
  const combined = EXCLUSIVE_KEYS.filter((key) => aggregate[key] !== undefined).map(
    (key) =>
      `chart: \`chartAggregate.bins\` cannot be combined with \`chartAggregate.${key}\`: bins are drawn in order of value, every range filled. Remove one of the two.`
  )
  const source = node['dataSource']
  const table = isRecord(source) ? source['table'] : undefined
  const { groupBy } = aggregate
  if (typeof table !== 'string' || typeof groupBy !== 'string') return combined
  const kind = minMaxKindOf(tables, table, groupBy)
  const numeric = kind === 'number' || kind === 'unknown'
  return numeric
    ? combined
    : [
        ...combined,
        `chart: \`chartAggregate.bins\` cuts a number field into ranges, and the groupBy field \`${groupBy}\` holds no number. Group by a number field, or remove bins.`,
      ]
}

/** The refusal of a value count with no field, under `key`, or `undefined`. */
function fieldlessCount(aggregate: unknown, key: string, type: string): string | undefined {
  if (!isRecord(aggregate) || !VALUE_COUNTS.has(aggregate['function'])) return undefined
  const { field } = aggregate
  if (typeof field === 'string' && field.trim() !== '') return undefined
  const fn = String(aggregate['function'])
  return `${type}: \`${key}.function: ${fn}\` counts the values of a field; name it in \`${key}.field\`.`
}

/**
 * The refusal of bins or a value count on a component bound to a view, or
 * `undefined`. A view-bound figure reads the view's records and reduces them in
 * the browser, which can neither cut a field into ranges nor count its values,
 * so it would draw nothing or a wrong figure: the author binds the table, with
 * a filter for the subset.
 */
function viewBoundDistribution(node: RawRecord, key: string, type: string): string | undefined {
  const source = node['dataSource']
  const aggregate = node[key]
  if (!isRecord(source) || typeof source['view'] !== 'string' || !isRecord(aggregate)) {
    return undefined
  }
  const asked =
    aggregate['bins'] === undefined
      ? VALUE_COUNTS.has(aggregate['function'])
        ? `\`${key}.function: ${String(aggregate['function'])}\``
        : undefined
      : `\`${key}.bins\``
  if (asked === undefined) return undefined
  const table = String(source['table'])
  return `${type}: ${asked} cannot read the view \`${String(source['view'])}\` of \`${table}\`: a view's records are reduced in the browser, which neither cuts ranges nor counts values. Bind the table \`${table}\`, with a \`dataSource.filter\` for the subset.`
}

/**
 * Refuse a chart whose bins the aggregate read cannot cut, a chart or a KPI
 * counting the values of no field, and either asking them over a view.
 *
 * @returns one message per offending rule, empty otherwise
 */
export function validateDistributionFigures(config: unknown): readonly string[] {
  if (!isRecord(config) || !Array.isArray(config['pages'])) return []
  const tables = tablesOf(config)
  return collectNodes(config['pages']).flatMap((node): readonly string[] => {
    if (node['type'] === 'kpi') {
      return [
        fieldlessCount(node['kpiAggregate'], 'kpiAggregate', 'kpi'),
        viewBoundDistribution(node, 'kpiAggregate', 'kpi'),
      ].filter((message): message is string => message !== undefined)
    }
    const aggregate = node['chartAggregate']
    if (node['type'] !== 'chart' || !isRecord(aggregate)) return []
    return [
      ...binsViolations(node, aggregate, tables),
      ...[
        fieldlessCount(aggregate, 'chartAggregate', 'chart'),
        viewBoundDistribution(node, 'chartAggregate', 'chart'),
      ].filter((message): message is string => message !== undefined),
    ]
  })
}
