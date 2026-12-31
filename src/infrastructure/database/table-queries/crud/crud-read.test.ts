/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SQL } from 'bun'
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle as drizzlePg } from 'drizzle-orm/bun-sql'
import { drizzle as drizzleSqlite } from 'drizzle-orm/bun-sqlite'
import { Effect } from 'effect'
import {
  postgresContainerGate,
  startPostgresTestContainer,
} from '@/infrastructure/database/drizzle/postgres-test-container'
import { generateLookupViewSQL } from '@/infrastructure/database/lookup/lookup-view-generators'
import { resetTableColumnCache } from '@/infrastructure/database/sql/dialect-introspection'
import { dialectSqlStrategyFor } from '@/infrastructure/database/sql/dialect-sql-strategy'
import { generateJunctionTableDDL } from '@/infrastructure/database/sql/sql-junction-tables'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { buildTablePrimaryKeyTypesMap } from '../../table-operations/column-generators'
import { generateCreateTableSQL } from '../../table-operations/create-table-sql'
import { aggregateRelationOf } from '../query-helpers/list-window'
import { computeAggregations } from './crud-read'
import type { FilterNode } from '../query-helpers/aggregation-helpers'
import type { Table } from '@/domain/models/app/tables'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { StartedPostgreSqlContainer } from '@testcontainers/postgresql'

/**
 * A figure over a table with computed columns reads the table's stored rows
 * with only the computed columns it names, a rollup or a count as ONE grouped
 * read of its source. These tests pin that the answer is the one the view
 * gives, value and wire type alike, for every figure the engine offers, over a
 * rollup, a count, a lookup and a stored column, on both engines: the same call
 * with and without the app's tables (without them, the read stays on the view).
 */

const dockerReachable = postgresContainerGate(
  'crud-read.aggregate-parity',
  Boolean(process.env['RUN_PG_MIGRATION_TESTS'])
)

const ledger = [
  {
    id: 1,
    name: 'clients',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'tier', type: 'single-line-text' },
    ],
  },
  {
    id: 2,
    name: 'projects',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'status', type: 'single-line-text' },
      { id: 3, name: 'budget', type: 'decimal' },
      {
        id: 4,
        name: 'client',
        type: 'relationship',
        relatedTable: 'clients',
        relationType: 'many-to-one',
      },
      {
        id: 5,
        name: 'client_tier',
        type: 'lookup',
        relationshipField: 'client',
        relatedField: 'tier',
      },
      {
        id: 6,
        name: 'entries',
        type: 'relationship',
        relatedTable: 'time_entries',
        relationType: 'one-to-many',
        reciprocalField: 'project',
      },
      ...(['sum', 'avg', 'min', 'max'] as const).map((aggregation, i) => ({
        id: 7 + i,
        name: { sum: 'hours', avg: 'avg_hours', min: 'shortest', max: 'longest' }[aggregation],
        type: 'rollup',
        relationshipField: 'entries',
        relatedField: 'hours',
        aggregation,
      })),
      { id: 11, name: 'entry_count', type: 'count', relationshipField: 'entries' },
      {
        id: 12,
        name: 'long_count',
        type: 'count',
        relationshipField: 'entries',
        filters: { field: 'hours', operator: 'greaterThan', value: 2 },
      },
      {
        id: 13,
        name: 'minutes',
        type: 'formula',
        formula: 'hours * 60',
        resultType: 'decimal',
      },
    ],
  },
  {
    id: 3,
    name: 'time_entries',
    fields: [
      {
        id: 1,
        name: 'project',
        type: 'relationship',
        relatedTable: 'projects',
        relationType: 'many-to-one',
      },
      { id: 2, name: 'hours', type: 'decimal' },
    ],
  },
] as unknown as readonly Table[]

/**
 * Gold, silver and a client with no tier; six projects, one archived, one in
 * the trash, two with no live entry (one of them only a trashed entry), the
 * hours fractional so a sum and an average keep their decimals.
 */
