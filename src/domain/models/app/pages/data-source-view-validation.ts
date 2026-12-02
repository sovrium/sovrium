/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Cross-config validation of `dataSource.view` — a page component reading
 * through one of its table's declared views.
 *
 * `view` sits on the SHARED data source schema, so every data-bound component
 * type decodes it, while only the components that read a table's records —
 * `table`, `kanban`, `calendar`, `gallery`, `list`, `chart`, `kpi`, `map`,
 * `tree` — and a page's own `dataSource` read through it. Every refusal below
 * binds the page's binding as it binds a component's. Six refusals follow, each because the alternative is a binding
 * that silently serves more (or other) than its author meant:
 *
 *  - a view that the bound table does not declare, by id or by name — the
 *    component would fall back to nothing an author wrote;
 *  - `view` beside a system read endpoint — a system source has no table, so it
 *    has no views (the decode already refuses the key on that variant; this
 *    keeps the refusal if the variant ever widens);
 *  - `view` on any other component — a form writes, and an ignored `view` would
 *    serve the whole table to a reader the author meant to narrow;
 *  - `filter`, `sort` or `fields` beside `view` — the view owns those, and two
 *    sources of truth for one rule means one of them silently loses. The
 *    message names the view the condition belongs on;
 *  - a view written as a query — it is never served as records, so the
 *    binding would draw nothing its author meant;
 *  - a page's own `mode: single` binding whose `param` names a field the view
 *    leaves out — no address could ever name a record through it. On a
 *    component the same binding is only warned about
 *    ({@link collectViewParamWarnings}), and refused from 0.49.0.
 *
 * A binding whose TABLE does not resolve is left to the table-name rule, which
 * already names it; a `$param.<name>` table is resolved per request and cannot
 * be checked here. Runs inside `decodeAppConfigObject`, so `validate`, `start`
 * and `build` reach the same verdict.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { queryViewReadRefusal } from '@/domain/models/app/tables/views/query-view-validation'
import { findDeclaredView, isQueryView } from '@/domain/models/app/tables/views/view-read-service'

/** The component types that read a table's records, and so may read them through a view. */
const VIEW_READER_TYPES: ReadonlySet<string> = new Set([
  'table',
  'kanban',
  'event-calendar',
  'gallery',
  'carousel',
  'list',
  'chart',
  'kpi',
  'map',
  'tree',
])

/** The path of a page's own node, whose `dataSource` binds the record the page shows. */
const PAGE_PATH = /^pages\[\d+\]$/

/** What a view decides for every component bound to it, refused beside `view`. */
const VIEW_OWNED_KEYS = ['filter', 'sort', 'fields'] as const

interface DeclaredView {
  readonly id: string | number
  readonly name: string
  readonly query?: unknown
  readonly fields?: unknown
}

/** One declared table: its views, and the names of its own fields. */
interface DeclaredTable {
  readonly views: readonly DeclaredView[]
  readonly fields: ReadonlySet<string>
}

const namesOf = (fields: unknown): ReadonlySet<string> =>
  new Set(
    Array.isArray(fields)
      ? fields.flatMap((field: unknown) =>
          isRecord(field) && typeof field['name'] === 'string' ? [field['name']] : []
        )
      : []
  )

/** Each declared table name, with the views and the fields it declares. */
const collectDeclaredTables = (config: unknown): ReadonlyMap<string, DeclaredTable> => {
  const tables = isRecord(config) ? config['tables'] : undefined
  if (!Array.isArray(tables)) return new Map()
  return new Map(
    tables.flatMap((table: unknown) => {
      if (!isRecord(table) || typeof table['name'] !== 'string') return []
      const views = Array.isArray(table['views'])
        ? table['views'].filter(
            (view: unknown): view is DeclaredView =>
              isRecord(view) &&
              (typeof view['id'] === 'string' || typeof view['id'] === 'number') &&
              typeof view['name'] === 'string'
          )
        : []
      return [[table['name'], { views, fields: namesOf(table['fields']) }] as const]
    })
  )
}

/** One `dataSource.view` found in the config, and where. */
interface ViewBinding {
  readonly surface: string
  readonly type: string | undefined
  /** A page's own `dataSource` (`pages[N]`), which reads its record through the view. */
  readonly page: boolean
  readonly source: Readonly<Record<string, unknown>>
  readonly view: string
}

/**
 * The view bindings ONE node carries: its own `dataSource`, and the one inside
 * its `props` bag when it declares a `type` (several shipped grids nest their
 * whole config there). The bag is then skipped by the walk, so one binding is
 * reported once.
 */
const bindingsOn = (
  node: Readonly<Record<string, unknown>>,
  path: string
): readonly ViewBinding[] => {
  const type = typeof node['type'] === 'string' ? node['type'] : undefined
  const surface = type ?? path
  const props = type !== undefined && isRecord(node['props']) ? node['props'] : undefined
  return [node['dataSource'], props?.['dataSource']].flatMap((source) =>
    isRecord(source) && typeof source['view'] === 'string'
      ? [{ surface, type, page: PAGE_PATH.test(path), source, view: source['view'] }]
      : []
  )
}

