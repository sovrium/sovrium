/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  engineHoldingOf,
  type EngineHolding,
} from '@/domain/models/app/tables/engine-relation-names'
import {
  derivedRelationsOf,
  type DerivedRelation,
  type NamedTable,
} from '@/domain/models/app/tables/table-derived-name-validation'

/** Where a refusal says the engine holds the name. */
const HELD: Readonly<Record<EngineHolding, string>> = {
  sqlite: 'on SQLite',
  postgres: 'on PostgreSQL',
  'on-demand': 'once the app declares a webhook',
}

/**
 * The relations the tables derive under a name the engine holds on some
 * engine or on demand (an index over one of its tables, or a name under
 * SQLite's own `sqlite_` prefix), each with where the engine holds it.
 *
 * The names the engine holds everywhere are refused by the derived-name rule
 * (`table-derived-name-validation.ts`), never here.
 */
const reservedRelationsOf = (
  tables: ReadonlyArray<NamedTable>
): ReadonlyArray<DerivedRelation & { readonly holding: EngineHolding }> =>
  derivedRelationsOf(tables).flatMap((relation) => {
    const holding = engineHoldingOf(relation.stored)
    return holding === undefined ? [] : [{ ...relation, holding }]
  })

/**
 * One refusal per relation stored under a name the engine keeps, on every
 * engine: a config that starts on one engine and not on the other is one an
 * author can only find out about by moving it.
 */
export const engineNameRefusals = (tables: ReadonlyArray<NamedTable>): readonly string[] =>
  reservedRelationsOf(tables).map(
    (relation) =>
      `${relation.storedAs}, a name reserved for the engine ${HELD[relation.holding]}. ${relation.rename}`
  )

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The records of a raw list; `[]` when it is not a list. */
const recordsOf = (list: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> =>
  Array.isArray(list) ? list.filter(isRecord) : []

/** A raw field as far as the link table it derives depends on it, or `[]` when it has no type. */
const rawField = (raw: Readonly<Record<string, unknown>>): NonNullable<NamedTable['fields']> => {
  const { name, type, relationType, relatedTable } = raw
  if (typeof type !== 'string') return []
  return [
    {
      type,
      ...(typeof name === 'string' && { name }),
      ...(typeof relationType === 'string' && { relationType }),
      ...(typeof relatedTable === 'string' && { relatedTable }),
    },
  ]
}

/** A raw view as far as the database view it becomes depends on it, or `[]` when it has no id. */
const rawView = (raw: Readonly<Record<string, unknown>>): NonNullable<NamedTable['views']> => {
  const { id, query } = raw
  if (typeof id !== 'string' && typeof id !== 'number') return []
  return [{ id, ...(typeof query === 'string' && { query }) }]
}

/** A raw table as far as the names it derives depend on it, or `[]` when it has no name. */
const rawTable = (raw: Readonly<Record<string, unknown>>): readonly NamedTable[] => {
  const { name, fields, views } = raw
  if (typeof name !== 'string') return []
  return [
    {
      name,
      fields: recordsOf(fields).flatMap(rawField),
      views: recordsOf(views).flatMap(rawView),
    },
  ]
}

/**
 * {@link engineNameRefusals} on the config as written: the decode's cross-field
 * checks read it there, so `sovrium validate`, a start and a build refuse the
 * same names with the same sentence, on either engine.
 */
export const collectEngineNameRefusals = (config: unknown): readonly string[] =>
  engineNameRefusals(isRecord(config) ? recordsOf(config['tables']).flatMap(rawTable) : [])
