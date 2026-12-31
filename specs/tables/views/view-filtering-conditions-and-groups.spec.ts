/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  eachDialect,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures'
import { captureCliCommand } from '@/specs/fixtures/cli'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'

/**
 * E2E Tests for Table Views — Filtering Conditions and Groups
 *
 * Source: src/domain/models/app/tables/views/index.ts
 *
 * Scope: what a declared `filters` block MEANS — which records a condition admits per operator, how
 * `and`/`or` groups compose and nest, which filters are refused at boot, and that a filter reaches
 * the database identically on both engines. Declaring a view at all (schema validity, default view,
 * field visibility, groupBy, sorts) lives in the sibling
 * view-definition-schema-and-sorting.spec.ts.
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (22 tests)
 * 2. @regression tests - six siblings (workflow + cross-dialect compilation
 *    + the empty rule + notIn + valueless conditions + checkbox literals); coverage is COLLECTIVE
 */

/**
 * The inbox of APP-TABLES-VIEWS-019: tickets with a multi-select of labels and
 * a JSON payload, and three views reading their emptiness. The rule under test
 * is the one every surface shares: missing, NULL, `''`, `[]` and `{}` are
 * empty; nothing else is.
 */
const emptyRuleInboxApp = () =>
  ({
    name: 'test-app',
    tables: [
      {
        id: 1,
        name: 'tickets',
        fields: [
          { id: 1, name: 'subject', type: 'single-line-text' },
          { id: 2, name: 'labels', type: 'multi-select', options: ['billing', 'bug', 'urgent'] },
          { id: 3, name: 'payload', type: 'json' },
        ],
        views: [
          {
            id: 'unlabelled',
            name: 'Unlabelled',
            filters: { field: 'labels', operator: 'isEmpty', value: null },
          },
          {
            id: 'no_payload',
            name: 'No payload',
            filters: { field: 'payload', operator: 'isEmpty', value: null },
          },
          {
            id: 'with_payload',
            name: 'With payload',
            filters: { field: 'payload', operator: 'isNotEmpty', value: null },
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  }) as const

/**
 * Six tickets, one per boundary. An empty multi-select is `{}` in a PostgreSQL
 * TEXT[] and `[]` in the JSON text SQLite stores; a JSON literal reads the same
 * on both engines.
 */
const emptyRuleInboxSeed = (dialect: 'postgres' | 'sqlite'): string[] => {
  const noLabels = dialect === 'postgres' ? "'{}'" : "'[]'"
  const bugLabel = dialect === 'postgres' ? "'{bug}'" : `'["bug"]'`
  return [
    `INSERT INTO tickets (subject, labels, payload) VALUES
       ('Invoice twice',    ${noLabels}, '{}'),
       ('Login loop',       ${bugLabel}, '[]'),
       ('Refund pending',   NULL,        NULL),
       ('Export times out', ${bugLabel}, '{"browser": null}'),
       ('Blank attachment', ${bugLabel}, '[null]'),
       ('Wrong VAT',        ${bugLabel}, '{"browser": "Firefox"}')`,
  ]
}

/**
 * The pipeline of APP-TABLES-VIEWS-020: five deals, two closed (Won, Lost), two
 * open, and one whose stage nobody has set yet. `open_deals` leaves the closed stages out with
 * `notIn`.
 */
const openDealsPipelineApp = () =>
  ({
    name: 'test-app',
    tables: [
      {
        id: 1,
        name: 'deals',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'stage', type: 'single-line-text' },
        ],
        views: [
          {
            id: 'open_deals',
            name: 'Open deals',
            filters: { field: 'stage', operator: 'notIn', value: ['Won', 'Lost'] },
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  }) as const

const OPEN_DEALS_SEED = [
  `INSERT INTO deals (title, stage) VALUES
     ('Northwind renewal', 'Prospect'),
     ('Tidewater onboarding', 'Won'),
     ('Lumen analytics add-on', 'Negotiation'),
     ('Cardinal fleet tracking', 'Lost'),
     ('Helios intake', NULL)`,
]

/**
 * The tracker of APP-TABLES-VIEWS-021..023: views whose `isEmpty` /
 * `isNotEmpty` conditions carry NO `value` key — the shape the manual
 * documents (« `isEmpty` and `isNotEmpty` take no `value` ») and the schema
 * accepts. Each view's correct rows differ from what the view would list if
 * the valueless condition were dropped, so a dropped condition cannot pass.
 */
const valuelessFilterTrackerApp = () =>
  ({
    name: 'test-app',
    tables: [
      {
        id: 1,
        name: 'tracker_tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'status', type: 'single-line-text' },
          { id: 3, name: 'assignee', type: 'single-line-text' },
        ],
        views: [
          {
            id: 'unassigned',
            name: 'Unassigned',
            filters: { field: 'assignee', operator: 'isEmpty' },
          },
          {
            id: 'assigned',
            name: 'Assigned',
            filters: { field: 'assignee', operator: 'isNotEmpty' },
          },
          {
            // status = 'active' AND assignee is empty
            id: 'active_unassigned',
            name: 'Active and unassigned',
            filters: {
              and: [
                { field: 'status', operator: 'equals', value: 'active' },
                { field: 'assignee', operator: 'isEmpty' },
              ],
            },
          },
          {
            // assignee is not empty OR status = 'blocked'
            id: 'assigned_or_blocked',
            name: 'Assigned or blocked',
            filters: {
              or: [
                { field: 'assignee', operator: 'isNotEmpty' },
                { field: 'status', operator: 'equals', value: 'blocked' },
              ],
            },
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  }) as const

/** Six tasks: assigned, unassigned by NULL and by empty text, across three statuses. */
const VALUELESS_FILTER_TRACKER_SEED = [
  `INSERT INTO tracker_tasks (title, status, assignee) VALUES
     ('Alpha',   'active',  'Maya'),
     ('Beta',    'active',  NULL),
     ('Gamma',   'active',  ''),
     ('Delta',   'done',    NULL),
     ('Epsilon', 'done',    'Noor'),
     ('Zeta',    'blocked', NULL)`,
]

/**
 * The release checklist of APP-TABLES-VIEWS-024: one view per way an author
 * writes "ticked" or "unticked" against a checkbox. PostgreSQL compares no boolean with an integer,
 * and SQLite stores the checkbox as 1/0, so each spelling is read as yes or no before it reaches
 * the engine.
 */
const checkboxLiteralViewsApp = () =>
  ({
    name: 'test-app',
    tables: [
      {
        id: 1,
        name: 'release_checklist',
        fields: [
          { id: 1, name: 'item', type: 'single-line-text' },
          { id: 2, name: 'owner', type: 'single-line-text' },
          { id: 3, name: 'done', type: 'checkbox' },
        ],
        views: [
          {
            id: 'done_by_one',
            name: 'Done (1)',
            filters: { field: 'done', operator: 'equals', value: 1 },
          },
          {
            id: 'open_by_zero',
            name: 'Open (0)',
            filters: { field: 'done', operator: 'equals', value: 0 },
          },
          {
            id: 'done_by_true',
            name: 'Done (true)',
            filters: { field: 'done', operator: 'equals', value: true },
          },
          {
            id: 'done_by_word',
            name: 'Done ("true")',
            filters: { field: 'done', operator: 'equals', value: 'true' },
          },
          {
            id: 'open_by_letter',
            name: 'Open ("f")',
            filters: { field: 'done', operator: 'equals', value: 'f' },
          },
          {
            // owner = 'Maya' AND done = 0 — the literal inside a group
            id: 'maya_open',
            name: 'Maya, still open',
            filters: {
              and: [
                { field: 'owner', operator: 'equals', value: 'Maya' },
                { field: 'done', operator: 'equals', value: 0 },
              ],
            },
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  }) as const

/** Five checklist items: two ticked, three not, across two owners. */
const CHECKBOX_LITERAL_SEED = [
  `INSERT INTO release_checklist (item, owner, done) VALUES
     ('Tag the release',        'Maya', TRUE),
     ('Write the changelog',    'Maya', FALSE),
     ('Notify the customers',   'Noor', FALSE),
     ('Rotate the signing key', 'Noor', TRUE),
     ('Update the status page', 'Maya', FALSE)`,
]

/**
 * The account tracker of APP-TABLES-VIEWS-025: a count and a rollup whose
 * `filters` compare the related invoices' `paid` checkbox with `1` and with
 * `'true'` — the relational builders share the view's condition compiler.
 */
const checkboxLiteralRelationalApp = () =>
  ({
    name: 'test-app',
    tables: [
      {
        id: 1,
        name: 'accounts',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            id: 2,
            name: 'invoices',
            type: 'relationship',
            relatedTable: 'invoices',
            relationType: 'one-to-many',
            foreignKey: 'account',
          },
          {
            id: 3,
            name: 'paid_invoices',
            type: 'count',
            relationshipField: 'invoices',
            filters: { field: 'paid', operator: 'equals', value: 1 },
          },
          {
            id: 4,
            name: 'paid_amount',
            type: 'rollup',
            relationshipField: 'invoices',
            relatedField: 'amount',
            aggregation: 'SUM',
            filters: { field: 'paid', operator: 'equals', value: 'true' },
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
      {
        id: 2,
        name: 'invoices',
        fields: [
          { id: 1, name: 'number', type: 'single-line-text' },
          { id: 2, name: 'amount', type: 'integer' },
          { id: 3, name: 'paid', type: 'checkbox' },
          {
            id: 4,
            name: 'account',
            type: 'relationship',
            relatedTable: 'accounts',
            relationType: 'many-to-one',
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  }) as const

/** One account, three invoices: two paid (1 200 + 300), one unpaid (800). */
const CHECKBOX_LITERAL_RELATIONAL_SEED = [
  `INSERT INTO accounts (name) VALUES ('Northwind Traders')`,
  `INSERT INTO invoices (number, amount, paid, account) VALUES
     ('INV-1041', 1200, TRUE,  1),
     ('INV-1042',  800, FALSE, 1),
     ('INV-1043',  300, TRUE,  1)`,
]

/**
 * The two views of APP-TABLES-VIEWS-009..010: a bare condition (the arm the
 * filter grammar lists first, with no wrapper) and a group inside a group.
 */
const filterCompilationApp = () =>
  ({
    name: 'test-app',
    tables: [
      {
        id: 1,
        name: 'bare_tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'status', type: 'single-line-text' },
        ],
        views: [
          {
            id: 'bare_active',
            name: 'Bare Active',
            // The arm `ViewFilterNodeSchema` lists first: no wrapper.
            filters: { field: 'status', operator: 'equals', value: 'active' },
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
      {
        id: 2,
        name: 'nested_tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'status', type: 'single-line-text' },
          { id: 3, name: 'priority', type: 'single-line-text' },
        ],
        views: [
          {
            // status = 'active' AND (priority = 'high' OR priority = 'urgent')
            id: 'nested_precedence',
            name: 'Nested Precedence',
            filters: {
              and: [
                { field: 'status', operator: 'equals', value: 'active' },
                {
                  or: [
                    { field: 'priority', operator: 'equals', value: 'high' },
                    { field: 'priority', operator: 'equals', value: 'urgent' },
                  ],
                },
              ],
            },
          },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
  }) as const

/**
 * Every view the regression reads on both engines without a reader — the
 * empty rule, `notIn`, the valueless conditions and the compiled groups — in
 * one app, so one boot serves the four stories. Table and view names are
 * distinct across the four; only the table ids are renumbered.
 */
const filtersOnBothEnginesApp = () => ({
  name: 'test-app',
  tables: [
    ...emptyRuleInboxApp().tables,
    ...openDealsPipelineApp().tables,
    ...valuelessFilterTrackerApp().tables,
    ...filterCompilationApp().tables,
  ].map((table, index) => ({ ...table, id: index + 1 })),
})

/** The checklist views and the account tracker of -024 and -025, booted once. */
const checkboxLiteralUnionApp = () => ({
  name: 'test-app',
  tables: [...checkboxLiteralViewsApp().tables, ...checkboxLiteralRelationalApp().tables].map(
    (table, index) => ({ ...table, id: index + 1 })
  ),
})

test.describe('US-TABLES-VIEWS-FILTERING: View Filtering Conditions and Groups', () => {
  test(
    'APP-TABLES-VIEWS-001: should filter records by condition when view has filter configuration (status = active)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: view with filter configuration (status = 'active')
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'title', type: 'single-line-text' },
              { id: 3, name: 'status', type: 'single-line-text' },
              { id: 4, name: 'priority', type: 'integer' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'active_tasks',
                name: 'Active Tasks',
                filters: {
                  and: [
                    {
                      field: 'status',
                      operator: 'equals',
                      value: 'active',
                    },
                  ],
                },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO tasks (title, status, priority) VALUES ('Task 1', 'active', 1), ('Task 2', 'completed', 2), ('Task 3', 'active', 3)",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: view returns only filtered records

      // View filters records automatically
      const viewRecords = await executeQuery('SELECT * FROM active_tasks ORDER BY id')
      // THEN: assertion
      expect(viewRecords.rows).toHaveLength(2)
      expect(viewRecords.rows).toEqual([
        expect.objectContaining({ title: 'Task 1', status: 'active' }),
        expect.objectContaining({ title: 'Task 3', status: 'active' }),
      ])

      // Completed tasks excluded from view
      const completedInView = await executeQuery(
        "SELECT * FROM active_tasks WHERE status = 'completed'"
      )
      // THEN: assertion
      expect(completedInView.rows).toHaveLength(0)
    }
  )

  test(
    'APP-TABLES-VIEWS-002: should combine conditions with AND operator when view has multiple AND conditions (status = active AND priority > 2)',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: view with multiple AND conditions (status = 'active' AND priority > 2)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'projects',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'status', type: 'single-line-text' },
              { id: 4, name: 'priority', type: 'integer' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'high_priority_active',
                name: 'High Priority Active',
                filters: {
                  and: [
                    {
                      field: 'status',
                      operator: 'equals',
                      value: 'active',
                    },
                    {
                      field: 'priority',
                      operator: 'greaterThan',
                      value: 2,
                    },
                  ],
                },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO projects (name, status, priority) VALUES ('Project A', 'active', 1), ('Project B', 'active', 3), ('Project C', 'completed', 3)",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: view combines conditions with AND operator

      // View returns only records matching ALL conditions
      const viewRecords = await executeQuery('SELECT * FROM high_priority_active')
      // THEN: assertion
      expect(viewRecords.rowCount).toBe(1)
      expect(viewRecords.name).toBe('Project B')

      // Project A excluded (priority not > 2)
      const projectA = await executeQuery(
        "SELECT * FROM high_priority_active WHERE name = 'Project A'"
      )
      // THEN: assertion
      expect(projectA.rowCount).toBe(0)

      // Project C excluded (status not active)
      const projectC = await executeQuery(
        "SELECT * FROM high_priority_active WHERE name = 'Project C'"
      )
      // THEN: assertion
      expect(projectC.rowCount).toBe(0)
    }
  )

  test(
    'APP-TABLES-VIEW-CONDITION-001: should pass only records with exact field value match when a condition has equals operator and matching value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a condition with equals operator and matching value
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'users',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'status', type: 'single-line-text' },
              { id: 3, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'active_users',
                name: 'Active Users',
                filters: {
                  and: [{ field: 'status', operator: 'equals', value: 'active' }],
                },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO users (name, status) VALUES ('Alice', 'active'), ('Bob', 'inactive'), ('Charlie', 'active')",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: only records with exact field value match are included

      // View returns only records where status equals 'active'
      const viewRecords = await executeQuery('SELECT name, status FROM active_users ORDER BY id')
      // THEN: assertion
      expect(viewRecords.rows).toHaveLength(2)
      expect(viewRecords.rows).toEqual([
        { name: 'Alice', status: 'active' },
        { name: 'Charlie', status: 'active' },
      ])
    }
  )

  test(
    'APP-TABLES-VIEW-CONDITION-002: should pass records with substring match when a condition has contains operator on text field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a condition with contains operator on text field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'test_products',
                name: 'Test Products',
                filters: {
                  and: [{ field: 'name', operator: 'contains', value: 'test' }],
                },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO products (name) VALUES ('test product'), ('production item'), ('another test')",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: records with substring match are included

      // View returns records where name contains 'test'
      const viewRecords = await executeQuery('SELECT name FROM test_products ORDER BY id')
      // THEN: assertion
      expect(viewRecords.rows).toHaveLength(2)
      expect(viewRecords.rows).toEqual([{ name: 'test product' }, { name: 'another test' }])
    }
  )

  test(
    'APP-TABLES-VIEW-CONDITION-003: should pass only records with field value greater than specified value when a condition has greaterThan operator on numeric field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a condition with greaterThan operator on numeric field
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'employees',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'age', type: 'integer' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'adults',
                name: 'Adults',
                filters: {
                  and: [{ field: 'age', operator: 'greaterThan', value: 18 }],
                },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO employees (name, age) VALUES ('Alice', 25), ('Bob', 17), ('Charlie', 30), ('Diana', 16)",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: only records with age greater than 18 are included

      // View returns records where age > 18
      const viewRecords = await executeQuery('SELECT name, age FROM adults ORDER BY id')
      // THEN: assertion
      expect(viewRecords.rows).toHaveLength(2)
      expect(viewRecords.rows).toEqual([
        { name: 'Alice', age: 25 },
        { name: 'Charlie', age: 30 },
      ])
    }
  )

  test(
    'APP-TABLES-VIEW-CONDITION-004: should pass only records where field is null or empty when a condition has isEmpty operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a condition with isEmpty operator
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 4,
            name: 'contacts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'email', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'no_email',
                name: 'No Email',
                filters: {
                  and: [{ field: 'email', operator: 'isEmpty', value: null }],
                },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO contacts (name, email) VALUES ('Alice', 'alice@example.com'), ('Bob', NULL), ('Charlie', ''), ('Diana', 'diana@example.com')",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: only records where email is null or empty are included

      // View returns records where email is empty
      const viewRecords = await executeQuery('SELECT name, email FROM no_email ORDER BY id')
      // THEN: assertion
      expect(viewRecords.rows).toHaveLength(2)
      expect(viewRecords.rows[0].name).toBe('Bob')
      expect(viewRecords.rows[1].name).toBe('Charlie')
    }
  )

  test(
    'APP-TABLES-VIEW-CONDITION-005: should pass records where field matches any value in the array when a condition has in operator and array of values',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a condition with in operator and array of values
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'items',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
              { id: 3, name: 'category', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'tech_items',
                name: 'Tech Items',
                filters: {
                  and: [
                    {
                      field: 'category',
                      operator: 'in',
                      value: ['electronics', 'computers', 'phones'],
                    },
                  ],
                },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO items (name, category) VALUES ('Laptop', 'computers'), ('Chair', 'furniture'), ('Phone', 'phones'), ('Desk', 'furniture'), ('Tablet', 'electronics')",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: records where category matches any value in array are included

      // View returns records where category is in ['electronics', 'computers', 'phones']
      const viewRecords = await executeQuery('SELECT name, category FROM tech_items ORDER BY id')
      // THEN: assertion
      expect(viewRecords.rows).toHaveLength(3)
      expect(viewRecords.rows).toEqual([
        { name: 'Laptop', category: 'computers' },
        { name: 'Phone', category: 'phones' },
        { name: 'Tablet', category: 'electronics' },
      ])
    }
  )

  test(
    'APP-TABLES-VIEW-CONDITION-006: contains, startsWith and endsWith read %, _ and \\ in their value as the characters themselves, never as wildcards or an escape',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a shop's coupon table and three views whose text values carry
      // the characters a SQL LIKE pattern treats specially
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 12,
            name: 'coupons',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'label', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'half_price',
                name: 'Half price',
                filters: { and: [{ field: 'label', operator: 'contains', value: '50%' }] },
              },
              {
                id: 'code_a_b',
                name: 'Code A_B',
                filters: { and: [{ field: 'label', operator: 'startsWith', value: 'a_b' }] },
              },
              {
                id: 'backslash_codes',
                name: 'Backslash codes',
                filters: { and: [{ field: 'label', operator: 'endsWith', value: 'k\\slash' }] },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })
      await executeQuery([
        "INSERT INTO coupons (label) VALUES ('Sale 50% off'), ('Sale 5000 off'), ('a_b spring'), ('axb spring'), ('back\\slash'), ('kslash')",
      ])

      // WHEN: each view is read
      const labels = async (view: string): Promise<readonly unknown[]> =>
        (await executeQuery(`SELECT label FROM ${view} ORDER BY id`)).rows.map(
          (row) => (row as { label: unknown }).label
        )

      // THEN: `50%` matches only the label holding "50%", not "5000" — a bare
      // % in the pattern would match any run of characters after "50"
      expect(await labels('half_price')).toEqual(['Sale 50% off'])

      // AND: `a_b` matches only "a_b…", not "axb…" — a bare _ matches any one character
      expect(await labels('code_a_b')).toEqual(['a_b spring'])

      // AND: a backslash is a backslash — not an escape that turns `\\s` into `s`
      expect(await labels('backslash_codes')).toEqual(['back\\slash'])
    }
  )

  test(
    'APP-TABLES-VIEW-FILTERS-001: should include only records matching all conditions when filters have AND operator and multiple conditions',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: filters with AND operator and multiple conditions
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'status', type: 'single-line-text' },
              { id: 3, name: 'age', type: 'integer' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'active_adults',
                name: 'Active Adults',
                filters: {
                  and: [
                    { field: 'status', operator: 'equals', value: 'active' },
                    { field: 'age', operator: 'greaterThan', value: 18 },
                  ],
                },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO products (status, age) VALUES ('active', 25), ('active', 15), ('inactive', 20)",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: only records matching all AND conditions are included

      // View returns only records matching ALL conditions
      const viewRecords = await executeQuery('SELECT * FROM active_adults')
      // THEN: assertion
      expect(viewRecords.rows).toHaveLength(1)
      expect(viewRecords.rows[0]).toEqual(expect.objectContaining({ status: 'active', age: 25 }))
    }
  )

  test(
    'APP-TABLES-VIEW-FILTERS-002: should include records matching at least one condition when filters have OR operator',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: filters with OR operator and multiple conditions
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'priority', type: 'single-line-text' },
              { id: 3, name: 'urgent', type: 'checkbox' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'important_tasks',
                name: 'Important Tasks',
                filters: {
                  or: [
                    { field: 'priority', operator: 'equals', value: 'high' },
                    { field: 'urgent', operator: 'isTrue', value: true },
                  ],
                },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO tasks (priority, urgent) VALUES ('high', false), ('low', true), ('low', false)",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: records matching at least one OR condition are included

      // View returns records matching ANY condition
      const viewRecords = await executeQuery('SELECT * FROM important_tasks ORDER BY id')
      // THEN: assertion
      expect(viewRecords.rows).toHaveLength(2)
      // First record: high priority, not urgent
      // Second record: low priority, urgent
      expect(viewRecords.rows[0].priority).toBe('high')
      expect(viewRecords.rows[1].urgent).toBe(true)
    }
  )

  test(
    'APP-TABLES-VIEW-FILTERS-003: should use AND operator by default when filters have no operator specified',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: filters with no operator specified
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 3,
            name: 'items',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'test_view',
                name: 'Test View',
                filters: {
                  and: [{ field: 'name', operator: 'contains', value: 'test' }],
                },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery([
        "INSERT INTO items (name) VALUES ('test item'), ('production item'), ('test case')",
      ])

      // WHEN: querying the PostgreSQL VIEW
      // THEN: view filters using contains operator

      // View returns records where name contains 'test'
      const viewRecords = await executeQuery('SELECT name FROM test_view ORDER BY id')
      // THEN: assertion
      expect(viewRecords.rows).toHaveLength(2)
      expect(viewRecords.rows).toEqual([{ name: 'test item' }, { name: 'test case' }])
    }
  )

  test(
    'APP-TABLES-VIEW-FILTERS-004: should reject filter referencing non-existent field',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: View filter referencing non-existent field
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'title', type: 'single-line-text' },
              ],
              views: [
                {
                  id: 'filtered_view',
                  name: 'Filtered View',
                  filters: {
                    and: [
                      { field: 'status', operator: 'equals', value: 'active' }, // 'status' doesn't exist!
                    ],
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/field.*status.*not found|filter.*references.*non-existent.*field/i)
    }
  )

  test(
    'APP-TABLES-VIEW-FILTERS-005: should reject filter with invalid operator for field type',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: View filter with operator incompatible with field type
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'tasks',
              fields: [
                { id: 1, name: 'id', type: 'integer', required: true },
                { id: 2, name: 'is_active', type: 'checkbox' },
              ],
              views: [
                {
                  id: 'filtered_view',
                  name: 'Filtered View',
                  filters: {
                    and: [
                      { field: 'is_active', operator: 'contains', value: 'test' }, // 'contains' invalid for checkbox!
                    ],
                  },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/operator.*contains.*invalid.*checkbox|incompatible.*operator/i)
    }
  )

  test(
    'APP-TABLES-VIEW-FILTERS-006: should filter deleted records when view explicitly filters by deleted_at',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Table with view that explicitly includes deleted records (Trash view)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 5,
            name: 'contacts',
            fields: [
              { id: 1, name: 'id', type: 'integer', required: true },
              { id: 2, name: 'name', type: 'single-line-text', required: true },
              { id: 3, name: 'status', type: 'single-line-text', required: true },
              { id: 4, name: 'deleted_at', type: 'deleted-at' },
            ],
            primaryKey: { type: 'composite', fields: ['id'] },
            views: [
              {
                id: 'trash_view',
                name: 'Trash',
                filters: {
                  and: [{ field: 'deleted_at', operator: 'isNotNull', value: null }],
                },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      await executeQuery(`
        INSERT INTO contacts (id, name, status) VALUES
        (1, 'Alice', 'active'),
        (2, 'Bob', 'active')
      `)
      await executeQuery('UPDATE contacts SET deleted_at = NOW() WHERE id = 2')

      // WHEN: Database view is queried (Trash view)
      const viewRecords = await executeQuery('SELECT id, name FROM trash_view')

      // THEN: View returns only deleted records
      expect(viewRecords.id).toBe(2)
      expect(viewRecords.name).toBe('Bob')

      // THEN: Active records are excluded from trash view
      const allViewRecords = await executeQuery('SELECT COUNT(*) as count FROM trash_view')
      expect(allViewRecords.count).toBe('1')
    }
  )

  eachDialect('Filter compilation agrees on both engines', (dialect) => {
    test(
      'APP-TABLES-VIEWS-009: should filter the view when the filter is a bare condition rather than a group',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a view whose filter is a BARE condition — the arm
        // `ViewFilterNodeSchema` lists first and the config page documents, with
        // no surrounding `and`/`or` wrapper
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'bare_tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-line-text' },
                ],
                views: [
                  {
                    id: 'bare_active',
                    name: 'Bare Active',
                    filters: { field: 'status', operator: 'equals', value: 'active' },
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await executeQuery([
          "INSERT INTO bare_tasks (title, status) VALUES ('Alpha', 'active'), ('Beta', 'active'), ('Delta', 'done')",
        ])

        // WHEN: reading rows THROUGH the view
        const rows = await executeQuery('SELECT title FROM bare_active ORDER BY title')

        // THEN: the declared filter applied. Two rows, not three — which is the
        // whole point: a dropped filter yields the unfiltered table.
        expect(rows.rows).toEqual([{ title: 'Alpha' }, { title: 'Beta' }])

        // AND: the excluded row is genuinely absent, not merely reordered
        const excluded = await executeQuery("SELECT title FROM bare_active WHERE title = 'Delta'")
        expect(excluded.rows).toHaveLength(0)
      }
    )

    test(
      'APP-TABLES-VIEWS-010: should preserve grouping when a filter group holds another group',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: two views over the same rows — one nested two levels, one three.
        // `a AND (b OR c)` is neither `a AND b AND c` nor `a`, so the row sets
        // separate the correct compilation from both plausible wrong ones.
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'nested_tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'status', type: 'single-line-text' },
                  { id: 3, name: 'priority', type: 'single-line-text' },
                ],
                views: [
                  {
                    // status = 'active' AND (priority = 'high' OR priority = 'urgent')
                    id: 'nested_precedence',
                    name: 'Nested Precedence',
                    filters: {
                      and: [
                        { field: 'status', operator: 'equals', value: 'active' },
                        {
                          or: [
                            { field: 'priority', operator: 'equals', value: 'high' },
                            { field: 'priority', operator: 'equals', value: 'urgent' },
                          ],
                        },
                      ],
                    },
                  },
                  {
                    // status = 'active' AND (priority = 'low' OR (title = 'Alpha' AND priority = 'high'))
                    id: 'deep_nested',
                    name: 'Deep Nested',
                    filters: {
                      and: [
                        { field: 'status', operator: 'equals', value: 'active' },
                        {
                          or: [
                            { field: 'priority', operator: 'equals', value: 'low' },
                            {
                              and: [
                                { field: 'title', operator: 'equals', value: 'Alpha' },
                                { field: 'priority', operator: 'equals', value: 'high' },
                              ],
                            },
                          ],
                        },
                      ],
                    },
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        await executeQuery([
          `INSERT INTO nested_tasks (title, status, priority) VALUES
           ('Alpha', 'active', 'high'),
           ('Beta',  'active', 'urgent'),
           ('Gamma', 'active', 'low'),
           ('Delta', 'done',   'high')`,
        ])

        // WHEN: reading through the two-level view
        const nested = await executeQuery('SELECT title FROM nested_precedence ORDER BY title')

        // THEN: exactly the two rows the grouping selects.
        //   correct  `a AND (b OR c)` -> Alpha, Beta        (2)
        //   inner group discarded `a` -> Alpha, Beta, Gamma (3)
        //   flattened `a AND b AND c` -> none               (0)
        // Three different answers, so this cannot pass by accident.
        expect(nested.rows).toEqual([{ title: 'Alpha' }, { title: 'Beta' }])

        // AND: nesting survives a level deeper — an `and` inside an `or` inside
        // an `and`.
        //   correct               -> Alpha, Gamma (2)
        //   inner `and` discarded -> Gamma        (1)
        //   fully flattened       -> none         (0)
        const deep = await executeQuery('SELECT title FROM deep_nested ORDER BY title')
        expect(deep.rows).toEqual([{ title: 'Alpha' }, { title: 'Gamma' }])
      }
    )

    test(
      'APP-TABLES-VIEWS-019: an isEmpty view filter counts an empty list and an empty object as empty, and a list or object holding anything as a value',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a support inbox whose tickets carry a multi-select of labels and
        // a JSON payload from the form that opened them, and views listing the
        // tickets still missing one or the other
        await startServerWithSchema(emptyRuleInboxApp(), { databaseEngine: dialect })
        await executeQuery(emptyRuleInboxSeed(dialect))

        // WHEN: reading the tickets with no labels
        const unlabelled = await executeQuery('SELECT subject FROM unlabelled ORDER BY subject')

        // THEN: the empty list is empty, exactly as NULL is
        expect(unlabelled.rows).toEqual([
          { subject: 'Invoice twice' },
          { subject: 'Refund pending' },
        ])

        // WHEN: reading the tickets with no payload
        const noPayload = await executeQuery('SELECT subject FROM no_payload ORDER BY subject')

        // THEN: `{}`, `[]` and NULL are empty. An object whose key holds null
        // and a list holding a null are values, so neither is listed
        expect(noPayload.rows).toEqual([
          { subject: 'Invoice twice' },
          { subject: 'Login loop' },
          { subject: 'Refund pending' },
        ])

        // AND: the negation lists exactly the other three
        const withPayload = await executeQuery('SELECT subject FROM with_payload ORDER BY subject')
        expect(withPayload.rows).toEqual([
          { subject: 'Blank attachment' },
          { subject: 'Export times out' },
          { subject: 'Wrong VAT' },
        ])
      }
    )

    test(
      'APP-TABLES-VIEWS-020: a notIn view filter keeps the rows whose value is none of the listed values, and leaves out a row with no value',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a pipeline whose "Open deals" view leaves out the closed stages
        // with `notIn: [Won, Lost]`
        await startServerWithSchema(openDealsPipelineApp(), { databaseEngine: dialect })
        await executeQuery(OPEN_DEALS_SEED)

        // WHEN: reading the deals through the view
        const open = await executeQuery('SELECT title FROM open_deals ORDER BY title')

        // THEN: the two open deals are listed, the Won and Lost ones are not,
        // and the deal with no stage is left out as SQL's NOT IN leaves out NULL
        expect(open.rows).toEqual([
          { title: 'Lumen analytics add-on' },
          { title: 'Northwind renewal' },
        ])
      }
    )

    test(
      'APP-TABLES-VIEWS-021: an isEmpty view filter written without a value lists only the records whose field is empty',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a task tracker whose "Unassigned" view is the bare condition
        // `{ field: assignee, operator: isEmpty }` — no `value` key, as the
        // manual writes it
        await startServerWithSchema(valuelessFilterTrackerApp(), { databaseEngine: dialect })
        await executeQuery(VALUELESS_FILTER_TRACKER_SEED)

        // WHEN: reading the tasks through the view
        const unassigned = await executeQuery('SELECT title FROM unassigned ORDER BY title')

        // THEN: the four tasks with no assignee (NULL or empty text) are listed,
        // and the two assigned ones are not — a view that ignored its condition
        // lists all six
        expect(unassigned.rows).toEqual([
          { title: 'Beta' },
          { title: 'Delta' },
          { title: 'Gamma' },
          { title: 'Zeta' },
        ])
      }
    )

    test(
      'APP-TABLES-VIEWS-022: an isNotEmpty view filter written without a value lists only the records whose field holds a value',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: the same tracker, whose "Assigned" view is the bare condition
        // `{ field: assignee, operator: isNotEmpty }` with no `value` key
        await startServerWithSchema(valuelessFilterTrackerApp(), { databaseEngine: dialect })
        await executeQuery(VALUELESS_FILTER_TRACKER_SEED)

        // WHEN: reading the tasks through the view
        const assigned = await executeQuery('SELECT title FROM assigned ORDER BY title')

        // THEN: only the two assigned tasks are listed
        expect(assigned.rows).toEqual([{ title: 'Alpha' }, { title: 'Epsilon' }])
      }
    )

    test(
      'APP-TABLES-VIEWS-023: a filter group holding a condition written without a value applies that condition',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: two group views, each holding one valueless condition beside an
        // ordinary one — an `and` and an `or`
        await startServerWithSchema(valuelessFilterTrackerApp(), { databaseEngine: dialect })
        await executeQuery(VALUELESS_FILTER_TRACKER_SEED)

        // WHEN: reading the active tasks that nobody holds
        const activeUnassigned = await executeQuery(
          'SELECT title FROM active_unassigned ORDER BY title'
        )

        // THEN: both conditions apply.
        //   correct `status = active AND assignee empty` -> Beta, Gamma        (2)
        //   valueless condition dropped `status = active` -> Alpha, Beta, Gamma (3)
        expect(activeUnassigned.rows).toEqual([{ title: 'Beta' }, { title: 'Gamma' }])

        // WHEN: reading the tasks someone holds, or that are blocked
        const assignedOrBlocked = await executeQuery(
          'SELECT title FROM assigned_or_blocked ORDER BY title'
        )

        // THEN: either condition admits a row.
        //   correct                                      -> Alpha, Epsilon, Zeta (3)
        //   valueless condition dropped `status = blocked` -> Zeta               (1)
        expect(assignedOrBlocked.rows).toEqual([
          { title: 'Alpha' },
          { title: 'Epsilon' },
          { title: 'Zeta' },
        ])
      }
    )

    test(
      'APP-TABLES-VIEWS-024: a view filter comparing a checkbox with 1, 0, true, "true" or "f" lists the ticked or unticked records',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a release checklist whose views compare the `done` checkbox
        // with every spelling of yes and no the filters accept elsewhere
        await startServerWithSchema(checkboxLiteralViewsApp(), { databaseEngine: dialect })
        await executeQuery(CHECKBOX_LITERAL_SEED)

        /** The items a view lists, in order. */
        const itemsOf = async (view: string): Promise<readonly string[]> =>
          (await executeQuery(`SELECT item FROM ${view} ORDER BY item`)).rows.map(
            (row: { item: string }) => row.item
          )
        const ticked = ['Rotate the signing key', 'Tag the release']
        const unticked = ['Notify the customers', 'Update the status page', 'Write the changelog']

        // WHEN: reading the checklist through the boolean view (positive control)
        // THEN: the two ticked items
        expect(await itemsOf('done_by_true')).toEqual(ticked)

        // WHEN: reading it through the views written with a number
        // THEN: 1 lists the ticked items and 0 the unticked ones
        expect(await itemsOf('done_by_one')).toEqual(ticked)
        expect(await itemsOf('open_by_zero')).toEqual(unticked)

        // WHEN: reading it through the views written with a word or a letter
        // THEN: "true" lists the ticked items and "f" the unticked ones
        expect(await itemsOf('done_by_word')).toEqual(ticked)
        expect(await itemsOf('open_by_letter')).toEqual(unticked)

        // AND: inside a group, `done = 0` keeps Maya's two open items only
        expect(await itemsOf('maya_open')).toEqual([
          'Update the status page',
          'Write the changelog',
        ])
      }
    )

    test(
      'APP-TABLES-VIEWS-025: a count or rollup filter comparing a checkbox with 1 or "true" counts the ticked related records',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: an account whose `paid_invoices` count filters on `paid = 1`
        // and whose `paid_amount` rollup filters on `paid = "true"`
        await startServerWithSchema(checkboxLiteralRelationalApp(), { databaseEngine: dialect })
        await executeQuery(CHECKBOX_LITERAL_RELATIONAL_SEED)

        // WHEN: reading the account
        const account = await executeQuery(
          "SELECT paid_invoices, paid_amount FROM accounts WHERE name = 'Northwind Traders'"
        )

        // THEN: two of its three invoices are paid, for 1 500 — an unfiltered
        // count reads 3 and 2 300, a filter matching nothing reads 0
        expect(Number(account.paid_invoices)).toBe(2)
        expect(Number(account.paid_amount)).toBe(1500)
      }
    )
  })

  eachDialect('APP-TABLES-VIEWS-FILTERING-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-VIEWS-FILTERING-REGRESSION: developer filters a view with conditions and nested groups',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        request,
        startServerWithSchema,
        executeQuery,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        createAuthenticatedViewer,
        signIn,
        signOut,
      }) => {
        test.setTimeout(180_000)

        if (dialect === 'postgres') {
          await test.step('Setup: boot server with unioned tables schema covering all happy-path steps', async () => {
            await startServerWithSchema({
              name: 'test-app',
              tables: [
                // VIEWS-001: filter records by status='active'
                {
                  id: 1,
                  name: 'vd_001_tasks',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'title', type: 'single-line-text' },
                    { id: 3, name: 'status', type: 'single-line-text' },
                    { id: 4, name: 'priority', type: 'integer' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  views: [
                    {
                      id: 'vd_001_active_tasks',
                      name: 'Active Tasks',
                      filters: {
                        and: [{ field: 'status', operator: 'equals', value: 'active' }],
                      },
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                // VIEWS-002: AND filter (status='active' AND priority>2)
                {
                  id: 2,
                  name: 'vd_002_projects',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'name', type: 'single-line-text' },
                    { id: 3, name: 'status', type: 'single-line-text' },
                    { id: 4, name: 'priority', type: 'integer' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  views: [
                    {
                      id: 'vd_002_high_priority_active',
                      name: 'High Priority Active',
                      filters: {
                        and: [
                          { field: 'status', operator: 'equals', value: 'active' },
                          { field: 'priority', operator: 'greaterThan', value: 2 },
                        ],
                      },
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                // CONDITION-001: equals on text
                {
                  id: 3,
                  name: 'vd_c001_users',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'status', type: 'single-line-text' },
                    { id: 3, name: 'name', type: 'single-line-text' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  views: [
                    {
                      id: 'vd_c001_active_users',
                      name: 'Active Users',
                      filters: {
                        and: [{ field: 'status', operator: 'equals', value: 'active' }],
                      },
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                // CONDITION-002: contains on text
                {
                  id: 4,
                  name: 'vd_c002_products',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'name', type: 'single-line-text' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  views: [
                    {
                      id: 'vd_c002_test_products',
                      name: 'Test Products',
                      filters: {
                        and: [{ field: 'name', operator: 'contains', value: 'test' }],
                      },
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                // CONDITION-003: greaterThan on integer
                {
                  id: 5,
                  name: 'vd_c003_employees',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'name', type: 'single-line-text' },
                    { id: 3, name: 'age', type: 'integer' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  views: [
                    {
                      id: 'vd_c003_adults',
                      name: 'Adults',
                      filters: {
                        and: [{ field: 'age', operator: 'greaterThan', value: 18 }],
                      },
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                // CONDITION-004: isEmpty on text
                {
                  id: 6,
                  name: 'vd_c004_contacts',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'name', type: 'single-line-text' },
                    { id: 3, name: 'email', type: 'single-line-text' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  views: [
                    {
                      id: 'vd_c004_no_email',
                      name: 'No Email',
                      filters: {
                        and: [{ field: 'email', operator: 'isEmpty', value: null }],
                      },
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                // CONDITION-005: in operator with array
                {
                  id: 7,
                  name: 'vd_c005_items',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'name', type: 'single-line-text' },
                    { id: 3, name: 'category', type: 'single-line-text' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  views: [
                    {
                      id: 'vd_c005_tech_items',
                      name: 'Tech Items',
                      filters: {
                        and: [
                          {
                            field: 'category',
                            operator: 'in',
                            value: ['electronics', 'computers', 'phones'],
                          },
                        ],
                      },
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                // FILTERS-001: AND across multiple fields
                {
                  id: 8,
                  name: 'vd_f001_products',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'status', type: 'single-line-text' },
                    { id: 3, name: 'age', type: 'integer' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  views: [
                    {
                      id: 'vd_f001_active_adults',
                      name: 'Active Adults',
                      filters: {
                        and: [
                          { field: 'status', operator: 'equals', value: 'active' },
                          { field: 'age', operator: 'greaterThan', value: 18 },
                        ],
                      },
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                // FILTERS-002: OR operator
                {
                  id: 9,
                  name: 'vd_f002_tasks',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'priority', type: 'single-line-text' },
                    { id: 3, name: 'urgent', type: 'checkbox' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  views: [
                    {
                      id: 'vd_f002_important_tasks',
                      name: 'Important Tasks',
                      filters: {
                        or: [
                          { field: 'priority', operator: 'equals', value: 'high' },
                          { field: 'urgent', operator: 'isTrue', value: true },
                        ],
                      },
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                // FILTERS-003: default AND when no operator specified (single condition)
                {
                  id: 10,
                  name: 'vd_f003_items',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'name', type: 'single-line-text' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  views: [
                    {
                      id: 'vd_f003_test_view',
                      name: 'Test View',
                      filters: {
                        and: [{ field: 'name', operator: 'contains', value: 'test' }],
                      },
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                // FILTERS-006: explicit deleted_at filter (Trash view)
                {
                  id: 11,
                  name: 'vd_f006_contacts',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'name', type: 'single-line-text', required: true },
                    { id: 3, name: 'status', type: 'single-line-text', required: true },
                    { id: 4, name: 'deleted_at', type: 'deleted-at' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  views: [
                    {
                      id: 'vd_f006_trash_view',
                      name: 'Trash',
                      filters: {
                        and: [{ field: 'deleted_at', operator: 'isNotNull', value: null }],
                      },
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                // CONDITION-006: %, _ and \ read literally in LIKE operators
                {
                  id: 12,
                  name: 'vd_c006_coupons',
                  fields: [
                    { id: 1, name: 'id', type: 'integer', required: true },
                    { id: 2, name: 'label', type: 'single-line-text' },
                  ],
                  primaryKey: { type: 'composite', fields: ['id'] },
                  views: [
                    {
                      id: 'vd_c006_half_price',
                      name: 'Half price',
                      filters: { and: [{ field: 'label', operator: 'contains', value: '50%' }] },
                    },
                    {
                      id: 'vd_c006_code_a_b',
                      name: 'Code A_B',
                      filters: { and: [{ field: 'label', operator: 'startsWith', value: 'a_b' }] },
                    },
                    {
                      id: 'vd_c006_backslash_codes',
                      name: 'Backslash codes',
                      filters: {
                        and: [{ field: 'label', operator: 'endsWith', value: 'k\\slash' }],
                      },
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            })
          })

          await test.step('APP-TABLES-VIEWS-001: Filter records by condition when view has filter configuration (sta...', async () => {
            // GIVEN: view with filter configuration (status = 'active')
            await executeQuery([
              "INSERT INTO vd_001_tasks (title, status, priority) VALUES ('Task 1', 'active', 1), ('Task 2', 'completed', 2), ('Task 3', 'active', 3)",
            ])

            // WHEN: querying the PostgreSQL VIEW
            // THEN: view returns only filtered records
            const viewRecords = await executeQuery('SELECT * FROM vd_001_active_tasks ORDER BY id')
            expect(viewRecords.rows).toHaveLength(2)
            expect(viewRecords.rows).toEqual([
              expect.objectContaining({ title: 'Task 1', status: 'active' }),
              expect.objectContaining({ title: 'Task 3', status: 'active' }),
            ])

            // Completed tasks excluded from view
            const completedInView = await executeQuery(
              "SELECT * FROM vd_001_active_tasks WHERE status = 'completed'"
            )
            expect(completedInView.rows).toHaveLength(0)
          })

          await test.step('APP-TABLES-VIEWS-002: Combine conditions with AND operator when view has multiple AND con...', async () => {
            // GIVEN: view with multiple AND conditions (status = 'active' AND priority > 2)
            await executeQuery([
              "INSERT INTO vd_002_projects (name, status, priority) VALUES ('Project A', 'active', 1), ('Project B', 'active', 3), ('Project C', 'completed', 3)",
            ])

            // WHEN: querying the PostgreSQL VIEW
            // THEN: view combines conditions with AND operator
            const viewRecords = await executeQuery('SELECT * FROM vd_002_high_priority_active')
            expect(viewRecords.rowCount).toBe(1)
            expect(viewRecords.name).toBe('Project B')

            // Project A excluded (priority not > 2)
            const projectA = await executeQuery(
              "SELECT * FROM vd_002_high_priority_active WHERE name = 'Project A'"
            )
            expect(projectA.rowCount).toBe(0)

            // Project C excluded (status not active)
            const projectC = await executeQuery(
              "SELECT * FROM vd_002_high_priority_active WHERE name = 'Project C'"
            )
            expect(projectC.rowCount).toBe(0)
          })

          await test.step('APP-TABLES-VIEW-CONDITION-001: Pass only records with exact field value match when a condition has...', async () => {
            // GIVEN: a condition with equals operator and matching value
            await executeQuery([
              "INSERT INTO vd_c001_users (name, status) VALUES ('Alice', 'active'), ('Bob', 'inactive'), ('Charlie', 'active')",
            ])

            // WHEN: querying the PostgreSQL VIEW
            // THEN: only records with exact field value match are included
            const viewRecords = await executeQuery(
              'SELECT name, status FROM vd_c001_active_users ORDER BY id'
            )
            expect(viewRecords.rows).toHaveLength(2)
            expect(viewRecords.rows).toEqual([
              { name: 'Alice', status: 'active' },
              { name: 'Charlie', status: 'active' },
            ])
          })

          await test.step('APP-TABLES-VIEW-CONDITION-002: Pass records with substring match when a condition has contains ope...', async () => {
            // GIVEN: a condition with contains operator on text field
            await executeQuery([
              "INSERT INTO vd_c002_products (name) VALUES ('test product'), ('production item'), ('another test')",
            ])

            // WHEN: querying the PostgreSQL VIEW
            // THEN: records with substring match are included
            const viewRecords = await executeQuery(
              'SELECT name FROM vd_c002_test_products ORDER BY id'
            )
            expect(viewRecords.rows).toHaveLength(2)
            expect(viewRecords.rows).toEqual([{ name: 'test product' }, { name: 'another test' }])
          })

          await test.step('APP-TABLES-VIEW-CONDITION-003: Pass only records with field value greater than specified value whe...', async () => {
            // GIVEN: a condition with greaterThan operator on numeric field
            await executeQuery([
              "INSERT INTO vd_c003_employees (name, age) VALUES ('Alice', 25), ('Bob', 17), ('Charlie', 30), ('Diana', 16)",
            ])

            // WHEN: querying the PostgreSQL VIEW
            // THEN: only records with age greater than 18 are included
            const viewRecords = await executeQuery(
              'SELECT name, age FROM vd_c003_adults ORDER BY id'
            )
            expect(viewRecords.rows).toHaveLength(2)
            expect(viewRecords.rows).toEqual([
              { name: 'Alice', age: 25 },
              { name: 'Charlie', age: 30 },
            ])
          })

          await test.step('APP-TABLES-VIEW-CONDITION-004: Pass only records where field is null or empty when a condition has...', async () => {
            // GIVEN: a condition with isEmpty operator
            await executeQuery([
              "INSERT INTO vd_c004_contacts (name, email) VALUES ('Alice', 'alice@example.com'), ('Bob', NULL), ('Charlie', ''), ('Diana', 'diana@example.com')",
            ])

            // WHEN: querying the PostgreSQL VIEW
            // THEN: only records where email is null or empty are included
            const viewRecords = await executeQuery(
              'SELECT name, email FROM vd_c004_no_email ORDER BY id'
            )
            expect(viewRecords.rows).toHaveLength(2)
            expect(viewRecords.rows[0].name).toBe('Bob')
            expect(viewRecords.rows[1].name).toBe('Charlie')
          })

          await test.step('APP-TABLES-VIEW-CONDITION-005: Pass records where field matches any value in the array when a cond...', async () => {
            // GIVEN: a condition with in operator and array of values
            await executeQuery([
              "INSERT INTO vd_c005_items (name, category) VALUES ('Laptop', 'computers'), ('Chair', 'furniture'), ('Phone', 'phones'), ('Desk', 'furniture'), ('Tablet', 'electronics')",
            ])

            // WHEN: querying the PostgreSQL VIEW
            // THEN: records where category matches any value in array are included
            const viewRecords = await executeQuery(
              'SELECT name, category FROM vd_c005_tech_items ORDER BY id'
            )
            expect(viewRecords.rows).toHaveLength(3)
            expect(viewRecords.rows).toEqual([
              { name: 'Laptop', category: 'computers' },
              { name: 'Phone', category: 'phones' },
              { name: 'Tablet', category: 'electronics' },
            ])
          })

          await test.step('APP-TABLES-VIEW-CONDITION-006: contains, startsWith and endsWith read %, _ and \\ in their value as the characters themselves', async () => {
            await executeQuery([
              "INSERT INTO vd_c006_coupons (label) VALUES ('Sale 50% off'), ('Sale 5000 off'), ('a_b spring'), ('axb spring'), ('back\\slash'), ('kslash')",
            ])
            const labels = async (view: string): Promise<readonly unknown[]> =>
              (await executeQuery(`SELECT label FROM ${view} ORDER BY id`)).rows.map(
                (row) => (row as { label: unknown }).label
              )
            expect(await labels('vd_c006_half_price')).toEqual(['Sale 50% off'])
            expect(await labels('vd_c006_code_a_b')).toEqual(['a_b spring'])
            expect(await labels('vd_c006_backslash_codes')).toEqual(['back\\slash'])
          })

          await test.step('APP-TABLES-VIEW-FILTERS-001: Include only records matching all conditions when filters have AND ...', async () => {
            // GIVEN: filters with AND operator and multiple conditions
            await executeQuery([
              "INSERT INTO vd_f001_products (status, age) VALUES ('active', 25), ('active', 15), ('inactive', 20)",
            ])

            // WHEN: querying the PostgreSQL VIEW
            // THEN: only records matching all AND conditions are included
            const viewRecords = await executeQuery('SELECT * FROM vd_f001_active_adults')
            expect(viewRecords.rows).toHaveLength(1)
            expect(viewRecords.rows[0]).toEqual(
              expect.objectContaining({ status: 'active', age: 25 })
            )
          })

          await test.step('APP-TABLES-VIEW-FILTERS-002: Include records matching at least one condition when filters have O...', async () => {
            // GIVEN: filters with OR operator and multiple conditions
            await executeQuery([
              "INSERT INTO vd_f002_tasks (priority, urgent) VALUES ('high', false), ('low', true), ('low', false)",
            ])

            // WHEN: querying the PostgreSQL VIEW
            // THEN: records matching at least one OR condition are included
            const viewRecords = await executeQuery(
              'SELECT * FROM vd_f002_important_tasks ORDER BY id'
            )
            expect(viewRecords.rows).toHaveLength(2)
            // First record: high priority, not urgent
            // Second record: low priority, urgent
            expect(viewRecords.rows[0].priority).toBe('high')
            expect(viewRecords.rows[1].urgent).toBe(true)
          })

          await test.step('APP-TABLES-VIEW-FILTERS-003: Use AND operator by default when filters have no operator specified', async () => {
            // GIVEN: filters with no operator specified
            await executeQuery([
              "INSERT INTO vd_f003_items (name) VALUES ('test item'), ('production item'), ('test case')",
            ])

            // WHEN: querying the PostgreSQL VIEW
            // THEN: view filters using contains operator
            const viewRecords = await executeQuery('SELECT name FROM vd_f003_test_view ORDER BY id')
            expect(viewRecords.rows).toHaveLength(2)
            expect(viewRecords.rows).toEqual([{ name: 'test item' }, { name: 'test case' }])
          })

          await test.step('APP-TABLES-VIEW-FILTERS-004: Reject filter referencing non-existent field', async () => {
            // GIVEN: View filter referencing non-existent field
            // WHEN: Attempting to start server with invalid schema
            // THEN: Should throw validation error
            await expect(
              startServerWithSchema({
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'tasks',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      { id: 2, name: 'title', type: 'single-line-text' },
                    ],
                    views: [
                      {
                        id: 'filtered_view',
                        name: 'Filtered View',
                        filters: {
                          and: [
                            { field: 'status', operator: 'equals', value: 'active' }, // 'status' doesn't exist!
                          ],
                        },
                      },
                    ],
                  },
                ],
              })
            ).rejects.toThrow(/field.*status.*not found|filter.*references.*non-existent.*field/i)
          })

          await test.step('APP-TABLES-VIEW-FILTERS-005: Reject filter with invalid operator for field type', async () => {
            // GIVEN: View filter with operator incompatible with field type
            // WHEN: Attempting to start server with invalid schema
            // THEN: Should throw validation error
            await expect(
              startServerWithSchema({
                name: 'test-app',
                tables: [
                  {
                    id: 1,
                    name: 'tasks',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      { id: 2, name: 'is_active', type: 'checkbox' },
                    ],
                    views: [
                      {
                        id: 'filtered_view',
                        name: 'Filtered View',
                        filters: {
                          and: [
                            { field: 'is_active', operator: 'contains', value: 'test' }, // 'contains' invalid for checkbox!
                          ],
                        },
                      },
                    ],
                  },
                ],
              })
            ).rejects.toThrow(/operator.*contains.*invalid.*checkbox|incompatible.*operator/i)
          })

          await test.step('APP-TABLES-VIEW-FILTERS-006: Filter deleted records when view explicitly filters by deleted_at', async () => {
            // GIVEN: Table with view that explicitly includes deleted records (Trash view)
            await executeQuery(`
          INSERT INTO vd_f006_contacts (id, name, status) VALUES
          (1, 'Alice', 'active'),
          (2, 'Bob', 'active')
        `)
            await executeQuery('UPDATE vd_f006_contacts SET deleted_at = NOW() WHERE id = 2')

            // WHEN: Database view is queried (Trash view)
            const viewRecords = await executeQuery('SELECT id, name FROM vd_f006_trash_view')

            // THEN: View returns only deleted records
            expect(viewRecords.id).toBe(2)
            expect(viewRecords.name).toBe('Bob')

            // THEN: Active records are excluded from trash view
            const allViewRecords = await executeQuery(
              'SELECT COUNT(*) as count FROM vd_f006_trash_view'
            )
            expect(allViewRecords.count).toBe('1')
          })
        }

        // ── Story: APP-TABLES-VIEWS-EMPTY-RULE-REGRESSION ──
        {
          await test.step('APP-TABLES-VIEWS-EMPTY-RULE-REGRESSION: a view lists the rows the one empty rule calls empty, on either engine', async () => {
            // One boot serves the empty-rule, notIn, valueless and compilation
            // stories below: their tables and views do not overlap
            await startServerWithSchema(filtersOnBothEnginesApp(), {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await executeQuery(emptyRuleInboxSeed(dialect))
          })

          await test.step('APP-TABLES-VIEWS-019: an empty list and an empty object are empty, a list or object holding anything is not', async () => {
            const unlabelled = await executeQuery('SELECT subject FROM unlabelled ORDER BY subject')
            expect(unlabelled.rows).toEqual([
              { subject: 'Invoice twice' },
              { subject: 'Refund pending' },
            ])
            const noPayload = await executeQuery('SELECT subject FROM no_payload ORDER BY subject')
            expect(noPayload.rows).toEqual([
              { subject: 'Invoice twice' },
              { subject: 'Login loop' },
              { subject: 'Refund pending' },
            ])
            const withPayload = await executeQuery(
              'SELECT subject FROM with_payload ORDER BY subject'
            )
            expect(withPayload.rows).toEqual([
              { subject: 'Blank attachment' },
              { subject: 'Export times out' },
              { subject: 'Wrong VAT' },
            ])
          })
        }

        // ── Story: APP-TABLES-VIEWS-NOT-IN-REGRESSION ──
        {
          await test.step('APP-TABLES-VIEWS-NOT-IN-REGRESSION: a view leaves out the listed values with notIn, on either engine', async () => {
            await executeQuery(OPEN_DEALS_SEED)
          })

          await test.step('APP-TABLES-VIEWS-020: notIn keeps the open deals and leaves out a deal with no stage', async () => {
            const open = await executeQuery('SELECT title FROM open_deals ORDER BY title')
            expect(open.rows).toEqual([
              { title: 'Lumen analytics add-on' },
              { title: 'Northwind renewal' },
            ])
          })
        }

        // ── Story: APP-TABLES-VIEWS-VALUELESS-CONDITION-REGRESSION ──
        {
          await test.step('APP-TABLES-VIEWS-VALUELESS-CONDITION-REGRESSION: a view applies isEmpty and isNotEmpty written without a value, on either engine', async () => {
            await executeQuery(VALUELESS_FILTER_TRACKER_SEED)
          })

          await test.step('APP-TABLES-VIEWS-021: isEmpty without a value lists only the unassigned tasks', async () => {
            const unassigned = await executeQuery('SELECT title FROM unassigned ORDER BY title')
            expect(unassigned.rows).toEqual([
              { title: 'Beta' },
              { title: 'Delta' },
              { title: 'Gamma' },
              { title: 'Zeta' },
            ])
          })

          await test.step('APP-TABLES-VIEWS-022: isNotEmpty without a value lists only the assigned tasks', async () => {
            const assigned = await executeQuery('SELECT title FROM assigned ORDER BY title')
            expect(assigned.rows).toEqual([{ title: 'Alpha' }, { title: 'Epsilon' }])
          })

          await test.step('APP-TABLES-VIEWS-023: a group holding a valueless condition applies it', async () => {
            const activeUnassigned = await executeQuery(
              'SELECT title FROM active_unassigned ORDER BY title'
            )
            expect(activeUnassigned.rows).toEqual([{ title: 'Beta' }, { title: 'Gamma' }])
            const assignedOrBlocked = await executeQuery(
              'SELECT title FROM assigned_or_blocked ORDER BY title'
            )
            expect(assignedOrBlocked.rows).toEqual([
              { title: 'Alpha' },
              { title: 'Epsilon' },
              { title: 'Zeta' },
            ])
          })
        }

        // ── Story: APP-TABLES-VIEWS-FILTER-COMPILATION-REGRESSION ──
        {
          await test.step('APP-TABLES-VIEWS-FILTER-COMPILATION-REGRESSION: a declared view filter reaches the database on either engine', async () => {
            await executeQuery([
              "INSERT INTO bare_tasks (title, status) VALUES ('Alpha', 'active'), ('Beta', 'active'), ('Delta', 'done')",
              `INSERT INTO nested_tasks (title, status, priority) VALUES
             ('Alpha', 'active', 'high'),
             ('Beta',  'active', 'urgent'),
             ('Gamma', 'active', 'low'),
             ('Delta', 'done',   'high')`,
            ])
          })

          await test.step('APP-TABLES-VIEWS-009: a bare condition filters the view rather than being dropped', async () => {
            // Two rows, not three. A dropped filter yields the unfiltered table.
            const rows = await executeQuery('SELECT title FROM bare_active ORDER BY title')
            expect(rows.rows).toEqual([{ title: 'Alpha' }, { title: 'Beta' }])
          })

          await test.step('APP-TABLES-VIEWS-010: a group inside a group keeps its precedence', async () => {
            //   correct  `a AND (b OR c)` -> Alpha, Beta        (2)
            //   inner group discarded `a` -> Alpha, Beta, Gamma (3)
            //   flattened `a AND b AND c` -> none               (0)
            // Three different counts, so this cannot pass by accident.
            const nested = await executeQuery('SELECT title FROM nested_precedence ORDER BY title')
            expect(nested.rows).toEqual([{ title: 'Alpha' }, { title: 'Beta' }])
          })
        }

        // ── Story: APP-TABLES-VIEWS-CHECKBOX-LITERAL-REGRESSION ──
        {
          /** The items a checklist view lists, in order. */
          const itemsOf = async (view: string): Promise<readonly string[]> =>
            (await executeQuery(`SELECT item FROM ${view} ORDER BY item`)).rows.map(
              (row: { item: string }) => row.item
            )

          await test.step('APP-TABLES-VIEWS-CHECKBOX-LITERAL-REGRESSION: a view, a count and a rollup read a checkbox literal as yes or no, on either engine', async () => {
            // One boot serves -024 and -025
            await startServerWithSchema(checkboxLiteralUnionApp(), {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await executeQuery([...CHECKBOX_LITERAL_SEED, ...CHECKBOX_LITERAL_RELATIONAL_SEED])
          })

          await test.step('APP-TABLES-VIEWS-024: views written with 1, 0, true, "true" and "f" list the ticked or unticked items', async () => {
            const ticked = ['Rotate the signing key', 'Tag the release']
            const unticked = [
              'Notify the customers',
              'Update the status page',
              'Write the changelog',
            ]
            expect(await itemsOf('done_by_true')).toEqual(ticked)
            expect(await itemsOf('done_by_one')).toEqual(ticked)
            expect(await itemsOf('open_by_zero')).toEqual(unticked)
            expect(await itemsOf('done_by_word')).toEqual(ticked)
            expect(await itemsOf('open_by_letter')).toEqual(unticked)
            expect(await itemsOf('maya_open')).toEqual([
              'Update the status page',
              'Write the changelog',
            ])
          })

          await test.step('APP-TABLES-VIEWS-025: a count filtered on 1 and a rollup filtered on "true" read the paid invoices', async () => {
            const account = await executeQuery(
              "SELECT paid_invoices, paid_amount FROM accounts WHERE name = 'Northwind Traders'"
            )
            expect(Number(account.paid_invoices)).toBe(2)
            expect(Number(account.paid_amount)).toBe(1500)
          })
        }

        // ── Story: a view filter naming the reader (-026, -027) ──
        {
          await test.step('APP-TABLES-VIEWS-026: an owner equals $currentUser.id view serves each reader their rows, an admin included', async () => {
            // One boot serves -026 to -030: the register, the shared apps, the
            // team's tasks and the help desk do not overlap
            await startServerWithSchema(readerUnionApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedAdmin({
              email: 'ines@register.example',
              password: REGISTER_PASSWORD,
            })
            const bob = await createAuthenticatedMember({
              email: 'bob@register.example',
              password: REGISTER_PASSWORD,
            })
            await request.post('/api/tables/hosted_apps/records', {
              data: { fields: { title: 'Atlas storefront' } },
            })
            await signIn({ email: 'ines@register.example', password: REGISTER_PASSWORD })
            for (const fields of [
              { title: 'Harbor console', collaborators: [bob.user.id] },
              { title: 'Northwind portal' },
            ]) {
              const created = await request.post('/api/tables/hosted_apps/records', {
                data: { fields },
              })
              expect(created.status(), await created.text()).toBe(201)
            }
            const owned = [
              '/api/tables/hosted_apps/records?view=owned',
              '/api/tables/hosted_apps/views/owned/records',
            ]
            for (const url of owned) {
              expect(await registerTitles(await request.get(url)), url).toEqual([
                'Harbor console',
                'Northwind portal',
              ])
            }
            await signIn({ email: 'bob@register.example', password: REGISTER_PASSWORD })
            for (const url of owned) {
              expect(await registerTitles(await request.get(url)), url).toEqual([
                'Atlas storefront',
              ])
            }
          })

          await test.step('APP-TABLES-VIEWS-027: an or naming the reader as owner or collaborator serves the rows either side admits', async () => {
            const mine = await request.get('/api/tables/hosted_apps/views/mine/records')
            expect(await registerTitles(mine)).toEqual(['Atlas storefront', 'Harbor console'])
            await signIn({ email: 'ines@register.example', password: REGISTER_PASSWORD })
            const hers = await request.get('/api/tables/hosted_apps/records?view=mine')
            expect(await registerTitles(hers)).toEqual(['Harbor console', 'Northwind portal'])
          })
        }

        // ── Story: contains on a field holding several people (-028, -029) ──
        {
          await test.step('APP-TABLES-VIEWS-028: a view on contains over several people lists the rows whose list holds that person, a single person or text field keeping its text match', async () => {
            // The seeded accounts serve -029 and -030 as well
            await executeQuery([...sharedAppsSeed(dialect)])
            const shared = await executeQuery('SELECT title FROM shared_with_ada ORDER BY title')
            expect(shared.rows).toEqual([
              { title: 'Atlas storefront' },
              { title: 'Harbor console' },
            ])
            const viaApi = await request.get('/api/tables/shared_apps/records?view=shared_with_ada')
            expect(viaApi.status(), await viaApi.text()).toBe(200)
            expect(
              ((await viaApi.json()) as SharedAppsRecords).records
                .map((record) => record.fields.title)
                .sort()
            ).toEqual(['Atlas storefront', 'Harbor console'])
            const ownerLike = await executeQuery('SELECT title FROM owner_like_ada ORDER BY title')
            expect(ownerLike.rows).toEqual([
              { title: 'Atlas storefront' },
              { title: 'Northwind portal' },
            ])
            const portals = await executeQuery('SELECT title FROM portals ORDER BY title')
            expect(portals.rows).toEqual([
              { title: 'Lookalike portal' },
              { title: 'Northwind portal' },
            ])
          })

          await test.step('APP-TABLES-VIEWS-029: a count on contains over several people counts the related rows whose list holds that person', async () => {
            await executeQuery([
              "INSERT INTO teams (name) VALUES ('Platform')",
              `INSERT INTO tasks (title, assignees, team) VALUES
                 ('Rotate the signing keys', ${storedPeople(dialect, ['usr-ada', 'usr-bo'])}, 1),
                 ('Patch the ingress', ${storedPeople(dialect, ['usr-ada'])}, 1),
                 ('Review the runbook', ${storedPeople(dialect, ['usr-ada-2'])}, 1),
                 ('Archive old logs', ${storedPeople(dialect, [])}, 1)`,
            ])
            const team = await executeQuery("SELECT ada_tasks FROM teams WHERE name = 'Platform'")
            expect(Number(team.ada_tasks)).toBe(2)
          })
        }

        // ── Story: the stored copy of a view naming the reader (-030) ──
        await test.step('APP-TABLES-VIEWS-030: the stored copy of a view naming the reader lists no row', async () => {
          await executeQuery([
            `INSERT INTO desk_tickets (title, status, owner, watchers) VALUES
               ('Printer jam on floor 3', 'open', 'usr-ada', ${storedPeople(dialect, [])}),
               ('VPN drops every hour', 'open', '$currentUser.id', ${storedPeople(dialect, ['$currentUser.id'])}),
               ('Badge reader reset', 'closed', 'usr-bo', ${storedPeople(dialect, ['usr-ada'])})`,
          ])
          const open = await executeQuery(
            "SELECT title FROM desk_tickets WHERE status = 'open' ORDER BY title"
          )
          expect(open.rows).toHaveLength(2)
          expect((await executeQuery('SELECT title FROM my_open_tickets')).rows).toEqual([])
          expect((await executeQuery('SELECT title FROM my_tickets')).rows).toEqual([])
        })

        // ── Story: comparing a field that holds several values (-042 to -045) ──
        {
          await test.step('APP-TABLES-VIEWS-042: public views on a multi-select, and the copies the database holds, list a note by the options it holds', async () => {
            // One boot serves -042 to -045: the notes, the reviews, the case
            // files and the team's tasks do not overlap
            await signOut()
            await startServerWithSchema(severalValuesUnionApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await executeQuery([...BRIEFING_NOTES(dialect)])
            expect((await request.get('/api/tables/notes/records')).status()).toBe(401)
            await expectViewsToList(request, 'notes', BRIEFING_ANSWERS)
            for (const [view, titles] of Object.entries(BRIEFING_ANSWERS)) {
              const { rows } = await executeQuery(`SELECT title FROM ${view} ORDER BY title`)
              expect(
                rows.map((row) => row.title),
                view
              ).toEqual(titles)
            }
          })

          await test.step('APP-TABLES-VIEWS-043: views on a field holding several people list a review by the people it names', async () => {
            await executeQuery([...DESIGN_REVIEWS(dialect)])
            await createAuthenticatedViewer({ email: 'lena@studio.example' })
            await expectViewsToList(
              request,
              'reviews',
              comparisonAnswers('reviewers', ['Checkout flow', 'Search page'], ['Billing screen'])
            )
            await signOut()
          })

          await test.step('APP-TABLES-VIEWS-044: public views on a many-to-many link list a file by the records it is linked to, whoever reads', async () => {
            await createAuthenticatedAdmin({ email: 'office@court.example' })
            await seedCaseFiles(request)
            await signOut()
            expect((await request.get('/api/tables/case_files/records')).status()).toBe(401)
            await expectViewsToList(
              request,
              'case_files',
              comparisonAnswers('labels', ['Adoption file', 'Trade secret'], ['Boundary dispute'])
            )
          })

          await test.step('APP-TABLES-VIEWS-045: a count compares a multi-select or several people by the values each related record holds', async () => {
            // -043 has written the accounts the tasks name
            await executeQuery([...MARKED_TASKS(dialect)])
            await expectMarkedTaskCounts(executeQuery)
          })
        }

        // ── Story: a relative date in a view filter (-034 to -037) ──
        {
          await test.step('APP-TABLES-VIEWS-034: a view filtered on $today and $today+7d lists the rows of the day it is read, through ?view= and the view records route', async () => {
            // One boot serves -034 to -036: the editorial calendar and the
            // uptime log, read on Friday 9 October 2026 at 15:30 UTC
            // The studio's projects ride the same boot for -039
            const withStudio = {
              ...relativeDateUnionApp,
              tables: [...relativeDateUnionApp.tables, ...studioProjectsApp.tables].map(
                (table, index) => ({ ...table, id: index + 1 })
              ),
            }
            await startServerWithSchema(withStudio, {
              freshDatabase: true,
              databaseEngine: dialect,
              env: { SOVRIUM_DEV_CLOCK: EDITORIAL_NOW },
            })
            await executeQuery(EDITORIAL_ROWS)
            for (const url of [
              '/api/tables/articles/records?view=published',
              '/api/tables/articles/views/published/records',
            ]) {
              const response = await request.get(url)
              expect(response.status(), url).toBe(200)
              expect(await articleTitles(response), url).toEqual(['Launch recap', 'Pricing update'])
            }
            for (const url of [
              '/api/tables/articles/records?view=next_seven_days',
              '/api/tables/articles/views/next_seven_days/records',
            ]) {
              const response = await request.get(url)
              expect(response.status(), url).toBe(200)
              expect(await articleTitles(response), url).toEqual(['Roadmap preview'])
            }
          })

          await test.step('APP-TABLES-VIEWS-035: a view filtered on $now-1h lists the rows of the last hour before the request', async () => {
            await executeQuery(UPTIME_ROWS)
            const response = await request.get('/api/tables/checks/views/last_hour/records')
            expect(response.status()).toBe(200)
            const monitors = ((await response.json()) as TitledRecords).records
              .map((r) => r.fields.monitor)
              .sort()
            expect(monitors).toEqual(['api-eu', 'api-us'])
          })

          await test.step('APP-TABLES-VIEWS-039: the filters of a count, a rollup and a lookup read a relative date when the record is read', async () => {
            await executeQuery(STUDIO_ROWS)
            const stored = await executeQuery('SELECT * FROM projects WHERE id = 1')
            expect(Number(stored.upcoming_count)).toBe(1)
            expect(Number(stored.overdue_hours)).toBe(10)
            expect(stored.upcoming_titles).toBe('Centenary edition')
            const response = await request.get('/api/tables/projects/records')
            expect(response.status()).toBe(200)
            const [project] = (
              (await response.json()) as {
                records: readonly { fields: Readonly<Record<string, unknown>> }[]
              }
            ).records
            expect(Number(project?.fields.upcoming_count)).toBe(1)
            expect(Number(project?.fields.overdue_hours)).toBe(10)
            expect(String(project?.fields.upcoming_titles)).toBe('Centenary edition')
          })

          if (dialect === 'sqlite') {
            await test.step('APP-TABLES-VIEWS-037 + APP-TABLES-VIEWS-040: a view or count filter value that claims to be a relative date and is not one is refused at validate', async () => {
              const configPath = await createTempConfigFile(
                JSON.stringify(studioProjectsWithMalformedCount),
                'json'
              )
              try {
                const result = await captureCliCommand('validate', [configPath])
                const output = `${result.stdout}\n${result.stderr}`
                expect(result.exitCode, output).not.toBe(0)
                expect(output).toContain('malformed_count')
                expect(output).toContain('$today+1m')
                expect(output).toContain('$startOfMonth')
                expect(output).not.toMatch(/Warning:.*\$today\+1m/)
              } finally {
                await cleanupTempConfigFile(configPath)
              }
            })
          }

          await test.step("APP-TABLES-VIEWS-036: the copy of a view the database holds reads a relative date against the database's clock when it is queried", async () => {
            // The database's own clock is not pinned: dates far apart answer
            // the same whatever day the suite runs
            await executeQuery([
              'DELETE FROM articles',
              "INSERT INTO articles (title, public_on) VALUES ('Archive note', '2020-01-15'), ('Centenary', '2099-12-31')",
            ])
            const published = await executeQuery('SELECT title FROM published ORDER BY title')
            expect(published.rows).toEqual([{ title: 'Archive note' }])
          })

          if (dialect === 'sqlite') {
            await test.step('APP-TABLES-VIEWS-038: a public view of a members-only table lists to a visitor only the records its relative-date filter admits', async () => {
              await startServerWithSchema(newsroomApp, {
                freshDatabase: true,
                databaseEngine: 'sqlite',
                env: { SOVRIUM_DEV_CLOCK: EDITORIAL_NOW },
              })
              await expectNewsroomServesOnlyAdmittedRows(request, executeQuery)
            })
          }

          await test.step("APP-TABLES-VIEWS-041: a view reads $today as the instance's day through its records route, and the PostgreSQL copy reads the day in that zone", async () => {
            const dueTodayApp = {
              name: 'editorial-calendar',
              tables: [
                {
                  id: 1,
                  name: 'articles',
                  fields: [
                    { id: 1, name: 'title', type: 'single-line-text' as const },
                    { id: 2, name: 'public_on', type: 'date' as const },
                  ],
                  permissions: { read: 'all' as const },
                  views: [
                    {
                      id: 'out_today',
                      name: 'Out today',
                      filters: { field: 'public_on', operator: 'equals', value: '$today' },
                    },
                  ],
                },
              ],
            }
            await startServerWithSchema(dueTodayApp, {
              freshDatabase: true,
              databaseEngine: dialect,
              env: { SOVRIUM_DEV_CLOCK: '2026-11-24T23:30:00Z', SOVRIUM_TIMEZONE: 'Europe/Paris' },
            })
            await executeQuery([
              "INSERT INTO articles (title, public_on) VALUES ('Pricing update', '2026-11-24'), ('Winter menu', '2026-11-25')",
            ])
            const outToday = await request.get('/api/tables/articles/views/out_today/records')
            expect(outToday.status()).toBe(200)
            expect(await articleTitles(outToday)).toEqual(['Winter menu'])

            // The stored copy reads the database's own clock, so the zone is
            // one whose day differs from UTC at the hour the suite runs
            const zone = new Date().getUTCHours() >= 11 ? 'Pacific/Kiritimati' : 'Etc/GMT+12'
            const dayIn = (timeZone: string): string =>
              new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date())
            const zoneDay = dayIn(zone)
            const utcDay = dayIn('UTC')
            expect(zoneDay).not.toBe(utcDay)
            await startServerWithSchema(dueTodayApp, {
              freshDatabase: true,
              databaseEngine: dialect,
              env: { SOVRIUM_TIMEZONE: zone },
            })
            await executeQuery([
              `INSERT INTO articles (title, public_on) VALUES ('In the zone', '${zoneDay}'), ('In UTC', '${utcDay}')`,
            ])
            const copy = await executeQuery('SELECT title FROM out_today ORDER BY title')
            expect(copy.rows).toEqual([
              { title: dialect === 'postgres' ? 'In the zone' : 'In UTC' },
            ])
          })
        }
      }
    )
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// A view filter naming the reader (APP-TABLES-VIEWS-026, -027)
//
// A "Mine" view is the natural home for "the rows I own, or that are shared
// with me", and a `$currentUser.<path>` value in a page's `dataSource.filter`
// resolves per request. The same value in a view's `filters` does too, through `?view=` and through
// the view's own records route alike.
//
// The register: Bob owns "Atlas storefront"; Inès (an admin) owns "Harbor
// console", on which Bob is a collaborator, and "Northwind portal". An admin
// bypasses row-level rules, so a view is the only thing that can narrow what
// she reads — which is why each assertion below is made for her as well.
// ─────────────────────────────────────────────────────────────────────────────

const REGISTER_PASSWORD = 'Harbor-Register-2026!'

const appRegisterApp = {
  name: 'app-register',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'hosted_apps',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'owner', type: 'created-by' as const },
        { id: 3, name: 'collaborators', type: 'user' as const, allowMultiple: true },
      ],
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
      },
      views: [
        {
          id: 'owned',
          name: 'Owned by me',
          filters: { and: [{ field: 'owner', operator: 'equals', value: '$currentUser.id' }] },
        },
      ],
    },
  ],
}

/**
 * The same register with a "Mine" view: owned by the reader OR shared with
 * them. `contains` on the multi-value user field reads as membership on both
 * engines (APP-TABLES-VIEWS-028).
 */
const appRegisterWithMineApp = {
  ...appRegisterApp,
  tables: appRegisterApp.tables.map((table) => ({
    ...table,
    views: [
      ...table.views,
      {
        id: 'mine',
        name: 'Mine',
        filters: {
          or: [
            { field: 'owner', operator: 'equals', value: '$currentUser.id' },
            { field: 'collaborators', operator: 'contains', value: '$currentUser.id' },
          ],
        },
      },
    ],
  })),
}

type RegisterRecords = {
  readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
}

/** The titles a read answered, sorted. */
const registerTitles = async (response: {
  json: () => Promise<unknown>
}): Promise<readonly unknown[]> =>
  ((await response.json()) as RegisterRecords).records.map((r) => r.fields.title).sort()

test.describe('US-TABLES-VIEWS-FILTERING: a view filter naming the reader', () => {
  test(
    'APP-TABLES-VIEWS-026: a view filtered on owner equals $currentUser.id serves each reader the rows they own, an admin included, through ?view= and the view records route',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Bob owns one app, Inès (an admin) owns two
      await startServerWithSchema(appRegisterApp)
      await createAuthenticatedAdmin({
        email: 'ines@register.example',
        password: REGISTER_PASSWORD,
      })
      await createAuthenticatedMember({
        email: 'bob@register.example',
        password: REGISTER_PASSWORD,
      })
      const atlas = await request.post('/api/tables/hosted_apps/records', {
        data: { fields: { title: 'Atlas storefront' } },
      })
      expect(atlas.status(), await atlas.text()).toBe(201)
      await signIn({ email: 'ines@register.example', password: REGISTER_PASSWORD })
      for (const title of ['Harbor console', 'Northwind portal']) {
        const created = await request.post('/api/tables/hosted_apps/records', {
          data: { fields: { title } },
        })
        expect(created.status(), await created.text()).toBe(201)
      }

      // THEN (control): unfiltered, Inès reads all three apps
      expect(await registerTitles(await request.get('/api/tables/hosted_apps/records'))).toEqual([
        'Atlas storefront',
        'Harbor console',
        'Northwind portal',
      ])

      // WHEN: she reads the "Owned by me" view, by both routes
      // THEN: she is served her two apps, and not Bob's
      for (const url of [
        '/api/tables/hosted_apps/records?view=owned',
        '/api/tables/hosted_apps/views/owned/records',
      ]) {
        const response = await request.get(url)
        expect(response.status(), url).toBe(200)
        expect(await registerTitles(response), url).toEqual(['Harbor console', 'Northwind portal'])
      }

      // WHEN: Bob reads the same view
      await signIn({ email: 'bob@register.example', password: REGISTER_PASSWORD })

      // THEN: the view follows the reader — his one app
      for (const url of [
        '/api/tables/hosted_apps/records?view=owned',
        '/api/tables/hosted_apps/views/owned/records',
      ]) {
        const response = await request.get(url)
        expect(response.status(), url).toBe(200)
        expect(await registerTitles(response), url).toEqual(['Atlas storefront'])
      }
    }
  )

  test(
    'APP-TABLES-VIEWS-027: a view whose or names the reader as owner or as one of the collaborators serves the rows either side admits',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      signIn,
    }) => {
      // GIVEN: Bob owns Atlas; Inès owns Harbor, shared with Bob, and Northwind
      await startServerWithSchema(appRegisterWithMineApp)
      await createAuthenticatedAdmin({
        email: 'ines@register.example',
        password: REGISTER_PASSWORD,
      })
      const bob = await createAuthenticatedMember({
        email: 'bob@register.example',
        password: REGISTER_PASSWORD,
      })
      await request.post('/api/tables/hosted_apps/records', {
        data: { fields: { title: 'Atlas storefront' } },
      })
      await signIn({ email: 'ines@register.example', password: REGISTER_PASSWORD })
      const harbor = await request.post('/api/tables/hosted_apps/records', {
        data: { fields: { title: 'Harbor console', collaborators: [bob.user.id] } },
      })
      expect(harbor.status(), await harbor.text()).toBe(201)
      await request.post('/api/tables/hosted_apps/records', {
        data: { fields: { title: 'Northwind portal' } },
      })

      // WHEN: Bob reads the "Mine" view
      await signIn({ email: 'bob@register.example', password: REGISTER_PASSWORD })
      const mine = await request.get('/api/tables/hosted_apps/views/mine/records')

      // THEN: he is served the app he owns and the one shared with him, not the third
      expect(mine.status()).toBe(200)
      expect(await registerTitles(mine)).toEqual(['Atlas storefront', 'Harbor console'])

      // WHEN: Inès reads it — she owns two and is a collaborator on none
      await signIn({ email: 'ines@register.example', password: REGISTER_PASSWORD })
      const hers = await request.get('/api/tables/hosted_apps/records?view=mine')

      // THEN: the owner side alone admits her two
      expect(hers.status()).toBe(200)
      expect(await registerTitles(hers)).toEqual(['Harbor console', 'Northwind portal'])
    }
  )
})

// ─────────────────────────────────────────────────────────────────────────────
// `contains` on a field holding several people is membership (APP-TABLES-VIEWS-028..029)
//
// A `user` field with `allowMultiple: true` stores a LIST of account ids:
// `text[]` on PostgreSQL, JSON text on SQLite. The records API `?filter=`, row
// rules, page data sources and automation filters read `contains` on it as "the list holds this
// person", and the SQL a view (and a count, rollup or lookup filter) is created from does the same
// on both engines.
//
// The register below seeds its accounts directly so their ids are known at
// config time: `usr-ada-2` CONTAINS `usr-ada` as text, which is the only way to
// tell membership from a substring match. A single-person field and a text
// field keep their text match, case-folded.
// ─────────────────────────────────────────────────────────────────────────────

/** The four accounts the shared-apps register names, seeded on either engine. */
const sharedAppsAccounts = (dialect: 'postgres' | 'sqlite'): readonly string[] => {
  const accounts = [
    ['usr-ada', 'Ada Lovelace', 'ada@harbor.example'],
    ['usr-ada-2', 'Ada Byron', 'ada.byron@harbor.example'],
    ['usr-bo', 'Bo Lindqvist', 'bo@harbor.example'],
  ] as const
  return accounts.map(([id, name, email]) =>
    dialect === 'sqlite'
      ? `INSERT INTO auth_user (id, name, email, created_at, updated_at) VALUES ('${id}', '${name}', '${email}', 0, 0)`
      : `INSERT INTO auth.user (id, name, email, email_verified, created_at, updated_at) VALUES ('${id}', '${name}', '${email}', false, NOW(), NOW())`
  )
}

/** A list of account ids as the engine stores a multi-person `user` value. */
const storedPeople = (dialect: 'postgres' | 'sqlite', ids: readonly string[]): string =>
  dialect === 'sqlite' ? `'${JSON.stringify(ids)}'` : `'{${ids.join(',')}}'`

/**
 * Four apps: Atlas is shared with Ada and Bo, Harbor with Ada alone, Northwind
 * with no one, and the Lookalike only with `usr-ada-2` — an id that holds
 * `usr-ada` as text without being Ada.
 */
const sharedAppsSeed = (dialect: 'postgres' | 'sqlite'): readonly string[] => [
  ...sharedAppsAccounts(dialect),
  `INSERT INTO shared_apps (title, owner, collaborators) VALUES
     ('Atlas storefront', 'usr-ada', ${storedPeople(dialect, ['usr-ada', 'usr-bo'])}),
     ('Harbor console', 'usr-bo', ${storedPeople(dialect, ['usr-ada'])}),
     ('Northwind portal', 'usr-ada-2', ${storedPeople(dialect, [])}),
     ('Lookalike portal', 'usr-bo', ${storedPeople(dialect, ['usr-ada-2'])})`,
]

const sharedAppsApp = {
  name: 'shared-apps',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'shared_apps',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'owner', type: 'user' as const },
        { id: 3, name: 'collaborators', type: 'user' as const, allowMultiple: true },
      ],
      permissions: { read: 'all' as const },
      views: [
        {
          id: 'shared_with_ada',
          name: 'Shared with Ada',
          filters: { and: [{ field: 'collaborators', operator: 'contains', value: 'usr-ada' }] },
        },
        {
          // A single-person field: a case-folded text match
          id: 'owner_like_ada',
          name: 'Owner like Ada',
          filters: { field: 'owner', operator: 'contains', value: 'USR-ADA' },
        },
        {
          // A text field: a case-folded text match
          id: 'portals',
          name: 'Portals',
          filters: { field: 'title', operator: 'contains', value: 'PORTAL' },
        },
      ],
    },
  ],
}

/**
 * A team whose `ada_tasks` count keeps the tasks whose `assignees` list holds
 * Ada — the relational filter compiler is the view's.
 */
const assignedTasksApp = {
  name: 'assigned-tasks',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'teams',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'tasks',
          type: 'relationship' as const,
          relatedTable: 'tasks',
          relationType: 'one-to-many' as const,
          foreignKey: 'team',
        },
        {
          id: 3,
          name: 'ada_tasks',
          type: 'count' as const,
          relationshipField: 'tasks',
          filters: { field: 'assignees', operator: 'contains', value: 'usr-ada' },
        },
      ],
    },
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'assignees', type: 'user' as const, allowMultiple: true },
        {
          id: 3,
          name: 'team',
          type: 'relationship' as const,
          relatedTable: 'teams',
          relationType: 'many-to-one' as const,
        },
      ],
    },
  ],
}

type SharedAppsRecords = {
  readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
}

test.describe('US-TABLES-VIEWS-FILTERING: contains on a field holding several people', () => {
  eachDialect('membership, not substring', (dialect) => {
    test(
      'APP-TABLES-VIEWS-028: a view whose filter is contains on a multi-person user field starts on both engines and lists exactly the rows whose list holds that person, while a single-person or text field keeps its text match',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: an app declaring a view that filters `collaborators contains
        // usr-ada`, on a multi-person user field
        // WHEN: it starts
        await startServerWithSchema(sharedAppsApp, { databaseEngine: dialect })
        await executeQuery([...sharedAppsSeed(dialect)])

        // THEN: the view the database holds lists the two apps whose list holds
        // Ada — not Northwind (empty list), and not the Lookalike, whose one id
        // merely CONTAINS `usr-ada` as text
        const shared = await executeQuery('SELECT title FROM shared_with_ada ORDER BY title')
        expect(shared.rows).toEqual([{ title: 'Atlas storefront' }, { title: 'Harbor console' }])

        // AND: reading through the view by the records API agrees with it
        const viaApi = await request.get('/api/tables/shared_apps/records?view=shared_with_ada')
        expect(viaApi.status(), await viaApi.text()).toBe(200)
        const titles = ((await viaApi.json()) as SharedAppsRecords).records
          .map((record) => record.fields.title)
          .sort()
        expect(titles).toEqual(['Atlas storefront', 'Harbor console'])

        // AND: `contains` on a single-person field is a case-folded text match: `USR-ADA` lists
        // Ada's app AND the one owned by `usr-ada-2`
        const ownerLike = await executeQuery('SELECT title FROM owner_like_ada ORDER BY title')
        expect(ownerLike.rows).toEqual([
          { title: 'Atlas storefront' },
          { title: 'Northwind portal' },
        ])

        // AND: `contains` on a text field is a case-folded text match
        const portals = await executeQuery('SELECT title FROM portals ORDER BY title')
        expect(portals.rows).toEqual([{ title: 'Lookalike portal' }, { title: 'Northwind portal' }])
      }
    )

    test(
      'APP-TABLES-VIEWS-029: a count whose filter is contains on a multi-person user field counts the related rows whose list holds that person, on both engines',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a team whose `ada_tasks` count keeps the tasks assigned to Ada
        await startServerWithSchema(assignedTasksApp, { databaseEngine: dialect })
        await executeQuery([
          ...sharedAppsAccounts(dialect),
          "INSERT INTO teams (name) VALUES ('Platform')",
          `INSERT INTO tasks (title, assignees, team) VALUES
             ('Rotate the signing keys', ${storedPeople(dialect, ['usr-ada', 'usr-bo'])}, 1),
             ('Patch the ingress', ${storedPeople(dialect, ['usr-ada'])}, 1),
             ('Review the runbook', ${storedPeople(dialect, ['usr-ada-2'])}, 1),
             ('Archive old logs', ${storedPeople(dialect, [])}, 1)`,
        ])

        // WHEN: reading the team
        const team = await executeQuery("SELECT ada_tasks FROM teams WHERE name = 'Platform'")

        // THEN: two of its four tasks are Ada's — a substring match counts
        // three (the `usr-ada-2` task), an unfiltered count four
        expect(Number(team.ada_tasks)).toBe(2)
      }
    )
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Comparing a field that holds several values (APP-TABLES-VIEWS-042..045)
//
// A multi-select, a `user` field with `allowMultiple: true` and a many-to-many
// link hold a LIST. One rule, whatever the operator's spelling:
//  - `equals` / `in` keep a record holding AT LEAST ONE of the values;
//  - `notEquals` / `notIn` keep a record holding something, and NONE of them;
//  - a record whose field is empty, never set or emptied, is kept by neither,
//    as on a field holding one value (APP-TABLES-VIEWS-020).
//
// The five notes below separate every wrong reading from the right one: the
// value alone, the value among others, another value, an emptied list, and a
// list never set.
// ─────────────────────────────────────────────────────────────────────────────

/** The four comparisons a view can hold, on one field and one value. */
const comparisonViews = (
  prefix: string,
  field: string,
  value: string,
  permissions: { readonly public: true } | { readonly read: readonly string[] }
) =>
  (
    [
      ['equals', value],
      ['in', [value]],
      ['notEquals', value],
      ['notIn', [value]],
    ] as const
  ).map(([operator, compared]) => ({
    id: `${prefix}_${operator.toLowerCase()}`,
    name: `${prefix} ${operator}`,
    fields: ['title'],
    filters: { field, operator, value: compared },
    permissions,
  }))

/** What each of the four views lists: `holding` for `equals` / `in`, `without` for the other two. */
const comparisonAnswers = (
  prefix: string,
  holding: readonly string[],
  without: readonly string[]
): Readonly<Record<string, readonly string[]>> => ({
  [`${prefix}_equals`]: holding,
  [`${prefix}_in`]: holding,
  [`${prefix}_notequals`]: without,
  [`${prefix}_notin`]: without,
})

/** Briefing notes marked with one or several topics, some of them internal. */
const briefingNotesApp = {
  name: 'briefing-notes',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'notes',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'topics',
          type: 'multi-select' as const,
          options: ['internal', 'open', 'press'],
        },
        { id: 3, name: 'type', type: 'multi-select' as const, options: ['memo', 'notice'] },
      ],
      permissions: { read: ['admin'] },
      views: [
        ...comparisonViews('topics', 'topics', 'internal', { public: true }),
        ...comparisonViews('types', 'type', 'memo', { public: true }),
      ],
    },
  ],
}

const BRIEFING_NOTES = (dialect: 'postgres' | 'sqlite'): readonly string[] => [
  `INSERT INTO notes (title, topics, type) VALUES
     ('Budget cuts', ${storedPeople(dialect, ['internal'])}, ${storedPeople(dialect, ['notice'])}),
     ('Merger talks', ${storedPeople(dialect, ['open', 'internal'])}, ${storedPeople(dialect, ['memo'])}),
     ('Opening hours', ${storedPeople(dialect, ['open'])}, ${storedPeople(dialect, ['notice', 'memo'])}),
     ('Cleared draft', ${storedPeople(dialect, [])}, ${storedPeople(dialect, [])}),
     ('Untouched draft', NULL, NULL)`,
]

/** What the eight public views of the notes list, by topic and by type. */
const BRIEFING_ANSWERS = {
  ...comparisonAnswers('topics', ['Budget cuts', 'Merger talks'], ['Opening hours']),
  ...comparisonAnswers('types', ['Merger talks', 'Opening hours'], ['Budget cuts']),
}

/** Design reviews, each naming the people who review it. */
const designReviewsApp = {
  name: 'design-reviews',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'reviews',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'reviewers', type: 'user' as const, allowMultiple: true },
      ],
      permissions: { read: ['admin', 'viewer'] },
      views: comparisonViews('reviewers', 'reviewers', 'usr-ada', { read: ['viewer'] }),
    },
  ],
}

const DESIGN_REVIEWS = (dialect: 'postgres' | 'sqlite'): readonly string[] => [
  ...sharedAppsAccounts(dialect),
  `INSERT INTO reviews (title, reviewers) VALUES
     ('Checkout flow', ${storedPeople(dialect, ['usr-ada'])}),
     ('Search page', ${storedPeople(dialect, ['usr-bo', 'usr-ada'])}),
     ('Billing screen', ${storedPeople(dialect, ['usr-ada-2'])}),
     ('Empty review', ${storedPeople(dialect, [])}),
     ('Unassigned review', NULL)`,
]

/**
 * Case files linked to labels kept by the office alone: a visitor reads
 * neither table, and the public views are the only door to a file's title.
 */
const caseFilesApp = {
  name: 'case-files',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'labels',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: ['admin'], create: ['admin'] },
    },
    {
      id: 2,
      name: 'case_files',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'labels',
          type: 'relationship' as const,
          relatedTable: 'labels',
          relationType: 'many-to-many' as const,
        },
      ],
      permissions: { read: ['admin'], create: ['admin'] },
      views: comparisonViews('labels', 'labels', '1', { public: true }),
    },
  ],
}

/** A team counting the tasks that hold a mark or a person, and those that do not. */
const markedTasksApp = {
  name: 'marked-tasks',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'teams',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'tasks',
          type: 'relationship' as const,
          relatedTable: 'tasks',
          relationType: 'one-to-many' as const,
          foreignKey: 'team',
        },
        ...(
          [
            ['urgent_tasks', 'marks', 'equals', 'urgent'],
            ['calm_tasks', 'marks', 'notIn', ['urgent']],
            ['ada_tasks', 'assignees', 'in', ['usr-ada']],
            ['other_tasks', 'assignees', 'notEquals', 'usr-ada'],
          ] as const
        ).map(([name, field, operator, value], index) => ({
          id: index + 3,
          name,
          type: 'count' as const,
          relationshipField: 'tasks',
          filters: { field, operator, value },
        })),
      ],
    },
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'marks',
          type: 'multi-select' as const,
          options: ['urgent', 'billable', 'waiting'],
        },
        { id: 3, name: 'assignees', type: 'user' as const, allowMultiple: true },
        {
          id: 4,
          name: 'team',
          type: 'relationship' as const,
          relatedTable: 'teams',
          relationType: 'many-to-one' as const,
        },
      ],
    },
  ],
}

type ViewReader = {
  get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
}

type RecordWriter = {
  post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
}

/** Every view of `table` lists exactly the titles `expected` gives it, the four compared at once. */
const expectViewsToList = async (
  request: ViewReader,
  table: string,
  expected: Readonly<Record<string, readonly string[]>>
): Promise<void> => {
  const listed: Record<string, readonly unknown[]> = {}
  for (const view of Object.keys(expected)) {
    const response = await request.get(`/api/tables/${table}/views/${view}/records`)
    expect(response.status(), view).toBe(200)
    listed[view] = await articleTitles(response)
  }
  expect(listed).toEqual(expected)
}

/** Two labels, "Sealed" (1) and "Civil" (2), and the files linked to one, both or none. */
const seedCaseFiles = async (request: RecordWriter): Promise<void> => {
  for (const name of ['Sealed', 'Civil']) {
    const label = await request.post('/api/tables/labels/records', { data: { name } })
    expect(label.status(), name).toBe(201)
  }
  for (const [title, labels] of [
    ['Adoption file', ['1']],
    ['Trade secret', ['2', '1']],
    ['Boundary dispute', ['2']],
    ['Unsorted file', []],
  ] as const) {
    const file = await request.post('/api/tables/case_files/records', {
      data: { title, labels },
    })
    expect(file.status(), title).toBe(201)
  }
}

/** One team and its six tasks, the last two holding nothing. */
const MARKED_TASKS = (dialect: 'postgres' | 'sqlite'): readonly string[] => {
  const held = (values: readonly string[]) => storedPeople(dialect, values)
  return [
    "INSERT INTO teams (name) VALUES ('Platform')",
    `INSERT INTO tasks (title, marks, assignees, team) VALUES
       ('Rotate the signing keys', ${held(['urgent'])}, ${held(['usr-ada'])}, 1),
       ('Patch the ingress', ${held(['billable', 'urgent'])}, ${held(['usr-bo', 'usr-ada'])}, 1),
       ('Renew the contract', ${held(['urgent', 'waiting'])}, ${held(['usr-bo'])}, 1),
       ('Review the runbook', ${held(['billable'])}, ${held(['usr-ada-2'])}, 1),
       ('Archive old logs', ${held([])}, ${held([])}, 1),
       ('Sort the backlog', NULL, NULL, 1)`,
  ]
}

/** The four counts of the one team, by the marks and the people its tasks hold. */
const expectMarkedTaskCounts = async (
  executeQuery: (sql: string) => Promise<Readonly<Record<string, unknown>>>
): Promise<void> => {
  const team = await executeQuery("SELECT * FROM teams WHERE name = 'Platform'")
  expect({
    urgent: Number(team.urgent_tasks),
    calm: Number(team.calm_tasks),
    ada: Number(team.ada_tasks),
    others: Number(team.other_tasks),
  }).toEqual({ urgent: 3, calm: 1, ada: 2, others: 2 })
}

/** The four apps of APP-TABLES-VIEWS-042 to -045 in one, so the regression boots them once. */
const severalValuesUnionApp = {
  name: 'several-values',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    ...briefingNotesApp.tables,
    ...designReviewsApp.tables,
    ...caseFilesApp.tables,
    ...markedTasksApp.tables,
  ].map((table, index) => ({ ...table, id: index + 1 })),
}

test.describe('US-TABLES-VIEWS-FILTERING: comparing a field that holds several values', () => {
  eachDialect('several values', (dialect) => {
    test(
      'APP-TABLES-VIEWS-042: public views comparing a multi-select list a note by the options it holds: equals and in keep the notes holding the option, notEquals and notIn the notes holding others only, and a note with none is in no view, whatever the field is called',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN: notes only an admin reads, with four public views comparing
        // their topics with `internal` and four comparing the field called
        // `type` with `memo`, and a visitor who is not signed in
        await startServerWithSchema(briefingNotesApp, { databaseEngine: dialect })
        await executeQuery([...BRIEFING_NOTES(dialect)])
        expect((await request.get('/api/tables/notes/records')).status()).toBe(401)

        // WHEN: the visitor reads each public view
        // THEN: equals and in list the two notes holding the value, alone or
        // among others; notEquals and notIn the one note holding others only
        await expectViewsToList(request, 'notes', BRIEFING_ANSWERS)

        // AND: the copy of each view the database holds lists the same notes
        const stored: Record<string, readonly unknown[]> = {}
        for (const view of Object.keys(BRIEFING_ANSWERS)) {
          const { rows } = await executeQuery(`SELECT title FROM ${view} ORDER BY title`)
          stored[view] = rows.map((row) => row.title)
        }
        expect(stored).toEqual(BRIEFING_ANSWERS)
      }
    )

    test(
      'APP-TABLES-VIEWS-043: views a role reads, comparing a field holding several people, list a review by the people it names: equals and in keep the reviews naming the person, notEquals and notIn the reviews naming others only, and a review naming no one is in no view',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request, createAuthenticatedViewer }) => {
        // GIVEN: reviews with four views comparing their reviewers with Ada,
        // read by a viewer; one review names an account whose id starts as hers
        await startServerWithSchema(designReviewsApp, { databaseEngine: dialect })
        await executeQuery([...DESIGN_REVIEWS(dialect)])
        await createAuthenticatedViewer({ email: 'lena@studio.example' })

        // WHEN: the viewer reads each view
        // THEN: equals and in list the two reviews naming Ada, alone or among
        // others; notEquals and notIn the one review naming someone else
        await expectViewsToList(
          request,
          'reviews',
          comparisonAnswers('reviewers', ['Checkout flow', 'Search page'], ['Billing screen'])
        )
      }
    )

    test(
      'APP-TABLES-VIEWS-044: public views comparing a many-to-many link list a file by the records it is linked to, even to a visitor who may not read them: equals and in keep the files linked to the record, notEquals and notIn the files linked to others only, and a file with no link is in no view',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, createAuthenticatedAdmin, signOut, request }) => {
        // GIVEN: case files linked to labels, both read by the office alone,
        // with four public views comparing the labels with "Sealed" (label 1)
        await startServerWithSchema(caseFilesApp, { databaseEngine: dialect })
        await createAuthenticatedAdmin({ email: 'office@court.example' })
        await seedCaseFiles(request)
        await signOut()
        expect((await request.get('/api/tables/case_files/records')).status()).toBe(401)

        // WHEN: a visitor reads each public view
        // THEN: equals and in list the two files linked to "Sealed", alone or
        // among other labels; notEquals and notIn the one file linked to
        // another label only
        await expectViewsToList(
          request,
          'case_files',
          comparisonAnswers('labels', ['Adoption file', 'Trade secret'], ['Boundary dispute'])
        )
      }
    )

    test(
      'APP-TABLES-VIEWS-045: a count whose filter compares a multi-select or a field holding several people counts the related records by the values they hold, on both engines',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: a team with six tasks, counted by the mark "urgent" and by Ada
        await startServerWithSchema(markedTasksApp, { databaseEngine: dialect })
        await executeQuery([...sharedAppsAccounts(dialect), ...MARKED_TASKS(dialect)])

        // WHEN: reading the team
        // THEN: three tasks are urgent and one holds other marks only; two name
        // Ada and two name other people only. The two empty tasks are in none
        await expectMarkedTaskCounts(executeQuery)
      }
    )
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// The database's copy of a view naming the reader matches no row (APP-TABLES-VIEWS-030)
//
// A view is also created in the database (`CREATE VIEW`), once, at boot — with
// no reader to resolve `$currentUser.id` against. The records API reads a view
// for each reader (APP-TABLES-VIEWS-026), but the stored copy can only answer
// "nobody": a condition naming the reader must compile to a condition no row
// satisfies. Two wrong answers are possible, and the seed separates both from
// the right one:
//  - comparing the reference as TEXT lists a row whose owner literally reads `$currentUser.id`;
//  - DROPPING the unresolvable condition — what an empty group does in the
//    filter compiler a view and a lookup share — widens `open AND mine` to every
//    open ticket, and `mine OR shared` to the whole table.
// ─────────────────────────────────────────────────────────────────────────────