const collectViewBindings = (
  node: unknown,
  path: string,
  parentTyped: boolean
): readonly ViewBinding[] => {
  if (Array.isArray(node)) {
    return node.flatMap((element, index) =>
      collectViewBindings(element, `${path}[${index}]`, false)
    )
  }
  if (!isRecord(node)) return []
  const typed = typeof node['type'] === 'string'
  return [
    ...(parentTyped && path.endsWith('.props') ? [] : bindingsOn(node, path)),
    ...Object.entries(node).flatMap(([key, value]) =>
      collectViewBindings(value, path === '' ? key : `${path}.${key}`, typed)
    ),
  ]
}

/** The refusal for one binding, or `undefined` when it resolves. */
const checkBinding = (
  binding: ViewBinding,
  declared: ReadonlyMap<string, DeclaredTable>
): string | undefined => {
  const at = `${binding.surface}.dataSource.view`
  if (binding.source['system'] !== undefined) {
    return `${at}: a system read endpoint has no table, so it has no views — remove \`view\` or bind a table`
  }
  const reads = binding.type === undefined ? binding.page : VIEW_READER_TYPES.has(binding.type)
  if (!reads) {
    return `${at}: only a component that reads records (table, kanban, calendar, gallery, list, chart, kpi, map, tree) reads through a view — remove \`view\` from this ${binding.type ?? 'binding'}`
  }
  const repeated = VIEW_OWNED_KEYS.find((key) => binding.source[key] !== undefined)
  if (repeated !== undefined) {
    return `${binding.surface}.dataSource.${repeated}: the view '${binding.view}' owns the ${repeated} of every component bound to it — declare it on the view '${binding.view}' instead, or bind the table directly without \`view\``
  }
  return tableViewRefusal(at, binding, declared)
}

/**
 * The refusal of the view a binding names on its table: not declared there, or
 * written as a query, which is never served as records. `undefined` when it
 * resolves, or when the table is not one this rule can check.
 */
const tableViewRefusal = (
  at: string,
  binding: ViewBinding,
  declared: ReadonlyMap<string, DeclaredTable>
): string | undefined => {
  const { table } = binding.source
  const views = typeof table === 'string' ? declared.get(table)?.views : undefined
  if (typeof table !== 'string' || views === undefined) return undefined
  const found = findDeclaredView(views, binding.view)
  if (found !== undefined) {
    return isQueryView(found) ? queryViewReadRefusal(at, found.id, table) : undefined
  }
  const available =
    views
      .filter((view) => !isQueryView(view))
      .map((view) => String(view.id))
      .join(', ') || '(none)'
  return `${at}: View '${binding.view}' not found on table '${table}'. Available: ${available}`
}

/**
 * The sentence for a `mode: single` binding whose `param` names one of its
 * table's fields that the view leaves out: no address can name a record
 * through the view, since its route cannot be asked about that field.
 * `undefined` when the param names no field (the record id answers it), the
 * view serves every field, or it serves this one.
 */
const paramLeftOutSentence = (
  binding: ViewBinding,
  declared: ReadonlyMap<string, DeclaredTable>
): string | undefined => {
  const { table, param, mode } = binding.source
  if (mode !== 'single' || typeof param !== 'string' || typeof table !== 'string') return undefined
  const declaredTable = declared.get(table)
  if (declaredTable === undefined || !declaredTable.fields.has(param)) return undefined
  const served = findDeclaredView(declaredTable.views, binding.view)?.fields
  if (!Array.isArray(served) || served.length === 0 || served.includes(param)) return undefined
  return `${binding.surface}.dataSource.param: the view '${binding.view}' leaves out '${param}', so no address can name a record through it. Add '${param}' to the view's fields, or address the record by its id.`
}

/**
 * Report every `dataSource.view` that names no declared view, or sits where no
 * view can be read, and a page's own binding addressing its record by a field
 * its view leaves out.
 */
export function validateDataSourceViewReferences(config: unknown): readonly string[] {
  const declared = collectDeclaredTables(config)
  return collectViewBindings(config, '', false).flatMap((binding) => {
    const refusal =
      checkBinding(binding, declared) ??
      (binding.page ? paramLeftOutSentence(binding, declared) : undefined)
    return refusal === undefined ? [] : [refusal]
  })
}

/** A component's `mode: single` binding addressing its record by a field its view leaves out. */
export interface ViewParamWarning {
  readonly message: string
}

/**
 * Warn for every component (not a page's own binding, which is refused) whose
 * `mode: single` binding addresses its record by a field its view leaves out.
 * It still loads, and finds no record; it is refused from 0.49.0.
 */
export function collectViewParamWarnings(config: unknown): readonly ViewParamWarning[] {
  const declared = collectDeclaredTables(config)
  return collectViewBindings(config, '', false).flatMap((binding) => {
    if (binding.page || checkBinding(binding, declared) !== undefined) return []
    const sentence = paramLeftOutSentence(binding, declared)
    return sentence === undefined
      ? []
      : [{ message: `${sentence} This combination will be refused from 0.49.0.` }]
  })
}
