/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { generateJunctionTableName, junctionKeyColumns } from '../sql/sql-junction-tables'
import { baseAliasOf } from './lookup-base-read'
import { generateLookupViewSQL, shouldUseView } from './lookup-view-generators'
import type { Table } from '@/domain/models/app/tables'

/**
 * The read shape of a compiled view: what it reads, and how often it joins.
 *
 * A relation is READ where it follows `FROM` or `JOIN`. A read of a VIEW is a
 * read of a table that has computed fields under its own name (its rows are
 * in `<name>_base`): exactly the names `shouldUseView` picks out. A JOIN is
 * identified by its relationship — the parent row and the key column its
 * `ON <alias>.id = <parent>.<key>` names — so two joins through one link are
 * the same pair twice.
 */
const relationsRead = (sql: string): readonly string[] =>
  [...sql.matchAll(/\b(?:FROM|JOIN)\s+"?([a-z_][a-z0-9_]*)"?/gi)].map((match) => match[1] ?? '')

const viewNamesOf = (tables: readonly Table[]): ReadonlySet<string> =>
  new Set(tables.filter(shouldUseView).map((table) => table.name))

const joinedRelationships = (sql: string): readonly string[] =>
  [...sql.matchAll(/LEFT JOIN \S+ AS (\S+) ON \1\.id = (\S+)/g)].map((match) => match[2] ?? '')

const field = (id: number, name: string, rest: Record<string, unknown>) => ({ id, name, ...rest })
const text = (id: number, name: string) => field(id, name, { type: 'single-line-text' })
const toOne = (id: number, name: string, relatedTable: string) =>
  field(id, name, { type: 'relationship', relatedTable, relationType: 'many-to-one' })
const lookup = (id: number, name: string, relationshipField: string, relatedField: string) =>
  field(id, name, { type: 'lookup', relationshipField, relatedField })

/**
 * A chain four links deep, as in a request-tracking app:
 * lines → requests → projects → companies → regions, with time entries
 * rolled up on projects.
 */
const tables = [
  { id: 1, name: 'regions', fields: [text(1, 'name')] },
  {
    id: 2,
    name: 'companies',
    fields: [
      text(1, 'name'),
      toOne(2, 'region', 'regions'),
      lookup(3, 'region_name', 'region', 'name'),
    ],
  },
  {
    id: 3,
    name: 'time_entries',
    fields: [toOne(1, 'project', 'projects'), field(2, 'hours', { type: 'decimal' })],
  },
  {
    id: 4,
    name: 'projects',
    fields: [
      text(1, 'name'),
      toOne(2, 'company', 'companies'),
      field(3, 'budget', { type: 'decimal' }),
      lookup(4, 'company_name', 'company', 'name'),
      lookup(5, 'company_region_name', 'company', 'region_name'),
      field(6, 'entries', {
        type: 'relationship',
        relatedTable: 'time_entries',
        relationType: 'one-to-many',
        reciprocalField: 'project',
      }),
      field(7, 'total_hours', {
        type: 'rollup',
        relationshipField: 'entries',
        relatedField: 'hours',
        aggregation: 'sum',
      }),
      field(8, 'entry_count', { type: 'count', relationshipField: 'entries' }),
      field(9, 'hours_left', {
        type: 'formula',
        formula: 'budget / 100 - total_hours',
        resultType: 'decimal',
      }),
    ],
  },
  {
    id: 5,
    name: 'requests',
    fields: [
      text(1, 'title'),
      toOne(2, 'project', 'projects'),
      // 1 hop, and a second lookup through the same link.
      lookup(3, 'project_name', 'project', 'name'),
      // 2 hops: a lookup of a lookup.
      lookup(4, 'company_name', 'project', 'company_name'),
      // 3 hops: a lookup of a lookup of a lookup.
      lookup(5, 'region_name', 'project', 'company_region_name'),
      // A lookup of a rollup, and of a count.
      lookup(6, 'project_hours', 'project', 'total_hours'),
      lookup(7, 'project_entries', 'project', 'entry_count'),
    ],
  },
  {
    id: 6,
    name: 'request_lines',
    fields: [
      text(1, 'label'),
      toOne(2, 'request', 'requests'),
      lookup(3, 'request_title', 'request', 'title'),
      lookup(4, 'company_name', 'request', 'company_name'),
      lookup(5, 'region_name', 'request', 'region_name'),
      lookup(6, 'project_hours', 'request', 'project_hours'),
    ],
  },
] as unknown as readonly Table[]