const deskTicketsApp = {
  name: 'help-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'desk_tickets',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'owner', type: 'created-by' as const },
        { id: 4, name: 'watchers', type: 'user' as const, allowMultiple: true },
      ],
      permissions: { read: 'authenticated' as const },
      views: [
        {
          id: 'my_open_tickets',
          name: 'My open tickets',
          filters: {
            and: [
              { field: 'status', operator: 'equals', value: 'open' },
              { field: 'owner', operator: 'equals', value: '$currentUser.id' },
            ],
          },
        },
        {
          id: 'my_tickets',
          name: 'Mine or watched',
          filters: {
            or: [
              { field: 'owner', operator: 'equals', value: '$currentUser.id' },
              { field: 'watchers', operator: 'contains', value: '$currentUser.id' },
            ],
          },
        },
      ],
    },
  ],
}

/**
 * The register, the shared apps, the team's tasks and the help desk of
 * APP-TABLES-VIEWS-026..030 in one app, so the regression boots them once.
 * Table and view names are distinct across the four; only the ids are
 * renumbered.
 */
const readerUnionApp = {
  name: 'reader-register',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    ...appRegisterWithMineApp.tables,
    ...sharedAppsApp.tables,
    ...assignedTasksApp.tables,
    ...deskTicketsApp.tables,
  ].map((table, index) => ({ ...table, id: index + 1 })),
}

