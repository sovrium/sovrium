/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isOutsideTable } from './source-service'
import type { App } from '../app'

/**
 * The roads to a table whose rows live in an outside database that this version
 * does not serve, refused at validate, each naming the road and the table.
 *
 * An outside table is served where a person reads or edits records: the records
 * API, and the page components that list or show a table's records (a `table`,
 * a `list`, a component bound to one record). Every other road naming one is
 * refused: an automation step of any kind, a webhook keyed by a table, a form
 * adding to it or offering its rows, `aiAccess` on it, an agent's tools or
 * knowledge, an app action, a page collection, a page component of any
 * other kind reading it (a chart, a KPI, a calendar, a board, an aggregate),
 * and a read model of either kind (its base table, an include's linked table,
 * a code read model's `reads`).
 * A road that names its table only when it runs is refused then, by the step or
 * the tool, never with the outside database's words.
 *
 * Runs over the decoded config. Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** The page component types that list or show records, which serve an outside table. */
const SERVING_COMPONENTS: ReadonlySet<string> = new Set(['table', 'list'])

/** The keys a declaration names a table under. */
const TABLE_KEYS: ReadonlySet<string> = new Set(['table', 'tables', 'names', 'relatedTable'])

const recordsOf = (value: unknown): readonly RawRecord[] =>
  Array.isArray(value) ? value.filter(isRecord) : []

const nameOf = (node: RawRecord, fallback = '(unnamed)'): string =>
  typeof node['name'] === 'string' ? node['name'] : fallback

/** The sentence every road earns. */
const refusal = (road: string, table: string): string =>
  `${road} names table '${table}', whose rows live in an outside database: this version serves it through the records API and the page components that list or show records.`

/** Every outside table a value names under a table key, at any depth. */
const tablesNamed = (value: unknown, outside: ReadonlySet<string>, key = ''): readonly string[] => {
  if (typeof value === 'string') return TABLE_KEYS.has(key) && outside.has(value) ? [value] : []
  if (Array.isArray(value)) return value.flatMap((item) => tablesNamed(item, outside, key))
  if (!isRecord(value)) return []
  return Object.entries(value).flatMap(([child, nested]) =>
    tablesNamed(nested, outside, TABLE_KEYS.has(key) && child !== 'name' ? key : child)
  )
}

/** Every outside table a value names anywhere, as any string. */
const tablesMentioned = (value: unknown, outside: ReadonlySet<string>): readonly string[] => {
  if (typeof value === 'string') return outside.has(value) ? [value] : []
  if (Array.isArray(value)) return value.flatMap((item) => tablesMentioned(item, outside))
  if (!isRecord(value)) return []
  return Object.values(value).flatMap((nested) => tablesMentioned(nested, outside))
}

/** Each distinct table once, in order. */
const once = (tables: readonly string[]): readonly string[] => [...new Set(tables)]

/** Every step under `value`, inside loops and branches too. */
const stepsOf = (value: unknown): readonly RawRecord[] => {
  if (Array.isArray(value)) return value.flatMap(stepsOf)
  if (!isRecord(value)) return []
  const props = isRecord(value['props']) ? value['props'] : {}
  const nested = [value['actions'], value['paths'], props['actions'], props['paths']].flatMap(
    stepsOf
  )
  return [value, ...nested]
}

/** A step's own declaration, its nested steps left to their own refusal. */
const ownPropsOf = (step: RawRecord): RawRecord => {
  const props = isRecord(step['props']) ? step['props'] : {}
  const { actions: _actions, paths: _paths, ...own } = props
  return own
}

const automationRoads = (app: RawRecord, outside: ReadonlySet<string>): readonly string[] =>
  recordsOf(app['automations']).flatMap((automation) => {
    const steps = stepsOf(automation['actions']).flatMap((step) =>
      once(tablesNamed(ownPropsOf(step), outside)).map((table) =>
        refusal(`Step '${nameOf(step)}' of automation '${nameOf(automation)}'`, table)
      )
    )
    const triggers = [automation['trigger'], ...recordsOf(automation['triggers'])]
      .filter(isRecord)
      .flatMap((trigger) =>
        isRecord(trigger['auth']) ? tablesNamed(trigger['auth'], outside) : []
      )
      .map((table) => refusal(`The webhook of automation '${nameOf(automation)}'`, table))
    return [...steps, ...triggers]
  })

/** One section of the app whose entries are each a road, named by `road`. */
interface Section {
  readonly key: string
  readonly road: (node: RawRecord) => string
  readonly named: (node: RawRecord) => readonly string[]
}

const sectionRoads = (app: RawRecord, section: Section): readonly string[] =>
  recordsOf(app[section.key]).flatMap((node) =>
    once(section.named(node)).map((table) => refusal(section.road(node), table))
  )