const tableNamed = (name: string): Table => tables.find((table) => table.name === name) as Table

describe.each(['sqlite', 'postgres'] as const)('a view over base tables (%s)', (dialect) => {
  const viewSql = (name: string): string => generateLookupViewSQL(tableNamed(name), tables, dialect)

  test.each(['companies', 'projects', 'requests', 'request_lines'])(
    '%s reads no related table through its view',
    (name) => {
      const views = viewNamesOf(tables)
      expect(relationsRead(viewSql(name)).filter((relation) => views.has(relation))).toEqual([])
    }
  )

  test.each(['companies', 'projects', 'requests', 'request_lines'])(
    '%s joins each relationship once',
    (name) => {
      const joined = joinedRelationships(viewSql(name))
      expect(joined.length).toBe(new Set(joined).size)
    }
  )

  test('two lookups through one link share one join of the base table', () => {
    const sql = viewSql('requests')
    expect(sql.match(/LEFT JOIN "?projects_base"?/g)).toHaveLength(1)
    expect(sql).toContain(
      `LEFT JOIN projects_base AS ${baseAliasOf('/project')} ON ${baseAliasOf('/project')}.id = base.project`
    )
  })

  test('a lookup of a lookup chains the base tables, one join per link', () => {
    const sql = viewSql('request_lines')
    const chain = ['/request', '/request/project', '/request/project/company']
    const [request, project, company] = chain.map(baseAliasOf)
    expect(sql).toContain(`LEFT JOIN requests_base AS ${request} ON ${request}.id = base.request`)
    expect(sql).toContain(
      `LEFT JOIN projects_base AS ${project} ON ${project}.id = ${request}.project`
    )
    expect(sql).toContain(
      `LEFT JOIN companies_base AS ${company} ON ${company}.id = ${project}.company`
    )
    expect(relationsRead(sql)).toContain('regions')
  })

  test('a lookup of a rollup aggregates the base rows, NULL when the linked row is gone', () => {
    const sql = viewSql('requests')
    const project = baseAliasOf('/project')
    expect(sql).toContain(`CASE WHEN ${project}.id IS NOT NULL THEN COALESCE(`)
    expect(sql).toMatch(
      /FROM "?time_entries"? AS lk_[0-9a-f]{16}\s+WHERE lk_[0-9a-f]{16}\.project = /
    )
  })

  test('a lookup of a formula its table computes at read stays on the related view', () => {
    const withFormula = [
      ...tables,
      {
        id: 7,
        name: 'notes',
        fields: [toOne(1, 'project', 'projects'), lookup(2, 'hours_left', 'project', 'hours_left')],
      },
    ] as unknown as readonly Table[]
    const sql = generateLookupViewSQL(
      withFormula.find((table) => table.name === 'notes') as Table,
      withFormula,
      dialect
    )
    expect(relationsRead(sql)).toContain('projects')
  })
})

/**
 * Every road a computed field reads a related table by, in one app: a lookup
 * through a key, a lookup of a lookup, of a count, of a rollup, of a list
 * (many-to-many, and a related table's link back), a filtered lookup, a
 * lookup through the table's own rows read from another table, and counts and
 * rollups over a one-to-many link.
 */