test.describe('US-TABLES-VIEWS-FILTERING: the stored copy of a view naming the reader', () => {
  eachDialect('no reader at boot', (dialect) => {
    test(
      'APP-TABLES-VIEWS-030: the copy of a view the database holds, whose filter names the reader, lists no row — never the rows a dropped condition would admit, nor a row holding the reference as text',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: two views naming the reader, one inside an `and` beside a
        // literal condition, one as both sides of an `or`
        await startServerWithSchema(deskTicketsApp, { databaseEngine: dialect })
        // AND: three tickets — Ada's open one, one whose owner column reads the
        // reference itself, and Bo's closed one, which Ada watches
        await executeQuery([
          ...sharedAppsAccounts(dialect),
          `INSERT INTO desk_tickets (title, status, owner, watchers) VALUES
             ('Printer jam on floor 3', 'open', 'usr-ada', ${storedPeople(dialect, [])}),
             ('VPN drops every hour', 'open', '$currentUser.id', ${storedPeople(dialect, ['$currentUser.id'])}),
             ('Badge reader reset', 'closed', 'usr-bo', ${storedPeople(dialect, ['usr-ada'])})`,
        ])

        // THEN (control): the table holds the three tickets, two of them open
        const open = await executeQuery(
          "SELECT title FROM desk_tickets WHERE status = 'open' ORDER BY title"
        )
        expect(open.rows).toHaveLength(2)

        // WHEN: the stored copy of "My open tickets" is read — no reader exists
        // at this level
        const myOpen = await executeQuery('SELECT title FROM my_open_tickets ORDER BY title')

        // THEN: it lists nothing: not the two open tickets (the reader condition
        // dropped), not the VPN ticket (the reference compared as text)
        expect(myOpen.rows).toEqual([])

        // WHEN: the stored copy of "Mine or watched" is read
        const mine = await executeQuery('SELECT title FROM my_tickets ORDER BY title')

        // THEN: it lists nothing either — an `or` whose every side names the
        // reader is not an empty group that restricts nothing
        expect(mine.rows).toEqual([])
      }
    )
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// A relative date in a view filter (APP-TABLES-VIEWS-034 … -038)
//
// A page's `dataSource.filter` and a records API `?filter=` resolve `$today`,
// `$today±N`, `$startOfMonth` and `$now±N` per request (pages relative dates).
// The same token in a view's `filters` resolves when the view is read, through `?view=` and through
// its own records route.
//
// The server clock is pinned with SOVRIUM_DEV_CLOCK to 15:30 UTC on Friday
// 9 October 2026, far from midnight, so "today" is 9 October in any instance
// time zone between UTC-15 and UTC+8: these criteria hold whether the day is
// read in UTC or in the instance's own zone.
// ─────────────────────────────────────────────────────────────────────────────

const EDITORIAL_NOW = '2026-10-09T15:30:00Z'

/** An editorial calendar: articles with a publication day, and two views over it. */
const editorialCalendarApp = {
  name: 'editorial-calendar',
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'public_on', type: 'date' as const },
      ],
      permissions: { read: 'all' as const },
      views: [
        {
          id: 'published',
          name: 'Published',
          filters: { field: 'public_on', operator: 'lessThanOrEqual', value: '$today' },
        },
        {
          id: 'next_seven_days',
          name: 'Next seven days',
          filters: {
            and: [
              { field: 'public_on', operator: 'greaterThan', value: '$today' },
              { field: 'public_on', operator: 'lessThanOrEqual', value: '$today+7d' },
            ],
          },
        },
      ],
    },
  ],
}

