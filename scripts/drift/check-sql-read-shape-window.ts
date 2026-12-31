/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reads of a list on its stored rows, as `SQL Read Shape` holds them
 * (`check-sql-read-shape.ts`, the seam its header names): a list window's ids
 * chosen on the stored rows (`windowIdsCondition`), the total counted on them,
 * and the relation an aggregate reads (`aggregateRelationOf`), all three in
 * `src/infrastructure/database/table-queries/query-helpers/list-window.ts`.
 *
 * Each is compiled from the relation `windowRelationSql` gives
 * (`lookup/lookup-window-columns.ts`), the SQL text those three wrap, for every
 * table of the corpus with a view and every field of it, on both dialects, with
 * no database. On top of the census's own rules (no view read outside a named
 * fallback, each relationship joined once, every relation placed, the same
 * reads on both dialects), each rollup or count must be ONE `GROUP BY`
 * subquery joined once, never a subquery read once per row.
 *
 * A field `windowRelationSql` cannot compute on the stored rows keeps the read
 * on the view: a formula the view computes, a computed field with its own
 * `filters`, a chain past the views' depth. Each is a FALLBACK of the
 * `list-window` source, a reasoned row of
 * `scripts/baselines/sql-read-shape-fallbacks.json` like a view's.
 *
 * The three guards of a list page in `list-window.ts` itself (a lookup masked
 * for the reader, a word search, a key other than `id` alone) are PROBED
 * through `windowIdsCondition`, as the list read calls it, not baselined: the
 * census line prints whether each still keeps its read on the view. A guard removed
 * there then reads the stored relation this module already compiles and holds,
 * so the census never fails on the guard alone (`list-window.ts` is a peer's
 * file and its guards move).
 */

import { sql } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { WORD_SEARCH_OPERATOR } from '@/domain/models/app/tables/word-search-service'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { shouldUseView } from '@/infrastructure/database/lookup/lookup-view-generators'
import { windowRelationSql } from '@/infrastructure/database/lookup/lookup-window-columns'
import {
  keyedByIdAlone,
  windowIdsCondition,
} from '@/infrastructure/database/table-queries/query-helpers/list-window'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { CompiledRead, CorpusApp, ReadSource } from './check-sql-read-shape'
import type { Table } from '@/domain/models/app/tables'

type Dialect = 'sqlite' | 'postgres'

const GROUPED_TYPES: ReadonlySet<string> = new Set(['rollup', 'count'])
const COMPUTED_TYPES: ReadonlySet<string> = new Set(['lookup', ...GROUPED_TYPES])

/** The tables of an app a list reads through a view. */
const viewed = (app: CorpusApp): readonly Table[] => app.tables.filter(shouldUseView)

/** A field's own relation, or `undefined` when only the view computes it. */
const fieldRelation = (
  table: Table,
  app: CorpusApp,
  dialect: Dialect,
  field: string
): string | undefined => windowRelationSql(table, app.tables, dialect, [field])

/** The fields of `table` whose relation compiles, and those that keep the read on the view. */
const splitFields = (
  table: Table,
  app: CorpusApp,
  dialect: Dialect
): { readonly compiled: readonly string[]; readonly kept: readonly string[] } => {
  const names = table.fields.map((field) => field.name)
  return {
    compiled: names.filter((name) => fieldRelation(table, app, dialect, name) !== undefined),
    kept: names.filter((name) => fieldRelation(table, app, dialect, name) === undefined),
  }
}