const SEED = [
  "INSERT INTO clients (name, tier) VALUES ('Atlas', 'gold'), ('Borealis', 'silver'), ('Cobalt', NULL)",
  `INSERT INTO projects_base (name, status, budget, client) VALUES
    ('Apollo', 'active', 1200.5, 1), ('Boreas', 'active', NULL, 2), ('Ceres', 'archived', 800, 3),
    ('Delos', 'active', 50, 1), ('Eos', 'active', 75.25, NULL), ('Fornax', 'active', 10, 2)`,
  "UPDATE projects_base SET deleted_at = CURRENT_TIMESTAMP WHERE name = 'Fornax'",
  `INSERT INTO time_entries (project, hours) VALUES
    (1, 1.5), (1, 3.25), (1, 2), (2, 4), (3, 0.75), (3, 6), (4, 9.5), (6, 2.5)`,
  'UPDATE time_entries SET deleted_at = CURRENT_TIMESTAMP WHERE project = 4',
]

const tableDdl = (dialect: 'postgres' | 'sqlite'): readonly string[] => {
  const options = {
    dialect,
    tablePrimaryKeyTypes: buildTablePrimaryKeyTypesMap(ledger),
    tableUsesView: new Map([['projects', true]]),
    skipForeignKeys: true,
    hasAuthConfig: false,
  }
  return [
    ...ledger.map((table) => generateCreateTableSQL(table, options)),
    generateLookupViewSQL(ledger[1]!, ledger, dialect),
  ]
}

/** Every figure the engine offers, over a rollup, a count, a lookup and a stored column. */
const FIGURES = {
  'count and sums': { count: true, sum: ['hours', 'entry_count', 'budget'] },
  averages: { avg: ['hours', 'avg_hours', 'entry_count', 'budget'] },
  'least and greatest': {
    min: ['hours', 'shortest', 'longest', 'client_tier', 'entry_count'],
    max: ['hours', 'longest', 'avg_hours', 'client_tier', 'budget'],
  },
  percentiles: {
    p50: ['hours'],
    p75: ['avg_hours'],
    p90: ['entry_count'],
    p95: ['longest'],
    p99: ['budget'],
  },
  'value counts': {
    countDistinct: ['client_tier', 'hours', 'entry_count'],
    countEmpty: ['client_tier', 'avg_hours', 'budget'],
  },
} as const

/** The rows a figure is computed over: a reader's row rule, a computed filter, none, all. */
const SCOPES = {
  'every live project': {},
  "a reader's row rule": {
    filter: { and: [{ field: 'status', operator: 'notEquals', value: 'archived' }] },
  },
  'a filter on the rollup': {
    filter: { and: [{ field: 'hours', operator: 'greaterThan', value: 3 }] },
  },
  'a filter on the lookup': {
    filter: { and: [{ field: 'client_tier', operator: 'equals', value: 'gold' }] },
  },
  'no project': { filter: { and: [{ field: 'name', operator: 'equals', value: 'Nobody' }] } },
  'projects with no live entry, every rollup empty': {
    filter: { and: [{ field: 'entry_count', operator: 'equals', value: 0 }] },
  },
  'the trash included': { includeDeleted: true },
} as const

const CASES = Object.entries(FIGURES).flatMap(([figure, aggregate]) =>
  Object.entries(SCOPES).map(([scope, rows]) => [figure, scope, aggregate, rows] as const)
)

/** A figure each path reads off the view alone: the trees are the view's. */
const VIEW_ONLY = [
  ['a formula the view computes', { sum: ['minutes'] }],
  ['a count with its own filters', { sum: ['long_count'] }],
] as const