const roads = [
  { id: 1, name: 'regions', fields: [text(1, 'name')] },
  { id: 2, name: 'labels', fields: [text(1, 'label')] },
  {
    id: 3,
    name: 'entries',
    fields: [toOne(1, 'project', 'projects'), field(2, 'hours', { type: 'decimal' })],
  },
  {
    id: 4,
    name: 'companies',
    fields: [
      text(1, 'name'),
      toOne(2, 'region', 'regions'),
      lookup(3, 'region_name', 'region', 'name'),
      // A related table's link back: the projects whose `company` is this row.
      lookup(4, 'project_names', 'company', 'name'),
    ],
  },
  {
    id: 5,
    name: 'projects',
    fields: [
      text(1, 'name'),
      text(2, 'status'),
      toOne(3, 'company', 'companies'),
      lookup(4, 'company_name', 'company', 'name'),
      lookup(5, 'region_name', 'company', 'region_name'),
      lookup(6, 'company_projects', 'company', 'project_names'),
      field(7, 'entries', {
        type: 'relationship',
        relatedTable: 'entries',
        relationType: 'one-to-many',
        reciprocalField: 'project',
      }),
      field(8, 'entry_count', { type: 'count', relationshipField: 'entries' }),
      field(9, 'hours', {
        type: 'rollup',
        relationshipField: 'entries',
        relatedField: 'hours',
        aggregation: 'sum',
      }),
      field(10, 'max_hours', {
        type: 'rollup',
        relationshipField: 'entries',
        relatedField: 'hours',
        aggregation: 'max',
      }),
      field(11, 'labels', {
        type: 'relationship',
        relatedTable: 'labels',
        relationType: 'many-to-many',
      }),
      lookup(12, 'label_names', 'labels', 'label'),
    ],
  },
  {
    id: 6,
    name: 'people',
    fields: [
      text(1, 'name'),
      toOne(2, 'manager', 'people'),
      lookup(3, 'manager_name', 'manager', 'name'),
      lookup(4, 'skip_name', 'manager', 'manager_name'),
    ],
  },
  {
    id: 7,
    name: 'notes',
    fields: [
      toOne(1, 'project', 'projects'),
      toOne(2, 'person', 'people'),
      lookup(3, 'p_name', 'project', 'name'),
      lookup(4, 'p_company', 'project', 'company_name'),
      lookup(5, 'p_region', 'project', 'region_name'),
      lookup(6, 'p_entries', 'project', 'entry_count'),
      lookup(7, 'p_hours', 'project', 'hours'),
      lookup(8, 'p_max', 'project', 'max_hours'),
      lookup(9, 'p_labels', 'project', 'label_names'),
      lookup(10, 'p_siblings', 'project', 'company_projects'),
      field(11, 'p_name_open', {
        type: 'lookup',
        relationshipField: 'project',
        relatedField: 'name',
        filters: { field: 'status', operator: 'equals', value: 'open' },
      }),
      lookup(12, 'p_skip', 'person', 'skip_name'),
    ],
  },
] as unknown as readonly Table[]

const roadNamed = (name: string): Table => roads.find((table) => table.name === name) as Table

/** A chain of `length` links, each table looking up the next one's lookup. */
const chain = (length: number): readonly Table[] =>
  Array.from({ length: length + 1 }, (_, index) => ({
    id: index + 1,
    name: `t${String(index)}`,
    fields: [
      text(1, 'label'),
      ...(index < length
        ? [
            toOne(2, 'next', `t${String(index + 1)}`),
            lookup(3, 'far', 'next', index + 1 < length ? 'far' : 'label'),
          ]
        : []),
    ],
  })) as unknown as readonly Table[]

/** The relation holding a table's stored rows. */
const relationOf = (table: Table): string =>
  shouldUseView(table) ? `${table.name}_base` : table.name

/** The columns a table stores: every field but the computed ones and the links held elsewhere. */
const storedColumns = (table: Table): readonly string[] =>
  table.fields
    .filter(
      (f) =>
        !['lookup', 'rollup', 'count'].includes(f.type) &&
        !(
          f.type === 'relationship' &&
          ['one-to-many', 'many-to-many'].includes(
            String((f as { relationType?: string }).relationType)
          )
        )
    )
    .map((f) => f.name)