const SUBQUERY = /\(\s*SELECT\b/gi

/**
 * What a rollup or count's own relation breaks: it must hold ONE `GROUP BY`,
 * read through a join (`JOIN (SELECT … GROUP BY …) AS …`), and no other
 * subquery than the relation's own outer `(SELECT`: a subquery in the column
 * list is read once per row of the table.
 */
export const groupedReadFindings = (field: string, relation: string): readonly string[] => {
  const groups = relation.match(/\bGROUP\s+BY\b/gi)?.length ?? 0
  const subqueries = [...relation.matchAll(SUBQUERY)].map((match) => match.index)
  const perRow = subqueries.filter(
    (index) => index > 0 && !/\bJOIN\s*$/i.test(relation.slice(0, index))
  )
  return [
    ...(groups === 1 ? [] : [`computes \`${field}\` with ${groups} GROUP BY, not one`]),
    ...(perRow.length === 0
      ? []
      : [`computes \`${field}\` with a subquery read once per row, not a grouped join`]),
  ]
}

/** The grouped-read findings of every rollup and count of `table` that compiles. */
const groupedFindingsOf = (
  table: Table,
  app: CorpusApp,
  dialect: Dialect,
  compiled: readonly string[]
): readonly string[] =>
  table.fields
    .filter((field) => GROUPED_TYPES.has(field.type) && compiled.includes(field.name))
    .flatMap((field) =>
      groupedReadFindings(field.name, fieldRelation(table, app, dialect, field.name) ?? '')
    )

const aliased = (relation: string, table: Table): string =>
  `${relation} AS ${sanitizeTableName(table.name)}`

/** The window's ids, chosen on the stored rows with every column it can compute there. */
const LIST_WINDOW: ReadSource = {
  id: 'list-window',
  compile: (app, dialect) =>
    viewed(app).flatMap((table): readonly CompiledRead[] => {
      const { compiled, kept } = splitFields(table, app, dialect)
      const relation = windowRelationSql(table, app.tables, dialect, compiled)
      if (relation === undefined) return []
      return [
        {
          label: `window ${table.name}`,
          sql: `SELECT id FROM ${aliased(relation, table)}`,
          fallbacks: kept.map((field) => ({
            table: table.name,
            field,
            reads: sanitizeTableName(table.name),
          })),
          extraFindings: groupedFindingsOf(table, app, dialect, compiled),
        },
      ]
    }),
}

/** The list's total, counted on the stored rows. */
const LIST_TOTAL: ReadSource = {
  id: 'list-total',
  compile: (app, dialect) =>
    viewed(app).flatMap((table): readonly CompiledRead[] => {
      const relation = windowRelationSql(table, app.tables, dialect, [])
      return relation === undefined
        ? []
        : [
            {
              label: `total ${table.name}`,
              sql: `SELECT count(*) FROM ${aliased(relation, table)}`,
              fallbacks: [],
            },
          ]
    }),
}

/** A figure over each computed column a list matches, read on the stored rows. */
const AGGREGATE_RELATION: ReadSource = {
  id: 'aggregate-relation',
  compile: (app, dialect) =>
    viewed(app).flatMap((table) => {
      const { compiled } = splitFields(table, app, dialect)
      return table.fields
        .filter((field) => compiled.includes(field.name) && COMPUTED_TYPES.has(field.type))
        .flatMap((field): readonly CompiledRead[] => {
          const relation = fieldRelation(table, app, dialect, field.name)
          return relation === undefined
            ? []
            : [
                {
                  label: `aggregate ${table.name}.${field.name}`,
                  sql: `SELECT count(${field.name}) FROM ${aliased(relation, table)}`,
                  fallbacks: [],
                  extraFindings: GROUPED_TYPES.has(field.type)
                    ? groupedReadFindings(field.name, relation)
                    : [],
                },
              ]
        })
    }),
}

/** Inputs that must flag, and one that must not, for the grouped-read rule. */
export const GROUPED_CANARIES: readonly {
  readonly name: string
  readonly input: string
  readonly expect: 'flag' | 'silent'
  readonly why: string
}[] = [
  {
    name: 'a rollup as one grouped read joined once',
    input:
      '(SELECT base.*, COALESCE(g.v, 0) AS hours FROM projects_base AS base LEFT JOIN ' +
      '(SELECT e.project AS k, SUM(e.hours) AS v FROM entries AS e GROUP BY e.project) AS g ON g.k = base.id)',
    expect: 'silent',
    why: 'The shape the generator emits reads as a finding, so every list fails.',
  },
  {
    name: 'a rollup as a correlated subquery per row',
    input:
      '(SELECT base.*, (SELECT SUM(e.hours) FROM entries AS e WHERE e.project = base.id) AS hours ' +
      'FROM projects_base AS base)',
    expect: 'flag',
    why: 'A rollup read once per row of the table, the shape the window exists to avoid, passes.',
  },
  {
    name: 'a rollup grouped twice',
    input:
      '(SELECT base.*, g.v AS hours FROM projects_base AS base LEFT JOIN (SELECT k, v FROM ' +
      '(SELECT e.project AS k, SUM(e.hours) AS v FROM entries AS e GROUP BY e.project) GROUP BY k) AS g ON g.k = base.id)',
    expect: 'flag',
    why: 'A second grouping of the same source is not seen.',
  },
]

export const WINDOW_READ_SOURCES: readonly ReadSource[] = [
  LIST_WINDOW,
  LIST_TOTAL,
  AGGREGATE_RELATION,
]

/** One guard of `list-window.ts`, and whether it still keeps the read on the view. */
export interface GuardProbe {
  readonly name: string
  readonly keepsTheView: boolean
}

const NO_CLAUSES = { where: sql``, orderBy: sql``, page: sql`` }

/**
 * Whether a page of `tableName` in `app` keeps its read on the view, asked of
 * `windowIdsCondition` exactly as the list read asks it (`crud-read.ts`): the
 * key decided by `keyedByIdAlone`, then the rows the stored relation can choose.
 */
export const listWindowKeepsTheView = (
  app: CorpusApp,
  tableName: string,
  options: {
    readonly primaryKey?: Table['primaryKey']
    readonly lookupMasks?: readonly unknown[]
    readonly filter?: { readonly and?: readonly never[] }
  } = {}
): boolean =>
  windowIdsCondition(beyondOrganizations(dialectOf('sqlite')), {
    tableName,
    tables: app.tables,
    ...(options.lookupMasks === undefined ? {} : { lookupMasks: options.lookupMasks }),
    ...(options.filter === undefined ? {} : { filter: options.filter }),
    limit: 1,
    keyedById: keyedByIdAlone(options.primaryKey),
    relevanceOrdered: false,
    clauses: NO_CLAUSES,
  }) === undefined

/**
 * The guards of a list page in `list-window.ts`, probed on the first viewed
 * table of `app` with a lookup, each through `windowIdsCondition` as the list
 * read calls it: a lookup masked for the reader, a word search in the filter, a
 * key other than `id` alone (`keyedByIdAlone`). A figure over a table keyed on
 * several columns reads the stored rows, so it is no guard: the
 * `aggregate-relation` reads of the fixture's composite-key table hold it.
 *
 * Throws when the same table, unguarded, keeps the view too: every probe would
 * then report a guard that is not there.
 */
export const probeGuards = (app: CorpusApp): readonly GuardProbe[] => {
  const table = viewed(app).find((t) => t.fields.some((f) => f.type === 'lookup'))
  if (table === undefined) return []
  const lookup = table.fields.find((f) => f.type === 'lookup')?.name ?? ''
  if (listWindowKeepsTheView(app, table.name, { primaryKey: table.primaryKey })) {
    throw new Error(
      `SQL Read Shape: a page of ${table.name} keeps the view with no guard, so the guard probes are vacuous`
    )
  }
  const wordSearch = {
    field: lookup,
    operator: WORD_SEARCH_OPERATOR,
    value: { query: 'a', table: table.name, mirrored: false },
  }
  return [
    {
      name: 'masked lookup',
      keepsTheView: listWindowKeepsTheView(app, table.name, { lookupMasks: [{ field: lookup }] }),
    },
    {
      name: 'word search',
      keepsTheView: listWindowKeepsTheView(app, table.name, {
        filter: { and: [wordSearch as never] },
      }),
    },
    {
      name: 'composite key',
      keepsTheView: listWindowKeepsTheView(app, table.name, {
        primaryKey: { type: 'composite', fields: ['id', lookup] },
      }),
    },
  ]
}