const parityOn = (kind: 'postgres' | 'sqlite', db: () => PortableDb) => {
  const dialect = beyondOrganizations({ kind, sql: dialectSqlStrategyFor(kind) })
  const figures = (
    aggregate: Parameters<typeof computeAggregations>[2]['aggregate'],
    rows: Readonly<Record<string, unknown>>,
    tables?: readonly Table[]
  ) =>
    Effect.runPromise(
      computeAggregations(db(), dialect, {
        session: {} as Session,
        tableName: 'projects',
        aggregate,
        ...rows,
        ...(tables === undefined ? {} : { tables }),
      })
    )

  test.each(CASES)('%s over %s: the answer the view gives', async (_f, _s, aggregate, rows) => {
    const fields = Object.entries(aggregate).flatMap(([, value]) =>
      Array.isArray(value) ? value : []
    )
    // The read does leave the view: the parity below is not vacuous
    const narrowed = aggregateRelationOf(dialect, {
      tableName: 'projects',
      tables: ledger,
      ...rows,
      fields,
    })
    expect(narrowed).toBeDefined()
    const onStoredRows = await figures(aggregate, rows, ledger)
    expect(onStoredRows).toEqual(await figures(aggregate, rows))
    expect(Object.keys(onStoredRows).length).toBeGreaterThan(0)
  })

  test.each(VIEW_ONLY)('%s stays on the view, with the same answer', async (_label, aggregate) => {
    const scope = { tableName: 'projects', tables: ledger, fields: aggregate.sum }
    expect(aggregateRelationOf(dialect, scope)).toBeUndefined()
    expect(await figures(aggregate, {}, ledger)).toEqual(await figures(aggregate, {}))
  })
}

/**
 * The kinds the ledger above leaves out: every rollup aggregation (the counting
 * ones, a list of distinct values, a rollup whose every value is NULL), a
 * count and a rollup through a many-to-many link, a lookup of a lookup, a
 * rollup over a related table's lookup, and a table keyed on two columns.
 */
const crew = [
  {
    id: 1,
    name: 'teams',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' },
      { id: 2, name: 'region', type: 'single-line-text' },
    ],
  },
  {
    id: 2,
    name: 'people',
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' },
      {
        id: 2,
        name: 'team',
        type: 'relationship',
        relatedTable: 'teams',
        relationType: 'many-to-one',
      },
      {
        id: 3,
        name: 'team_region',
        type: 'lookup',
        relationshipField: 'team',
        relatedField: 'region',
      },
    ],
  },
  {
    id: 3,
    name: 'tags',
    fields: [
      { id: 1, name: 'label', type: 'single-line-text' },
      { id: 2, name: 'weight', type: 'decimal' },
    ],
  },
  {
    id: 4,
    name: 'notes',
    fields: [
      {
        id: 1,
        name: 'task',
        type: 'relationship',
        relatedTable: 'tasks',
        relationType: 'many-to-one',
      },
      { id: 2, name: 'size', type: 'decimal' },
      { id: 3, name: 'body', type: 'single-line-text' },
      {
        id: 4,
        name: 'author',
        type: 'relationship',
        relatedTable: 'people',
        relationType: 'many-to-one',
      },
      {
        id: 5,
        name: 'author_region',
        type: 'lookup',
        relationshipField: 'author',
        relatedField: 'team_region',
      },
    ],
  },
  {
    id: 5,
    name: 'tasks',
    fields: [
      { id: 1, name: 'title', type: 'single-line-text' },
      { id: 2, name: 'effort', type: 'decimal' },
      {
        id: 3,
        name: 'owner',
        type: 'relationship',
        relatedTable: 'people',
        relationType: 'many-to-one',
      },
      {
        id: 4,
        name: 'owner_region',
        type: 'lookup',
        relationshipField: 'owner',
        relatedField: 'team_region',
      },
      {
        id: 5,
        name: 'labels',
        type: 'relationship',
        relatedTable: 'tags',
        relationType: 'many-to-many',
      },
      { id: 6, name: 'label_count', type: 'count', relationshipField: 'labels' },
      {
        id: 7,
        name: 'label_weight',
        type: 'rollup',
        relationshipField: 'labels',
        relatedField: 'weight',
        aggregation: 'sum',
      },
      {
        id: 8,
        name: 'label_names',
        type: 'rollup',
        relationshipField: 'labels',
        relatedField: 'label',
        aggregation: 'arrayunique',
      },
      {
        id: 9,
        name: 'notes',
        type: 'relationship',
        relatedTable: 'notes',
        relationType: 'one-to-many',
        reciprocalField: 'task',
      },
      ...(
        [
          ['n_count', 'size', 'COUNT'],
          ['n_counta', 'body', 'COUNTA'],
          ['n_countall', 'size', 'COUNTALL'],
          ['n_unique', 'body', 'ARRAYUNIQUE'],
          ['n_sum', 'size', 'SUM'],
          ['n_avg', 'size', 'AVG'],
          ['n_min', 'size', 'MIN'],
          ['n_maxbody', 'body', 'MAX'],
          ['note_region_max', 'author_region', 'MAX'],
          ['note_regions', 'author_region', 'ARRAYUNIQUE'],
        ] as const
      ).map(([name, relatedField, aggregation], i) => ({
        id: 10 + i,
        name,
        type: 'rollup',
        relationshipField: 'notes',
        relatedField,
        aggregation,
      })),
    ],
  },
  {
    id: 6,
    name: 'bookings',
    primaryKey: { type: 'composite', fields: ['day', 'room'] },
    fields: [
      { id: 1, name: 'day', type: 'single-line-text', required: true },
      { id: 2, name: 'room', type: 'single-line-text', required: true },
      {
        id: 3,
        name: 'owner',
        type: 'relationship',
        relatedTable: 'people',
        relationType: 'many-to-one',
      },
      {
        id: 4,
        name: 'owner_region',
        type: 'lookup',
        relationshipField: 'owner',
        relatedField: 'team_region',
      },
      { id: 5, name: 'owner_count', type: 'count', relationshipField: 'owner' },
    ],
  },
] as unknown as readonly Table[]