/** Four articles around Friday 9 October 2026: one long out, one out today, one next week, one in December. */
const EDITORIAL_ROWS = [
  `INSERT INTO articles (title, public_on) VALUES
    ('Launch recap', '2026-10-01'),
    ('Pricing update', '2026-10-09'),
    ('Roadmap preview', '2026-10-12'),
    ('Year in review', '2026-12-31')`,
]

type TitledRecords = {
  readonly records: readonly { readonly fields: Readonly<Record<string, unknown>> }[]
}

/** The titles a records read answered, sorted. */
const articleTitles = async (response: {
  json: () => Promise<unknown>
}): Promise<readonly unknown[]> =>
  ((await response.json()) as TitledRecords).records.map((r) => r.fields.title).sort()

/** An uptime log: checks with an instant, and a view of the last hour. */
const uptimeLogApp = {
  name: 'uptime-log',
  tables: [
    {
      id: 1,
      name: 'checks',
      fields: [
        { id: 1, name: 'monitor', type: 'single-line-text' as const },
        { id: 2, name: 'checked_at', type: 'datetime' as const },
      ],
      permissions: { read: 'all' as const },
      views: [
        {
          id: 'last_hour',
          name: 'Last hour',
          filters: { field: 'checked_at', operator: 'greaterThanOrEqual', value: '$now-1h' },
        },
      ],
    },
  ],
}

