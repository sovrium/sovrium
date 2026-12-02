/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A list's `listDisplay.itemTemplate.body` names the field drawn whole under
 * each row. A body naming a field its table does not declare would draw
 * nothing on every row with no word, so it is refused wherever a config is
 * read (`validate`, `start` and `build` alike), naming the page, the field and
 * the table.
 *
 * Only a body of the form `$record.<field>` over a declared table is judged: a
 * table that does not resolve is the table-name rule's verdict, and a
 * `$param.` table is resolved per request. Pure: no I/O, no schema import.
 */

import { objectNodes } from '@/domain/kernel/config-parsing/config-node-walk'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

type RawRecord = Readonly<Record<string, unknown>>

/** The field a body reads: `notes` for `$record.notes`, `undefined` for any other form. */
export const listBodyField = (body: unknown): string | undefined => {
  if (typeof body !== 'string') return undefined
  const match = /^\$record\.([A-Za-z_][\w]*)$/.exec(body.trim())
  return match?.[1]
}

/** Each declared table name, with the names of its fields. */
const declaredFields = (config: unknown): ReadonlyMap<string, ReadonlySet<string>> => {
  const tables = isRecord(config) && Array.isArray(config['tables']) ? config['tables'] : []
  return new Map(
    tables.flatMap((table: unknown) => {
      if (!isRecord(table) || typeof table['name'] !== 'string') return []
      const fields = Array.isArray(table['fields']) ? table['fields'] : []
      const names = fields.flatMap((field: unknown) =>
        isRecord(field) && typeof field['name'] === 'string' ? [field['name']] : []
      )
      return [[table['name'], new Set(names)] as const]
    })
  )
}

/** Key `key` of `value` when `value` is an object. */
const keyOf = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined)

/** The refusal for one list of `page`, or `undefined` when its body resolves. */
const checkList = (
  page: string,
  list: RawRecord,
  tables: ReadonlyMap<string, ReadonlySet<string>>
): string | undefined => {
  const field = listBodyField(keyOf(keyOf(list['listDisplay'], 'itemTemplate'), 'body'))
  const table = keyOf(list['dataSource'], 'table')
  if (field === undefined || typeof table !== 'string') return undefined
  const fields = tables.get(table)
  if (fields === undefined || fields.has(field)) return undefined
  return `Page "${page}": a list's body reads "${field}", which table "${table}" does not declare`
}

/**
 * Refuse every list whose body reads a field its table does not declare.
 *
 * @returns one message per offending list, empty otherwise
 */
export function validateListBodyFields(config: unknown): readonly string[] {
  const pages = isRecord(config) && Array.isArray(config['pages']) ? config['pages'] : []
  const tables = declaredFields(config)
  return pages.flatMap((page: unknown) => {
    if (!isRecord(page)) return []
    const name = typeof page['name'] === 'string' ? page['name'] : String(page['path'] ?? '')
    return objectNodes(page['components'])
      .filter((node) => node['type'] === 'list')
      .flatMap((list) => {
        const refusal = checkList(name, list, tables)
        return refusal === undefined ? [] : [refusal]
      })
  })
}

/** `name` for a whole-value template input `$name`, else `undefined`. */
const inputName = (value: unknown): string | undefined =>
  typeof value === 'string' ? /^\$([A-Za-z_]\w*)$/.exec(value)?.[1] : undefined

/** One list's body: its field and its table, either one possibly a template input. */
interface ListBodyDeclaration {
  readonly table: unknown
  readonly body: unknown
}

/** Every list node under `value` that declares a body, as written. */
const bodiesUnder = (value: unknown): readonly ListBodyDeclaration[] =>
  objectNodes(value).flatMap((node) => {
    const body = keyOf(keyOf(node['listDisplay'], 'itemTemplate'), 'body')
    return node['type'] === 'list' && body !== undefined
      ? [{ table: keyOf(node['dataSource'], 'table'), body }]
      : []
  })

/** The values a placement gives its template's inputs (`vars`, or `variables`). */
const placementVars = (placement: RawRecord): RawRecord => {
  const vars = placement['vars'] ?? placement['variables']
  return isRecord(vars) ? vars : {}
}

/**
 * `value` as each placement of its template writes it: itself when it is no
 * input; the placements' values for an input; `undefined` in the list when a
 * placement gives it no literal (an outer template's input, say), or when the
 * template is placed nowhere the walk can see.
 */
const resolvedThrough = (
  value: unknown,
  placements: readonly RawRecord[]
): readonly (string | undefined)[] => {
  const name = inputName(value)
  if (name === undefined) return [typeof value === 'string' ? value : undefined]
  if (placements.length === 0) return [undefined]
  return placements.map((placement) => {
    const given = placementVars(placement)[name]
    return typeof given === 'string' && inputName(given) === undefined ? given : undefined
  })
}

/**
 * Every field a list draws as its rows' body, per table, for the whole config:
 * the lists of its pages, and of its reusable components (`components`)
 * wherever they are placed (`{ $ref }` or `{ component }`, with `vars`).
 *
 * A template list whose table (or body) is an input is resolved against each
 * placement's values. When a placement gives no literal value, or the
 * template is placed nowhere the config shows, the body field is declared for
 * every table that declares a field of that name: a records read only ever
 * prepares a field its reader already reads whole, so the wider set reveals
 * nothing. Computed once per config by whoever holds it (the records read's
 * middleware builds it when the routes are built).
 */
export function declaredListBodies(config: unknown): ReadonlyMap<string, ReadonlySet<string>> {
  const tables = declaredFields(config)
  const pages = isRecord(config) && Array.isArray(config['pages']) ? config['pages'] : []
  const templates = (
    isRecord(config) && Array.isArray(config['components']) ? config['components'] : []
  ).filter(isRecord)
  const everyNode = objectNodes([pages, templates])
  const placementsOf = (name: unknown): readonly RawRecord[] =>
    everyNode.filter((node) => node['$ref'] === name || node['component'] === name)
  const pairs = [
    ...bodiesUnder(pages).map((list) => ({ list, placements: [] as readonly RawRecord[] })),
    ...templates.flatMap((template) =>
      bodiesUnder(template).map((list) => ({ list, placements: placementsOf(template['name']) }))
    ),
  ].flatMap(({ list, placements }) => {
    const bodies = resolvedThrough(list.body, placements).map(listBodyField)
    // A table read per request (`$param.table`) is known only then: read as any table.
    const named = resolvedThrough(list.table, placements).map((table) =>
      table?.startsWith('$') === true ? undefined : table
    )
    return bodies.flatMap((field) => {
      if (field === undefined) return []
      const known = named.filter((table): table is string => table !== undefined)
      const wide = named.some((table) => table === undefined)
      const reach = wide
        ? [...tables].flatMap(([table, fields]) => (fields.has(field) ? [table] : []))
        : []
      return [...known, ...reach].map((table) => [table, field] as const)
    })
  })
  return new Map(
    [...new Set(pairs.map(([table]) => table))].map((table) => [
      table,
      new Set(pairs.flatMap(([named, field]) => (named === table ? [field] : []))),
    ])
  )
}