const CREW_VIEWS = ['people', 'notes', 'tasks', 'bookings'] as const

/**
 * Task 2's notes have no size at all (an all-NULL rollup), task 3's only note
 * is in the trash, task 4 has none, task 5 is in the trash; a person with no
 * team, a team with no region, a tag with no weight, a booking with no owner.
 */
const CREW_SEED = [
  "INSERT INTO teams (name, region) VALUES ('North', 'north'), ('South', NULL)",
  "INSERT INTO people_base (name, team) VALUES ('Ann', 1), ('Bob', 2), ('Cid', NULL)",
  "INSERT INTO tags (label, weight) VALUES ('red', 1.5), ('blue', NULL), ('green', 2)",
  `INSERT INTO tasks_base (title, effort, owner) VALUES
    ('T1', 3, 1), ('T2', NULL, 2), ('T3', 1.25, 3), ('T4', 7, NULL), ('T5', 2, 1)`,
  "UPDATE tasks_base SET deleted_at = CURRENT_TIMESTAMP WHERE title = 'T5'",
  'INSERT INTO tasks_tags (task_id, tag_id) VALUES (1, 1), (1, 2), (2, 2), (3, 1), (3, 3), (5, 3)',
  `INSERT INTO notes_base (task, size, body, author) VALUES
    (1, 2, 'a', 1), (1, NULL, '', 2), (1, 4, 'a', 3), (2, NULL, NULL, 1), (2, NULL, 'b', 1),
    (3, 5, 'c', 2), (5, 1, 'z', 1)`,
  "UPDATE notes_base SET deleted_at = CURRENT_TIMESTAMP WHERE body = 'c'",
  `INSERT INTO bookings_base (day, room, owner) VALUES
    ('mon', 'r1', 1), ('mon', 'r2', 3), ('tue', 'r1', NULL), ('tue', 'r2', 2)`,
]

const crewDdl = (dialect: 'postgres' | 'sqlite'): readonly string[] => {
  const tableUsesView = new Map(CREW_VIEWS.map((name) => [name, true] as const))
  const tablePrimaryKeyTypes = buildTablePrimaryKeyTypesMap(crew)
  const options = { dialect, tablePrimaryKeyTypes, tableUsesView, skipForeignKeys: true }
  const tasks = crew.find((table) => table.name === 'tasks')!
  return [
    ...crew.map((table) => generateCreateTableSQL(table, { ...options, hasAuthConfig: false })),
    generateJunctionTableDDL(tasks, { name: 'labels', relatedTable: 'tags' }, options),
    ...CREW_VIEWS.map((name) =>
      generateLookupViewSQL(
        crew.find((table) => table.name === name)!,
        crew,
        dialect
      )
    ),
  ]
}