/** Checks around 15:30 UTC: two within the hour, one seventy minutes old, one the day before. */
const UPTIME_ROWS = [
  `INSERT INTO checks (monitor, checked_at) VALUES
    ('api-eu', '2026-10-09T15:10:00.000Z'),
    ('api-us', '2026-10-09T14:35:00.000Z'),
    ('website', '2026-10-09T14:20:00.000Z'),
    ('backup', '2026-10-08T09:30:00.000Z')`,
]

/** The calendar and the log in one app: the regression boots them once. */
const relativeDateUnionApp = {
  name: 'relative-dates',
  tables: [...editorialCalendarApp.tables, ...uptimeLogApp.tables].map((table, index) => ({
    ...table,
    id: index + 1,
  })),
}

/**
 * A members-only newsroom whose desk publishes some slices to visitors: the
 * table is read by signed-in members only, and each public view is the only
 * door a visitor has. Both views carry a valid relative date: a value outside
 * the grammar (`$today+1m`) is refused at start (APP-TABLES-VIEWS-037).
 */
/** A public view of the newsroom's articles, filtered on their publication day. */
const publicDateView = (
  id: string,
  name: string,
  operator: 'greaterThanOrEqual' | 'notEquals',
  value: string
) => ({
  id,
  name,
  fields: ['title', 'public_on'],
  filters: { field: 'public_on', operator, value },
  permissions: { public: true as const },
})