describe.each(['sqlite', 'postgres'] as const)('every road over base tables (%s)', (dialect) => {
  const viewSql = (name: string, all: readonly Table[] = roads): string =>
    generateLookupViewSQL(all.find((table) => table.name === name) as Table, all, dialect)

  test.each(['companies', 'projects', 'people', 'notes'])(
    '%s reads no related view and joins each relationship once',
    (name) => {
      const sql = viewSql(name)
      const views = viewNamesOf(roads)
      expect(relationsRead(sql).filter((relation) => views.has(relation))).toEqual([])
      const joined = joinedRelationships(sql)
      expect(joined.length).toBe(new Set(joined).size)
    }
  )

  test('a list read through a joined row aggregates base rows, the live ones only', () => {
    const sql = viewSql('notes')
    // A many-to-many list: its own junction alias, derived from the base alias.
    expect(sql).toMatch(/AS (lk_[0-9a-f]{16})_j\s+INNER JOIN "?labels"? AS \1 ON/)
    expect(sql).not.toContain('junction_p_labels')
    // A related table's link back, two hops away.
    expect(sql).toMatch(/FROM "?projects_base"? AS (lk_[0-9a-f]{16})\s+WHERE \1\.company = /)
  })

  test('a filtered lookup through a key reads its row in a subquery, whatever its trash state', () => {
    const sql = viewSql('notes')
    const filtered =
      /\(\s*SELECT \S+\s+FROM "?projects_base"? AS (lk_[0-9a-f]{16})\s+WHERE \1\.id = base\.("?)project\2 AND ([^)]*)\)/.exec(
        sql
      )
    expect(filtered?.[3]).toContain(`status`)
    expect(filtered?.[3]).not.toContain('deleted_at')
  })

  test('a lookup of a count or a rollup through a joined row is NULL when no live row is joined', () => {
    const sql = viewSql('notes')
    const project = baseAliasOf('/project')
    // Three aggregates through `project`: the count and both rollups.
    expect(sql.split(`CASE WHEN ${project}.id IS NOT NULL THEN COALESCE(`)).toHaveLength(4)
  })

  test("a lookup through a related table's own rows keeps that table's self read", () => {
    const sql = viewSql('notes')
    const manager = baseAliasOf('/person/manager')
    expect(sql).toContain(
      `LEFT JOIN people_base AS ${manager} ON ${manager}.id = ${baseAliasOf('/person')}.manager`
    )
    // The inner hop: no trash check, as the people view's own column has.
    expect(sql).toMatch(
      /SELECT people_self_0\."?name"? FROM "?people_base"? AS people_self_0 WHERE people_self_0\.id = lk_[0-9a-f]{16}\."?manager"?\)/
    )
  })

  test('a filter naming a field the related table computes keeps the lookup on its view', () => {
    const withComputedFilter = [
      ...roads.filter((table) => table.name !== 'notes'),
      {
        id: 7,
        name: 'notes',
        fields: [
          toOne(1, 'project', 'projects'),
          field(2, 'p_busy', {
            type: 'lookup',
            relationshipField: 'project',
            relatedField: 'name',
            filters: { field: 'entry_count', operator: 'greaterThan', value: 1 },
          }),
        ],
      },
    ] as unknown as readonly Table[]
    expect(relationsRead(viewSql('notes', withComputedFilter))).toContain('projects')
  })

  test('a chain deeper than eight links stays on the views, a shorter one does not', () => {
    expect(relationsRead(viewSql('t0', chain(8))).filter((name) => name === 't1')).toEqual([])
    expect(relationsRead(viewSql('t0', chain(10)))).toContain('t1')
  })

  test('aliases are deterministic, 64 bits wide, and distinct per path', () => {
    const paths = roads.flatMap((table) => table.fields.map((f) => `/${table.name}/${f.name}`))
    const aliases = paths.map(baseAliasOf)
    expect(aliases.every((alias) => /^lk_[0-9a-f]{16}$/.test(alias))).toBe(true)
    expect(new Set(aliases).size).toBe(paths.length)
    expect(baseAliasOf('/project')).toBe(baseAliasOf('/project'))
  })
})

/**
 * The values themselves, on a real SQLite database built from the generated
 * views: a linked row that is live, trashed, missing (a key naming no row) or
 * absent (no key), at each hop. Each expectation is what reading the related
 * views themselves would give.
 */