/** Every figure over every computed kind of `tasks`, and the counting ones over each. */
const CREW_FIGURES = {
  'count and sums': {
    count: true,
    sum: ['n_count', 'n_counta', 'n_countall', 'n_sum', 'label_count', 'label_weight', 'effort'],
  },
  averages: { avg: ['n_avg', 'n_sum', 'n_countall', 'label_weight'] },
  'least and greatest': {
    min: ['n_min', 'n_avg', 'n_maxbody', 'owner_region', 'note_region_max', 'label_weight'],
    max: ['n_min', 'n_avg', 'n_maxbody', 'owner_region', 'note_region_max', 'n_counta'],
  },
  percentiles: { p50: ['n_sum'], p90: ['label_weight'], p99: ['n_avg'] },
  'value counts': {
    countDistinct: ['n_unique', 'label_names', 'note_regions', 'owner_region', 'n_avg', 'n_count'],
    countEmpty: [
      'n_unique',
      'label_names',
      'note_regions',
      'owner_region',
      'note_region_max',
      'n_avg',
      'n_maxbody',
      'n_sum',
    ],
  },
} as const

const CREW_SCOPES = {
  'every live task': {},
  'a nested group naming two computed columns': {
    filter: {
      and: [
        {
          or: [
            { field: 'owner_region', operator: 'equals', value: 'north' },
            { and: [{ field: 'label_count', operator: 'greaterThan', value: 1 }] },
          ],
        },
      ],
    },
  },
  'a filter on a column no figure names': {
    filter: { and: [{ field: 'n_countall', operator: 'greaterThan', value: 0 }] },
  },
  // A request can carry any JSON: the WHERE builder matches nothing on it
  'a node of no known shape': { filter: { and: [{ unknown: 'n_sum' } as unknown as FilterNode] } },
  'the trash included': { includeDeleted: true },
} as const

const CREW_CASES = Object.entries(CREW_FIGURES).flatMap(([figure, aggregate]) =>
  Object.entries(CREW_SCOPES).map(([scope, rows]) => [figure, scope, aggregate, rows] as const)
)

/**
 * A table keyed on two columns reads its stored rows too, a count and every
 * figure alike: a computed column joins them on the same link key as the
 * view, and its grouped read holds one row per key.
 */
const BOOKINGS_FIGURES = {
  'a plain count': { count: true },
  'a figure over a lookup and a count': { countDistinct: ['owner_region'], sum: ['owner_count'] },
  sums: { count: true, sum: ['owner_count'] },
  averages: { avg: ['owner_count'] },
  'least and greatest': {
    min: ['owner_region', 'owner_count', 'day'],
    max: ['owner_region', 'owner_count', 'room'],
  },
  percentiles: { p50: ['owner_count'], p90: ['owner_count'], p99: ['owner_count'] },
  'value counts': {
    countDistinct: ['owner_region', 'owner_count', 'room'],
    countEmpty: ['owner_region', 'owner_count', 'day'],
  },
} as const

const BOOKINGS_SCOPES = {
  'every live booking': {},
  'filtered on a lookup': {
    filter: { and: [{ field: 'owner_region', operator: 'equals', value: 'north' }] },
  },
  'filtered on a count': {
    filter: { and: [{ field: 'owner_count', operator: 'greaterThan', value: 0 }] },
  },
} as const

const BOOKINGS = Object.entries(BOOKINGS_FIGURES).flatMap(([figure, aggregate]) =>
  Object.entries(BOOKINGS_SCOPES).map(([scope, rows]) => [figure, scope, aggregate, rows] as const)
)