const newsroomApp = {
  name: 'members-newsroom',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'articles',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'public_on', type: 'date' as const },
      ],
      permissions: { read: 'authenticated' as const },
      views: [
        publicDateView('from_today', 'From today on', 'greaterThanOrEqual', '$today'),
        publicDateView('not_today', 'Any day but today', 'notEquals', '$today'),
      ],
    },
  ],
}

/** The newsroom criterion on one server, shared by the @spec and the regression step. */
const expectNewsroomServesOnlyAdmittedRows = async (
  request: {
    get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  },
  executeQuery: ExecuteQueryFn
): Promise<void> => {
  await executeQuery(EDITORIAL_ROWS)

  // THEN (control): signed out, the table and a view read through `?view=`
  // answer 401 — the public views are a visitor's only door
  expect((await request.get('/api/tables/articles/records')).status()).toBe(401)
  expect((await request.get('/api/tables/articles/records?view=from_today')).status()).toBe(401)

  const viaView = async (view: string) => {
    const response = await request.get(`/api/tables/articles/views/${view}/records`)
    expect(response.status(), view).toBe(200)
    return articleTitles(response)
  }

  // THEN: on or after today lists today's and Monday's articles, never the
  // one out since the 1st
  expect(await viaView('from_today')).toEqual([
    'Pricing update',
    'Roadmap preview',
    'Year in review',
  ])

  // THEN: any day but today leaves today's article out, and only it
  expect(await viaView('not_today')).toEqual(['Launch recap', 'Roadmap preview', 'Year in review'])
}

