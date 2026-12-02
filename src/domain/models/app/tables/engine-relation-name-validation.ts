/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  engineHoldingOf,
  engineThatCannotCreate,
  type EngineHolding,
} from '@/domain/models/app/tables/engine-relation-names'
import {
  derivedRelationsOf,
  type DerivedRelation,
  type NamedTable,
} from '@/domain/models/app/tables/table-derived-name-validation'

/** The release from which a warned engine name is refused on every engine. */
const REFUSED_FROM = '0.49.0'

/** Where a warning says the engine holds the name. */
const HELD: Readonly<Record<EngineHolding, string>> = {
  sqlite: 'on SQLite',
  postgres: 'on PostgreSQL',
  'on-demand': 'once the app declares a webhook',
}

const ENGINE_NAME: Readonly<Record<'sqlite' | 'postgres', string>> = {
  sqlite: 'SQLite',
  postgres: 'PostgreSQL',
}

/**
 * The relations the tables derive under a name the engine holds that some
 * configuration can still use today (an index over one of its tables, or a
 * name under SQLite's own `sqlite_` prefix), each with where the engine holds
 * it.
 *
 * The names no configuration can use are refused when the config is decoded
 * (`table-derived-name-validation.ts`), never here.
 */
const warnedRelationsOf = (
  tables: ReadonlyArray<NamedTable>
): ReadonlyArray<DerivedRelation & { readonly holding: EngineHolding }> =>
  derivedRelationsOf(tables).flatMap((relation) => {
    const holding = engineHoldingOf(relation.stored)
    return holding === undefined ? [] : [{ ...relation, holding }]
  })

/**
 * Why a start on `dialect` refuses the tables: one sentence per relation
 * stored under a warned name that engine cannot create (an engine index name
 * on SQLite). The start is
 * refused before anything is migrated, rather than half-way through on a raw
 * database error. A name the engine holds only on demand starts where it
 * starts, as before.
 */
export const engineNameStartRefusals = (
  tables: ReadonlyArray<NamedTable>,
  dialect: 'sqlite' | 'postgres'
): readonly string[] =>
  warnedRelationsOf(tables)
    .filter((relation) => engineThatCannotCreate(relation.stored) === dialect)
    .map(
      (relation) =>
        `${relation.storedAs}, a name reserved for the engine on ${ENGINE_NAME[dialect]}, where it cannot be created. ${relation.rename}`
    )

/** One warning per relation stored under a warned engine name (refused from 0.49.0). */
export const engineNameWarnings = (tables: ReadonlyArray<NamedTable>): readonly string[] =>
  warnedRelationsOf(tables).map(
    (relation) =>
      `${relation.storedAs}, a name reserved for the engine ${HELD[relation.holding]}; it is refused from ${REFUSED_FROM}. ${relation.rename}`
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
 * {@link engineNameWarnings} on a RAW config, before it is decoded: the
 * deprecation warnings `sovrium validate`, `sovrium start` and `sovrium build`
 * print read it there, so the three print the same line on either engine.
 */
export const collectEngineNameWarnings = (
  config: unknown
): ReadonlyArray<{ readonly message: string }> =>
  engineNameWarnings(isRecord(config) ? recordsOf(config['tables']).flatMap(rawTable) : []).map(
    (message) => ({ message })
  )
