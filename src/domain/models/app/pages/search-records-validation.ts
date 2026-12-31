/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/**
 * Cross-config validation of a `search-input` declaring `scope: records`.
 *
 * Such a box searches the records of the tables its `tables` names and lists
 * them grouped by table. Three things would leave it searching nothing, each
 * silently on the page, so each is refused when the config is read:
 *
 *  - it names no table (`tables` absent): the box would search nothing;
 *  - a name the app declares no table for: its group could never appear;
 *  - a table held in an outside database: it has no search index, so the
 *    records search the box asks of each table cannot run on it.
 *
 * Runs inside `decodeAppConfigObject`, so `validate`, `start` and `build`
 * reach the same verdict.
 */

type Rec = Readonly<Record<string, unknown>>

const arrayOf = (value: unknown): readonly Rec[] =>
  Array.isArray(value) ? value.filter((item): item is Rec => isRecord(item)) : []

/** One records-scope box, and where it sits. */
interface PlacedBox {
  readonly box: Rec
  readonly at: string
}

/** Every `search-input` with `scope: records` under `value`, with its path. */
const boxesIn = (value: unknown, path: string): readonly PlacedBox[] => {
  if (Array.isArray(value))
    return value.flatMap((item, index) => boxesIn(item, `${path}[${index}]`))
  if (!isRecord(value)) return []
  const own =
    value['type'] === 'search-input' && value['scope'] === 'records'
      ? [{ box: value, at: path }]
      : []
  const nested = Object.entries(value).flatMap(([key, child]) =>
    typeof child === 'object' && child !== null ? boxesIn(child, `${path}.${key}`) : []
  )
  return [...own, ...nested]
}

/** The refusals of one placed box, given the app's tables by name. */
const refusalsOf = (placed: PlacedBox, tables: ReadonlyMap<string, Rec>): readonly string[] => {
  const { box, at } = placed
  const named = box['tables']
  if (!Array.isArray(named) || named.length === 0) {
    return [
      `${at}: a search-input declaring scope: records needs tables, the tables it searches in the order their groups are shown. Add tables: [<table>, …].`,
    ]
  }
  return named.flatMap((name: unknown) => {
    if (typeof name !== 'string') return []
    const table = tables.get(name)
    if (table === undefined) {
      return [
        `${at}: tables names '${name}', which the app does not declare. Name a table of the app, or remove '${name}'.`,
      ]
    }
    if (table['source'] !== undefined) {
      return [
        `${at}: tables names '${name}', whose records live in an outside database and have no search index. Remove '${name}' from tables.`,
      ]
    }
    return []
  })
}

/** Every refusal of every records-scope search box of the pages, in order. */
export const validateRecordSearchBoxes = (config: unknown): readonly string[] => {
  if (!isRecord(config)) return []
  const tables = new Map(
    arrayOf(config['tables']).flatMap((table) =>
      typeof table['name'] === 'string' ? [[table['name'], table] as const] : []
    )
  )
  return arrayOf(config['pages']).flatMap((page) => {
    const name = typeof page['name'] === 'string' ? page['name'] : String(page['path'] ?? '')
    return boxesIn(page['components'], 'components').flatMap((placed) =>
      refusalsOf(placed, tables).map((refusal) => `Page '${name}': ${refusal}`)
    )
  })
}