/**
 * A studio's projects, each counting, summing and listing its tasks through
 * `filters` on a relative date. The tasks are dated in 2020 and in 2099, far
 * enough apart that the answer does not depend on the hour, the day the suite
 * runs, or the database's time zone: these computed fields are read through
 * the table's read view, so a token there reads the database's own clock.
 */
const studioProjectsApp = {
  name: 'studio-projects',
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'tasks',
          type: 'relationship' as const,
          relatedTable: 'tasks',
          relationType: 'one-to-many' as const,
          foreignKey: 'project',
        },
        {
          id: 3,
          name: 'upcoming_count',
          type: 'count' as const,
          relationshipField: 'tasks',
          filters: { field: 'due_on', operator: 'greaterThan' as const, value: '$today' },
        },
        {
          id: 4,
          name: 'overdue_hours',
          type: 'rollup' as const,
          relationshipField: 'tasks',
          relatedField: 'hours',
          aggregation: 'SUM' as const,
          filters: { field: 'due_on', operator: 'lessThan' as const, value: '$today' },
        },
        {
          id: 5,
          name: 'upcoming_titles',
          type: 'lookup' as const,
          relationshipField: 'project',
          relatedField: 'title',
          filters: { field: 'due_on', operator: 'greaterThanOrEqual' as const, value: '$today' },
        },
      ],
      permissions: { read: 'all' as const },
    },
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'hours', type: 'integer' as const },
        { id: 3, name: 'due_on', type: 'date' as const },
        {
          id: 4,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: 'all' as const },
    },
  ],
}