/** The tables a page component reads, when it is not a kind that serves an outside table. */
const componentReads = (node: RawRecord, outside: ReadonlySet<string>): readonly string[] => {
  const source = isRecord(node['dataSource']) ? node['dataSource'] : undefined
  const serves =
    SERVING_COMPONENTS.has(String(node['type'])) ||
    (source !== undefined && source['mode'] === 'single')
  if (serves) return []
  const { children: _children, components: _components, ...own } = node
  return once(tablesNamed(own, outside))
}

/** Every component under `value`, each with its own declaration. */
const componentsOf = (value: unknown): readonly RawRecord[] => {
  if (Array.isArray(value)) return value.flatMap(componentsOf)
  if (!isRecord(value)) return []
  const nested = Object.values(value).flatMap(componentsOf)
  return typeof value['type'] === 'string' ? [value, ...nested] : nested
}

const pageRoads = (app: RawRecord, outside: ReadonlySet<string>): readonly string[] =>
  recordsOf(app['pages']).flatMap((page) => {
    const collection = isRecord(page['collection']) ? page['collection'] : {}
    const collected = once(tablesNamed(collection, outside)).map((table) =>
      refusal(`The collection of page '${nameOf(page)}'`, table)
    )
    const components = componentsOf([page['components'], page['sections']]).flatMap((node) =>
      componentReads(node, outside).map((table) =>
        refusal(`Component '${String(node['type'])}' of page '${nameOf(page)}'`, table)
      )
    )
    return [...collected, ...components]
  })

const aiAccessRoads = (app: App): readonly string[] =>
  (app.tables ?? [])
    .filter(isOutsideTable)
    .filter((table) => {
      const access = (table as RawRecord)['aiAccess']
      return isRecord(access)
    })
    .map((table) => refusal('aiAccess', table.name))

/** The table a relationship field of `table` links to, or `undefined`. */
const linkedTableOf = (app: App, tableName: unknown, fieldName: unknown): string | undefined => {
  const table = (app.tables ?? []).find((candidate) => candidate.name === tableName)
  const field = table?.fields.find((candidate) => candidate.name === fieldName) as
    RawRecord | undefined
  return field?.['type'] === 'relationship' && typeof field['relatedTable'] === 'string'
    ? field['relatedTable']
    : undefined
}

/** The tables a read model reads: a query's base table and included tables, a code read model's `reads`. */
const readModelTables = (app: App, model: RawRecord): readonly string[] => {
  if (model['kind'] === 'code') {
    return Array.isArray(model['reads'])
      ? model['reads'].filter((t): t is string => typeof t === 'string')
      : []
  }
  const included = recordsOf(model['include']).flatMap((include) => {
    const linked = linkedTableOf(app, model['table'], include['field'])
    return linked === undefined ? [] : [linked]
  })
  return typeof model['table'] === 'string' ? [model['table'], ...included] : included
}

/**
 * A read model naming an outside table, of either kind: its answer is meant
 * to be cached by the read set, which never caches an outside source, and it
 * is neither the records API nor a component that lists records.
 */
const readModelRoads = (app: App, outside: ReadonlySet<string>): readonly string[] =>
  recordsOf((app as RawRecord)['readModels']).flatMap((model) =>
    once(readModelTables(app, model).filter((table) => outside.has(table))).map(
      (table) =>
        `Read model '${nameOf(model)}' reads table '${table}', whose rows live in an outside database: a read model reads the app's own tables.`
    )
  )

/**
 * Every road to an outside table this version does not serve, in the order:
 * automations, forms, aiAccess, agents, app actions, pages, read models. Empty for an app
 * that declares no outside table.
 */
export const validateOutsideTableRoads = (app: App): readonly string[] => {
  const outside = new Set((app.tables ?? []).filter(isOutsideTable).map((table) => table.name))
  if (outside.size === 0) return []
  const raw: RawRecord = app
  return [
    ...automationRoads(raw, outside),
    ...sectionRoads(raw, {
      key: 'forms',
      road: (form) => `Form '${nameOf(form)}'`,
      named: (form) => tablesNamed(form, outside),
    }),
    ...aiAccessRoads(app),
    ...sectionRoads(raw, {
      key: 'agents',
      road: (agent) => `Agent '${nameOf(agent)}'`,
      named: (agent) => tablesMentioned([agent['tools'], agent['knowledge']], outside),
    }),
    ...sectionRoads(raw, {
      key: 'actions',
      road: (action) => `Action '${nameOf(action)}'`,
      named: (action) => tablesNamed(action, outside),
    }),
    ...pageRoads(raw, outside),
    ...readModelRoads(app, outside),
  ]
}
