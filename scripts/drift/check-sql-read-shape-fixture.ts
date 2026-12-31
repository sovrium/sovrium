/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The purpose-built half of the `SQL Read Shape` corpus: tables that carry
 * every road a computed field reads a related table by, and every named
 * fallback, so the census reads each shape whatever the templates happen to
 * use. Written as a config author writes them (encoded) and decoded through
 * the real `TablesSchema` by the check, so an invalid shape cannot hide here.
 *
 * Each app is a list of tables compiled on its own, as one app's views are.
 */

/** One fixture app: a name for the census and its encoded tables. */
export interface FixtureApp {
  readonly name: string
  readonly tables: readonly unknown[]
}

const field = (id: number, name: string, rest: Record<string, unknown>) => ({ id, name, ...rest })
const text = (id: number, name: string) => field(id, name, { type: 'single-line-text' })
const toOne = (id: number, name: string, relatedTable: string) =>
  field(id, name, { type: 'relationship', relatedTable, relationType: 'many-to-one' })
const lookup = (id: number, name: string, relationshipField: string, relatedField: string) =>
  field(id, name, { type: 'lookup', relationshipField, relatedField })
const toMany = (id: number, name: string, relatedTable: string, reciprocalField: string) =>
  field(id, name, {
    type: 'relationship',
    relatedTable,
    relationType: 'one-to-many',
    reciprocalField,
  })

/**
 * Every base road: a lookup through a key, a lookup of a lookup (three hops),
 * of a count, of a rollup, of a many-to-many list, of a related table's link
 * back, a filtered lookup, a lookup through the table's own rows read from
 * another table, counts and rollups over a one-to-many link, a key column
 * whose name is a reserved word (quoted in the SQL), and a view-only formula
 * over computed columns (the layered CTE shape).
 */
const roads: FixtureApp = {
  name: 'fixture:roads',
  tables: [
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
        toMany(7, 'entries', 'entries', 'project'),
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
        field(13, 'hours_left', {
          type: 'formula',
          formula: 'max_hours - hours',
          resultType: 'decimal',
        }),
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
        toOne(3, 'action', 'companies'),
        lookup(4, 'p_name', 'project', 'name'),
        lookup(5, 'p_company', 'project', 'company_name'),
        lookup(6, 'p_region', 'project', 'region_name'),
        lookup(7, 'p_entries', 'project', 'entry_count'),
        lookup(8, 'p_hours', 'project', 'hours'),
        lookup(9, 'p_max', 'project', 'max_hours'),
        lookup(10, 'p_labels', 'project', 'label_names'),
        lookup(11, 'p_siblings', 'project', 'company_projects'),
        field(12, 'p_name_open', {
          type: 'lookup',
          relationshipField: 'project',
          relatedField: 'name',
          filters: { field: 'status', operator: 'equals', value: 'open' },
        }),
        lookup(13, 'p_skip', 'person', 'skip_name'),
        lookup(14, 'action_owner', 'action', 'name'),
        lookup(15, 'action_region', 'action', 'region_name'),
      ],
    },
  ],
}

/**
 * The named fallbacks, one of each reason: a lookup of a formula its table
 * computes at read, a lookup filtered on a field its related table does not
 * store, and a chain deeper than eight links.
 */
const fallbacks: FixtureApp = {
  name: 'fixture:fallbacks',
  tables: [
    ...roads.tables.filter((table) => (table as { name: string }).name !== 'notes'),
    {
      id: 7,
      name: 'notes',
      fields: [
        toOne(1, 'project', 'projects'),
        lookup(2, 'p_hours_left', 'project', 'hours_left'),
        field(3, 'p_busy', {
          type: 'lookup',
          relationshipField: 'project',
          relatedField: 'name',
          filters: { field: 'entry_count', operator: 'greaterThan', value: 1 },
        }),
        lookup(4, 'p_name', 'project', 'name'),
      ],
    },
  ],
}

/**
 * A table keyed on two columns, `day` and `room`, with a lookup and a count
 * through a key. A list page of it keeps the view (`keyedByIdAlone`), but a
 * figure over its computed columns reads the stored rows: its
 * `aggregate-relation` reads are held by the same rules as any other table's.
 */
const compositeKey: FixtureApp = {
  name: 'fixture:composite-key',
  tables: [
    { id: 1, name: 'rooms_people', fields: [text(1, 'name'), text(2, 'region')] },
    {
      id: 2,
      name: 'bookings',
      primaryKey: { type: 'composite', fields: ['day', 'room'] },
      fields: [
        field(1, 'day', { type: 'single-line-text', required: true }),
        field(2, 'room', { type: 'single-line-text', required: true }),
        toOne(3, 'owner', 'rooms_people'),
        lookup(4, 'owner_region', 'owner', 'region'),
        field(5, 'owner_count', { type: 'count', relationshipField: 'owner' }),
      ],
    },
  ],
}

/** A chain of `length` links, each table looking up the next one's lookup. */
const chain = (name: string, length: number): FixtureApp => ({
  name,
  tables: Array.from({ length: length + 1 }, (_, index) => ({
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
  })),
})

export const FIXTURE_APPS: readonly FixtureApp[] = [
  roads,
  fallbacks,
  compositeKey,
  // Eight links: the deepest chain read from base rows.
  chain('fixture:chain-8', 8),
  // Ten links: past the depth limit, so the top of the chain stays on the views.
  chain('fixture:chain-10', 10),
]