const crewParityOn = (kind: 'postgres' | 'sqlite', db: () => PortableDb) => {
  const dialect = beyondOrganizations({ kind, sql: dialectSqlStrategyFor(kind) })
  const figures = (
    tableName: string,
    aggregate: Parameters<typeof computeAggregations>[2]['aggregate'],
    rows: Readonly<Record<string, unknown>>,
    tables?: readonly Table[]
  ) =>
    Effect.runPromise(
      computeAggregations(db(), dialect, {
        session: {} as Session,
        tableName,
        aggregate,
        ...rows,
        ...(tables === undefined ? {} : { tables }),
      })
    )

  test.each(CREW_CASES)(
    '%s over %s: the answer the view gives',
    async (_f, _s, aggregate, rows) => {
      const fields = Object.values(aggregate).flatMap((value) =>
        Array.isArray(value) ? value : []
      )
      const scope = { tableName: 'tasks', tables: crew, ...rows, fields }
      expect(aggregateRelationOf(dialect, scope)).toBeDefined()
      const onStoredRows = await figures('tasks', aggregate, rows, crew)
      expect(onStoredRows).toEqual(await figures('tasks', aggregate, rows))
      expect(Object.keys(onStoredRows).length).toBeGreaterThan(0)
    }
  )

  test.each(BOOKINGS)(
    '%s of bookings %s: the answer the view gives',
    async (_f, _s, aggregate, rows) => {
      const fields = Object.values(aggregate).flatMap((value) =>
        Array.isArray(value) ? value : []
      )
      const scope = { tableName: 'bookings', tables: crew, ...rows, fields }
      expect(aggregateRelationOf(dialect, scope)).toBeDefined()
      const onStoredRows = await figures('bookings', aggregate, rows, crew)
      expect(onStoredRows).toEqual(await figures('bookings', aggregate, rows))
      expect(Object.keys(onStoredRows).length).toBeGreaterThan(0)
    }
  )
}

describe('computeAggregations over every computed kind (SQLite)', () => {
  const client = new Database(':memory:')
  const db = drizzleSqlite({ client }) as unknown as PortableDb

  beforeAll(() => {
    resetTableColumnCache()
    crewDdl('sqlite').forEach((statement) => client.run(statement))
    CREW_SEED.forEach((statement) => client.run(statement))
  })

  afterAll(() => {
    resetTableColumnCache()
    client.close()
  })

  crewParityOn('sqlite', () => db)
})

describe.skipIf(!dockerReachable)(
  'computeAggregations over every computed kind (PostgreSQL)',
  () => {
    let container: StartedPostgreSqlContainer
    let client: SQL
    let db: PortableDb

    beforeAll(async () => {
      resetTableColumnCache()
      container = await startPostgresTestContainer()
      client = new SQL(container.getConnectionUri(), { max: 1 })
      await [...crewDdl('postgres'), ...CREW_SEED].reduce(
        (previous, statement) =>
          previous.then(() => client.unsafe(statement)).then(() => undefined),
        Promise.resolve()
      )
      db = drizzlePg({ client }) as unknown as PortableDb
    }, 120_000)

    afterAll(async () => {
      resetTableColumnCache()
      await client?.close()
      await container?.stop()
    })

    crewParityOn('postgres', () => db)
  }
)

describe('computeAggregations over a table with computed columns (SQLite)', () => {
  const client = new Database(':memory:')
  const db = drizzleSqlite({ client }) as unknown as PortableDb

  beforeAll(() => {
    resetTableColumnCache()
    tableDdl('sqlite').forEach((statement) => client.run(statement))
    SEED.forEach((statement) => client.run(statement))
  })

  afterAll(() => {
    resetTableColumnCache()
    client.close()
  })

  parityOn('sqlite', () => db)
})

describe.skipIf(!dockerReachable)(
  'computeAggregations over a table with computed columns (PostgreSQL)',
  () => {
    let container: StartedPostgreSqlContainer
    let client: SQL
    let db: PortableDb

    beforeAll(async () => {
      resetTableColumnCache()
      container = await startPostgresTestContainer()
      client = new SQL(container.getConnectionUri(), { max: 1 })
      await [...tableDdl('postgres'), ...SEED].reduce(
        (previous, statement) =>
          previous.then(() => client.unsafe(statement)).then(() => undefined),
        Promise.resolve()
      )
      db = drizzlePg({ client }) as unknown as PortableDb
    }, 120_000)

    afterAll(async () => {
      resetTableColumnCache()
      await client?.close()
      await container?.stop()
    })

    parityOn('postgres', () => db)
  }
)