describe('values over base tables (sqlite)', () => {
  const db = new Database(':memory:')

  beforeAll(() => {
    roads.forEach((table) => {
      const columns = ['id INTEGER PRIMARY KEY', 'deleted_at TEXT', ...storedColumns(table)]
      db.run(`CREATE TABLE ${relationOf(table)} (${columns.join(', ')})`)
    })
    const projects = roadNamed('projects')
    const junction = generateJunctionTableName(projects, { name: 'labels', relatedTable: 'labels' })
    const [projectKey, labelKey] = junctionKeyColumns('projects', 'labels')
    db.run(`CREATE TABLE ${junction} (${projectKey} INTEGER, ${labelKey} INTEGER)`)
    roads.filter(shouldUseView).forEach((table) => {
      db.run(generateLookupViewSQL(table, roads, 'sqlite'))
    })
    const trashed = `'2026-01-01'`
    ;[
      `INSERT INTO regions VALUES (1, NULL, 'north'), (2, ${trashed}, 'south')`,
      `INSERT INTO labels VALUES (1, NULL, 'red'), (2, ${trashed}, 'blue'), (3, NULL, 'green')`,
      `INSERT INTO companies_base VALUES (1, NULL, 'acme', 1), (2, NULL, 'beta', 2), (3, ${trashed}, 'gone', 1)`,
      `INSERT INTO projects_base VALUES (1, NULL, 'p1', 'open', 1), (2, NULL, 'p2', 'open', 2),
         (3, NULL, 'p3', 'open', 3), (4, ${trashed}, 'p4', 'open', 1), (5, NULL, 'p5', 'closed', NULL),
         (6, NULL, 'p6', 'open', 1)`,
      `INSERT INTO entries VALUES (1, NULL, 1, 2.0), (2, NULL, 1, 3.0), (3, ${trashed}, 1, 5.0),
         (4, NULL, 2, 1.5), (5, NULL, 4, 4.0)`,
      `INSERT INTO ${junction} VALUES (1, 1), (1, 2), (1, 3), (2, 2)`,
      `INSERT INTO people_base VALUES (1, ${trashed}, 'ann', NULL), (2, NULL, 'bob', 1),
         (3, NULL, 'cid', 2), (4, NULL, 'dan', 5), (5, ${trashed}, 'eve', 2)`,
      `INSERT INTO notes_base VALUES (1, NULL, 1, 3), (2, NULL, 2, 4), (3, NULL, 3, 1),
         (4, NULL, 4, NULL), (5, NULL, 5, NULL), (6, NULL, 6, NULL), (7, NULL, NULL, NULL),
         (8, NULL, 999, 999)`,
    ].forEach((statement) => db.run(statement))
  })

  afterAll(() => db.close())

  const none = {
    p_name: null,
    p_company: null,
    p_region: null,
    p_entries: null,
    p_hours: null,
    p_max: null,
    p_labels: null,
    p_siblings: null,
    p_name_open: null,
    p_skip: null,
  }

  test.each([
    // Live at every hop; a trashed entry, label and sibling project left out.
    [
      1,
      {
        p_name: 'p1',
        p_company: 'acme',
        p_region: 'north',
        p_entries: 2,
        p_hours: 5,
        p_max: 3,
        p_labels: 'green, red',
        p_siblings: 'p1, p6',
        p_name_open: 'p1',
        p_skip: 'ann',
      },
    ],
    // A trashed region two hops away, a list of trashed labels only; a trashed manager hop.
    [
      2,
      {
        p_name: 'p2',
        p_company: 'beta',
        p_region: null,
        p_entries: 1,
        p_hours: 1.5,
        p_max: 1.5,
        p_labels: null,
        p_siblings: 'p2',
        p_name_open: 'p2',
        p_skip: null,
      },
    ],
    // A trashed company one hop away; a live project with no live entry counts 0.
    [3, { ...none, p_name: 'p3', p_entries: 0, p_hours: 0, p_name_open: 'p3' }],
    // A trashed project: NULL everywhere — its count too — but the filtered lookup reads it.
    [4, { ...none, p_name_open: 'p4' }],
    // No company; a closed project fails the filter.
    [5, { ...none, p_name: 'p5', p_entries: 0, p_hours: 0 }],
    [
      6,
      {
        ...none,
        p_name: 'p6',
        p_company: 'acme',
        p_region: 'north',
        p_entries: 0,
        p_hours: 0,
        p_siblings: 'p1, p6',
        p_name_open: 'p6',
      },
    ],
    // No key, and a key naming no row.
    [7, none],
    [8, none],
  ] as const)('note %i', (id, expected) => {
    const row = db.query(`SELECT * FROM notes WHERE id = ?`).get(id) as Record<string, unknown>
    expect(Object.fromEntries(Object.keys(expected).map((key) => [key, row[key]]))).toEqual(
      expected
    )
  })
})