/**
 * The studio's projects with one more count, `malformed_count`, filtering on
 * `$today+1m`, a month ahead in the author's mind, which the grammar does not
 * hold (months are anchors only). Refused (APP-TABLES-VIEWS-040).
 */
const studioProjectsWithMalformedCount = {
  ...studioProjectsApp,
  tables: studioProjectsApp.tables.map((table) =>
    table.name === 'projects'
      ? {
          ...table,
          fields: [
            ...table.fields,
            {
              id: 6,
              name: 'malformed_count',
              type: 'count' as const,
              relationshipField: 'tasks',
              filters: { field: 'due_on', operator: 'notEquals' as const, value: '$today+1m' },
            },
          ],
        }
      : table
  ),
}

/** One project with two tasks long overdue and one due in 2099. */
const STUDIO_ROWS = [
  "INSERT INTO projects (id, name) VALUES (1, 'Harbor rebrand')",
  `INSERT INTO tasks (title, hours, due_on, project) VALUES
    ('Logo sketches', 6, '2020-03-02', 1),
    ('Colour study', 4, '2020-03-09', 1),
    ('Centenary edition', 10, '2099-06-01', 1)`,
]

test.describe('US-TABLES-VIEWS-FILTERING: a relative date in a view filter', () => {
  test(
    'APP-TABLES-VIEWS-034: a view filtered on $today and $today+7d lists the rows of the day it is read, through ?view= and the view records route',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an editorial calendar read on Friday 9 October 2026 at 15:30 UTC,
      // with an article out since the 1st, one out today, one due Monday 12th
      // and one due on 31 December
      await startServerWithSchema(editorialCalendarApp, {
        env: { SOVRIUM_DEV_CLOCK: EDITORIAL_NOW },
      })
      await executeQuery(EDITORIAL_ROWS)

      // THEN (control): unfiltered, the table lists all four articles
      expect(await articleTitles(await request.get('/api/tables/articles/records'))).toEqual([
        'Launch recap',
        'Pricing update',
        'Roadmap preview',
        'Year in review',
      ])

      // WHEN: a visitor reads the Published view, by both routes
      // THEN: it lists the articles dated today or earlier, today's included,
      // and neither of the two still to come
      for (const url of [
        '/api/tables/articles/records?view=published',
        '/api/tables/articles/views/published/records',
      ]) {
        const response = await request.get(url)
        expect(response.status(), url).toBe(200)
        expect(await articleTitles(response), url).toEqual(['Launch recap', 'Pricing update'])
      }

      // WHEN: the visitor reads the Next seven days view, by both routes
      // THEN: it lists Monday's article only — not today's, which is not after
      // today, and not December's, which is past 16 October
      for (const url of [
        '/api/tables/articles/records?view=next_seven_days',
        '/api/tables/articles/views/next_seven_days/records',
      ]) {
        const response = await request.get(url)
        expect(response.status(), url).toBe(200)
        expect(await articleTitles(response), url).toEqual(['Roadmap preview'])
      }
    }
  )

  test(
    'APP-TABLES-VIEWS-035: a view filtered on $now-1h lists the rows of the last hour before the request, the same on SQLite and on PostgreSQL',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: an uptime log read at 15:30 UTC, with checks at 15:10 and
        // 14:35, one at 14:20 (seventy minutes old) and one the day before
        await startServerWithSchema(uptimeLogApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DEV_CLOCK: EDITORIAL_NOW },
        })
        await executeQuery(UPTIME_ROWS)

        // WHEN: the Last hour view is read
        const response = await request.get('/api/tables/checks/views/last_hour/records')
        expect(response.status(), dialect).toBe(200)
        const monitors = ((await response.json()) as TitledRecords).records
          .map((r) => r.fields.monitor)
          .sort()

        // THEN: it lists the two checks since 14:30, and not the one of 14:20
        // nor yesterday's
        expect(monitors, dialect).toEqual(['api-eu', 'api-us'])
      }
    }
  )

  test(
    "APP-TABLES-VIEWS-036: on both engines, the copy of a view the database holds reads a relative date against the database's clock when it is queried",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: the editorial calendar, its copy of Published created in the
        // database at boot, with one article from 2020 and one due in 2099 —
        // dates far enough apart that the answer does not depend on the hour
        // or on the database's time zone
        await startServerWithSchema(editorialCalendarApp, { databaseEngine: dialect })
        await executeQuery([
          "INSERT INTO articles (title, public_on) VALUES ('Archive note', '2020-01-15'), ('Centenary', '2099-12-31')",
        ])

        // WHEN: a SQL client reads the stored copy of the view
        const published = await executeQuery('SELECT title FROM published ORDER BY title')

        // THEN: it lists the 2020 article, and not the one due in 2099 — never
        // nothing, which is what comparing with the text '$today' answers
        expect(published.rows, dialect).toEqual([{ title: 'Archive note' }])
      }
    }
  )

  test(
    'APP-TABLES-VIEWS-037: a view filter value that claims to be a relative date and is not one is refused at validate and at start, naming the view, the value and the tokens that exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the editorial calendar with a view written `$today+1m`, a month
      // ahead in the author's mind, which the grammar does not hold (months
      // are anchors only)
      const nextMonthApp = {
        ...editorialCalendarApp,
        tables: editorialCalendarApp.tables.map((table) => ({
          ...table,
          views: [
            {
              id: 'next_month',
              name: 'Next month',
              filters: {
                field: 'public_on',
                operator: 'lessThanOrEqual' as const,
                value: '$today+1m',
              },
            },
          ],
        })),
      }
      const configPath = await createTempConfigFile(JSON.stringify(nextMonthApp), 'json')

      try {
        // WHEN: the config is validated
        const result = await captureCliCommand('validate', [configPath])
        const output = `${result.stdout}\n${result.stderr}`

        // THEN: it is refused, naming the view, the value and the tokens that
        // exist, with no warning left over
        expect(result.exitCode, output).not.toBe(0)
        expect(output).toContain('next_month')
        expect(output).toContain('$today+1m')
        expect(output).toContain('$startOfMonth')
        expect(output).not.toMatch(/Warning:.*\$today\+1m/)
      } finally {
        await cleanupTempConfigFile(configPath)
      }

      // WHEN: the same calendar is started
      // THEN: the start is refused with the same sentence
      await expect(startServerWithSchema(nextMonthApp)).rejects.toThrow(
        /next_month[\s\S]*\$today\+1m[\s\S]*\$startOfMonth/
      )

      // POSITIVE CONTROL: the calendar as written, with `$today` and
      // `$today+7d`, validates with no word about a relative date, and starts
      const validPath = await createTempConfigFile(JSON.stringify(editorialCalendarApp), 'json')
      try {
        const valid = await captureCliCommand('validate', [validPath])
        expect(valid.exitCode).toBe(0)
        expect(valid.stderr).not.toContain('is not a relative date')
      } finally {
        await cleanupTempConfigFile(validPath)
      }
      await startServerWithSchema(editorialCalendarApp, { freshDatabase: true })
    }
  )

  test(
    'APP-TABLES-VIEWS-038: on SQLite, a public view of a members-only table filtered on a relative date lists to a visitor only the records its filter admits',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: the members-only newsroom read on Friday 9 October 2026 at
      // 15:30 UTC, on SQLite, with articles out on the 1st and today, due on
      // Monday 12th and on 31 December, and a visitor who is not signed in
      await startServerWithSchema(newsroomApp, {
        databaseEngine: 'sqlite',
        env: { SOVRIUM_DEV_CLOCK: EDITORIAL_NOW },
      })

      // WHEN: the visitor reads each public view through its records route
      // THEN: each lists exactly the records its filter admits
      await expectNewsroomServesOnlyAdmittedRows(request, executeQuery)
    }
  )

  test(
    'APP-TABLES-VIEWS-039: on both engines, the filters of a count, a rollup and a lookup read a relative date when the record is read',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: a project with two tasks due in March 2020 (6 and 4 hours)
        // and one due in June 2099 (10 hours)
        await startServerWithSchema(studioProjectsApp, { databaseEngine: dialect })
        await executeQuery(STUDIO_ROWS)

        // WHEN: the project is read from the table's read view, as a SQL client
        // reads it
        const stored = await executeQuery('SELECT * FROM projects WHERE id = 1')

        // THEN: the count holds the one task still to come, the rollup sums
        // the ten overdue hours, and the lookup lists the task still to come
        expect(Number(stored.upcoming_count), dialect).toBe(1)
        expect(Number(stored.overdue_hours), dialect).toBe(10)
        expect(stored.upcoming_titles, dialect).toBe('Centenary edition')

        // WHEN: the project is read through the records API
        const response = await request.get('/api/tables/projects/records')
        expect(response.status(), dialect).toBe(200)
        const [project] = (
          (await response.json()) as {
            records: readonly { fields: Readonly<Record<string, unknown>> }[]
          }
        ).records

        // THEN: the API serves the same three values
        expect(Number(project?.fields.upcoming_count), dialect).toBe(1)
        expect(Number(project?.fields.overdue_hours), dialect).toBe(10)
        expect(String(project?.fields.upcoming_titles), dialect).toBe('Centenary edition')
      }
    }
  )

  test(
    'APP-TABLES-VIEWS-040: a count, rollup or lookup filter value that claims to be a relative date and is not one is refused at validate and at start, naming the table, the field and the value',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the studio's projects, whose malformed_count filters on
      // `$today+1m`, a month ahead in the author's mind
      const configPath = await createTempConfigFile(
        JSON.stringify(studioProjectsWithMalformedCount),
        'json'
      )
      try {
        // WHEN: the config is validated
        const result = await captureCliCommand('validate', [configPath])
        const output = `${result.stdout}\n${result.stderr}`

        // THEN: it is refused, naming the table, the field, the value and the
        // tokens that exist, with no warning left over
        expect(result.exitCode, output).not.toBe(0)
        expect(output).toContain('projects')
        expect(output).toContain('malformed_count')
        expect(output).toContain('$today+1m')
        expect(output).toContain('$startOfMonth')
        expect(output).not.toMatch(/Warning:.*\$today\+1m/)

        // AND: the fields written with valid tokens are not named
        expect(output).not.toContain('upcoming_count')
        expect(output).not.toContain('overdue_hours')
      } finally {
        await cleanupTempConfigFile(configPath)
      }

      // WHEN: the studio is started with that field
      // THEN: the start is refused with the same sentence
      await expect(startServerWithSchema(studioProjectsWithMalformedCount)).rejects.toThrow(
        /malformed_count[\s\S]*\$today\+1m/
      )

      // AND (control): without it, the studio starts
      await startServerWithSchema(studioProjectsApp, { freshDatabase: true })
    }
  )

  test(
    "APP-TABLES-VIEWS-041: a view reads $today as the instance's day through its records route on both engines, and its PostgreSQL copy reads the day in that zone while the SQLite copy keeps the UTC day",
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, executeQuery }) => {
      // GIVEN: an editorial calendar with a view of the articles out today
      const dueTodayApp = {
        name: 'editorial-calendar',
        tables: [
          {
            id: 1,
            name: 'articles',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' as const },
              { id: 2, name: 'public_on', type: 'date' as const },
            ],
            permissions: { read: 'all' as const },
            views: [
              {
                id: 'published',
                name: 'Published',
                filters: { field: 'public_on', operator: 'lessThanOrEqual', value: '$today' },
              },
              {
                id: 'out_today',
                name: 'Out today',
                filters: { field: 'public_on', operator: 'equals', value: '$today' },
              },
            ],
          },
        ],
      }

      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: an instance in Paris whose clock reads 23:30 UTC on Tuesday
        // 24 November 2026 (00:30 on the 25th in Paris), with one article out
        // on the 24th and one on the 25th
        await startServerWithSchema(dueTodayApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DEV_CLOCK: '2026-11-24T23:30:00Z', SOVRIUM_TIMEZONE: 'Europe/Paris' },
        })
        await executeQuery([
          "INSERT INTO articles (title, public_on) VALUES ('Pricing update', '2026-11-24'), ('Winter menu', '2026-11-25')",
        ])

        // WHEN: a visitor reads the Published and Out today views
        // THEN: today is the 25th: both articles are out, and the one out
        // today is the Winter menu, not the article of the UTC 24th
        const published = await request.get('/api/tables/articles/views/published/records')
        expect(published.status(), dialect).toBe(200)
        expect(await articleTitles(published), dialect).toEqual(['Pricing update', 'Winter menu'])
        const outToday = await request.get('/api/tables/articles/views/out_today/records')
        expect(await articleTitles(outToday), dialect).toEqual(['Winter menu'])
      }

      // The stored copy is read on the database's own clock, which no dev
      // clock moves, so its zone is chosen from the hour the test runs at:
      // one whose day differs from the UTC day at that hour, with an hour of
      // margin (UTC+14 from 11:00 UTC, UTC-12 before 11:00 UTC).
      const zone = new Date().getUTCHours() >= 11 ? 'Pacific/Kiritimati' : 'Etc/GMT+12'
      const dayIn = (timeZone: string): string =>
        new Intl.DateTimeFormat('en-CA', { timeZone }).format(new Date())
      const zoneDay = dayIn(zone)
      const utcDay = dayIn('UTC')
      expect(zoneDay, 'the chosen zone must name another day than UTC').not.toBe(utcDay)

      for (const { dialect, expected } of [
        { dialect: 'postgres', expected: 'In the zone' },
        { dialect: 'sqlite', expected: 'In UTC' },
      ] as const) {
        // GIVEN: an instance in that zone, with one article out on the zone's
        // day and one out on the UTC day
        await startServerWithSchema(dueTodayApp, {
          databaseEngine: dialect,
          freshDatabase: true,
          env: { SOVRIUM_TIMEZONE: zone },
        })
        await executeQuery([
          `INSERT INTO articles (title, public_on) VALUES ('In the zone', '${zoneDay}'), ('In UTC', '${utcDay}')`,
        ])

        // WHEN: a SQL client reads the stored copy of Out today
        const copy = await executeQuery('SELECT title FROM out_today ORDER BY title')

        // THEN: on PostgreSQL the copy reads today in the instance's zone; on
        // SQLite, which has no named zones, it keeps the UTC day
        expect(copy.rows, `${dialect} ${zone}`).toEqual([{ title: expected }])
      }
    }
  )
})
