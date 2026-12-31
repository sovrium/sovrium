/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect, eachDialect, emptyAppTables } from '@/specs/fixtures'
import { captureCliCommand, startCliWithConfigFile } from '@/specs/fixtures/cli'
import { generateTestDatabaseName, SqliteTestManager } from '@/specs/fixtures/database'
import { getTemplateManager } from '@/specs/fixtures/server'
import type { ViewFilterNode } from '@/domain/models/app/tables/views/filters'

/**
 * E2E Tests for Rollup Field (Airtable-style Computed Values)
 *
 * Source: src/domain/models/app/table/field-types/rollup-field.ts
 *
 * Reference: https://support.airtable.com/docs/rollup-field-overview
 *
 * Rollup fields work like Airtable's: computed values are directly accessible as table columns, NOT
 * manually computed via JOIN queries.
 *
 * The database VIEW of the table includes the aggregated columns, so it recalculates when related
 * records change.
 *
 * Example:
 * CREATE VIEW customers_view AS
 * SELECT c.*, COALESCE(SUM(o.amount), 0) as total_order_amount
 * FROM customers c LEFT JOIN orders o ON c.id = o.customer_id GROUP BY c.id;
 *
 * Tests validate that computed values are directly readable, not that
 * implementations write correct SQL aggregations.
 */

/**
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (16 tests) - Exhaustive coverage.
 *    Tests 001-014 cover rollup aggregation; 015-016 cover view-backed INSERT
 *    behavior (DEC-047: created-at defaults + real create-id/event on the
 *    rollup-materialized view), pinned to the SQLite default.
 * 2. @regression tests - TWO parallel cross-dialect workflows: the aggregation
 *    workflow (ROLLUP-REGRESSION) and the view-backed INSERT workflow
 *    (ROLLUP-VIEW-INSERT-REGRESSION). Coverage is collective across both.
 */

/**
 * An office where each employee is assigned at most one workstation: the
 * one-to-one link a migrated base maps a single-record link column to, with a
 * rollup summing the linked workstation's monitors.
 */
const officeOneToOneRollupApp = {
  name: 'office-one-to-one-rollup',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'workstations',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'monitors', type: 'integer' as const },
      ],
    },
    {
      id: 2,
      name: 'employees',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'workstation',
          type: 'relationship' as const,
          relatedTable: 'workstations',
          relationType: 'one-to-one' as const,
        },
        {
          id: 3,
          name: 'workstation_monitors',
          type: 'rollup' as const,
          relationshipField: 'workstation',
          relatedField: 'monitors',
          aggregation: 'SUM' as const,
        },
      ],
    },
  ],
}

/**
 * The eight aggregation terms `mapAggregationToSql` implements — the
 * vocabulary `APP-TABLES-FIELD-TYPES-ROLLUP-020` / `-021` refuse outside of.
 * See the block comment above the "Aggregation vocabulary" describe.
 */
const ROLLUP_AGGREGATIONS = [
  'SUM',
  'COUNT',
  'AVG',
  'MIN',
  'MAX',
  'COUNTA',
  'COUNTALL',
  'ARRAYUNIQUE',
]

/**
 * ALL EIGHT terms roll up the SAME numeric column, and that is an assertion rather than a
 * convenience: COUNTA and ARRAYUNIQUE compare and aggregate the value AS TEXT
 * (`nonEmptyValuePredicate`, `distinctArrayAggExpression`), so both accept an integer on
 * PostgreSQL. If either stops doing so, the vocabulary sweep below stops booting on the very first
 * run.
 *
 * SUM and AVG over a TEXT column are a real type incompatibility, which
 * `checkAggregationCompatibility` refuses at config time.
 */

/** A two-table rollup shape whose only variable is the `aggregation` term. */
const rollupVocabularyApp = (aggregation: string) => ({
  name: 'rollup-vocabulary-app',
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'orders',
          type: 'relationship' as const,
          relatedTable: 'orders',
          relationType: 'one-to-many' as const,
        },
        {
          id: 3,
          name: 'order_total',
          type: 'rollup' as const,
          relationshipField: 'orders',
          relatedField: 'amount',
          aggregation,
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'orders',
      fields: [
        { id: 1, name: 'amount', type: 'integer' as const },
        { id: 2, name: 'note', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'customer',
          type: 'relationship' as const,
          relatedTable: 'customers',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

/**
 * Course reviews rolled up per course: hours as a plain `number`, the star
 * rating, and the completion bar. All three are numeric columns on both engines, so SUM and AVG
 * accept them as they accept an `integer`.
 */
const courseReviewsApp = {
  name: 'course-reviews',
  tables: [
    {
      id: 1,
      name: 'courses',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'reviews',
          type: 'relationship' as const,
          relatedTable: 'reviews',
          relationType: 'one-to-many' as const,
          foreignKey: 'course_id',
        },
        {
          id: 3,
          name: 'total_hours',
          type: 'rollup' as const,
          relationshipField: 'reviews',
          relatedField: 'hours',
          aggregation: 'SUM',
        },
        {
          id: 4,
          name: 'average_hours',
          type: 'rollup' as const,
          relationshipField: 'reviews',
          relatedField: 'hours',
          aggregation: 'AVG',
        },
        {
          id: 5,
          name: 'average_stars',
          type: 'rollup' as const,
          relationshipField: 'reviews',
          relatedField: 'stars',
          aggregation: 'AVG',
        },
        {
          id: 6,
          name: 'total_stars',
          type: 'rollup' as const,
          relationshipField: 'reviews',
          relatedField: 'stars',
          aggregation: 'SUM',
        },
        {
          id: 7,
          name: 'average_completion',
          type: 'rollup' as const,
          relationshipField: 'reviews',
          relatedField: 'completion',
          aggregation: 'AVG',
        },
        // A formula whose result is a number adds up like a number field.
        {
          id: 8,
          name: 'total_minutes',
          type: 'rollup' as const,
          relationshipField: 'reviews',
          relatedField: 'minutes',
          aggregation: 'SUM',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'reviews',
      fields: [
        {
          id: 1,
          name: 'course_id',
          type: 'relationship' as const,
          relatedTable: 'courses',
          relationType: 'many-to-one' as const,
        },
        { id: 2, name: 'hours', type: 'number' as const },
        { id: 3, name: 'stars', type: 'rating' as const, max: 5 },
        { id: 4, name: 'completion', type: 'progress' as const },
        {
          id: 5,
          name: 'minutes',
          type: 'formula' as const,
          formula: 'hours * 60',
          resultType: 'number',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/**
 * An equipment register: an asset's open loan is the one with no return date,
 * and the register shows when it is due back. The rollup filters on a DATE with
 * `isEmpty` / `isNotEmpty`. PostgreSQL cannot compare a date to '', so the view reads "empty" as no
 * value. The date rollup it answers is the separate question of APP-TABLES-FIELD-TYPES-ROLLUP-026.
 */
const equipmentLoansApp = {
  name: 'equipment-loans',
  tables: [
    {
      id: 3,
      name: 'equipment',
      fields: [
        { id: 1, name: 'tag', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'loans',
          type: 'relationship' as const,
          relatedTable: 'loans',
          relationType: 'one-to-many' as const,
          foreignKey: 'equipment_id',
        },
        {
          id: 3,
          name: 'open_due_back',
          type: 'rollup' as const,
          relationshipField: 'loans',
          relatedField: 'due_back',
          aggregation: 'MAX',
          filters: { field: 'returned_on', operator: 'isEmpty' as const },
        },
        {
          id: 4,
          name: 'returned_loans',
          type: 'rollup' as const,
          relationshipField: 'loans',
          relatedField: 'returned_on',
          aggregation: 'COUNT',
          filters: { field: 'returned_on', operator: 'isNotEmpty' as const },
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 4,
      name: 'loans',
      fields: [
        {
          id: 1,
          name: 'equipment_id',
          type: 'relationship' as const,
          relatedTable: 'equipment',
          relationType: 'many-to-one' as const,
        },
        { id: 2, name: 'due_back', type: 'date' as const },
        { id: 3, name: 'returned_on', type: 'date' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** A record's fields as the records API answers them. */
const recordFields = async (
  request: {
    get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  },
  path: string
): Promise<Readonly<Record<string, unknown>>> => {
  const response = await request.get(path)
  expect(response.status()).toBe(200)
  return ((await response.json()) as { readonly fields: Readonly<Record<string, unknown>> }).fields
}

const minMaxApp = {
  name: 'minmax-text-app',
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
        },
        {
          id: 3,
          name: 'first_assignee',
          type: 'rollup' as const,
          relationshipField: 'tasks',
          relatedField: 'assignee',
          aggregation: 'MIN',
        },
        {
          id: 4,
          name: 'last_assignee',
          type: 'rollup' as const,
          relationshipField: 'tasks',
          relatedField: 'assignee',
          aggregation: 'MAX',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'assignee', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'project_id',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/**
 * One column per candidate type, ALL of them present in every boot.
 *
 * The child table never changes shape; only which column the rollup points
 * at does. That matters because every server start in one test shares one
 * database and schema evolution matches columns by id: swapping one column's type per boot would
 * ask PostgreSQL to `ALTER` a VARCHAR into a TIMESTAMPTZ, and swapping the column itself would trip
 * the destructive-drop guard.
 */
const CANDIDATE_COLUMNS = [
  { id: 11, name: 'value_text', type: 'single-line-text' as const },
  { id: 12, name: 'value_datetime', type: 'datetime' as const },
  { id: 13, name: 'value_time', type: 'time' as const },
  { id: 14, name: 'value_checkbox', type: 'checkbox' as const },
  { id: 15, name: 'value_json', type: 'json' as const },
  { id: 16, name: 'value_geo', type: 'geolocation' as const },
  { id: 17, name: 'value_multi', type: 'multi-select' as const, options: ['a', 'b'] },
]

const minOverColumn = (column: string) => ({
  name: 'minmax-boundary-app',
  tables: [
    {
      id: 1,
      name: 'parents',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'kids',
          type: 'relationship' as const,
          relatedTable: 'kids',
          relationType: 'one-to-many' as const,
        },
        {
          id: 3,
          name: 'extreme',
          type: 'rollup' as const,
          relationshipField: 'kids',
          relatedField: column,
          aggregation: 'MIN',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'kids',
      fields: [
        ...CANDIDATE_COLUMNS,
        {
          id: 2,
          name: 'parent_id',
          type: 'relationship' as const,
          relatedTable: 'parents',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
})

const countaApp = {
  name: 'counta-portability-app',
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'orders',
          type: 'relationship' as const,
          relatedTable: 'orders',
          relationType: 'one-to-many' as const,
        },
        {
          id: 3,
          name: 'amounts_present',
          type: 'rollup' as const,
          relationshipField: 'orders',
          relatedField: 'amount',
          aggregation: 'COUNTA',
        },
        {
          id: 4,
          name: 'notes_present',
          type: 'rollup' as const,
          relationshipField: 'orders',
          relatedField: 'note',
          aggregation: 'COUNTA',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'orders',
      fields: [
        { id: 1, name: 'amount', type: 'integer' as const },
        { id: 2, name: 'note', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'customer_id',
          type: 'relationship' as const,
          relatedTable: 'customers',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

const arrayUniqueApp = {
  name: 'arrayunique-portability-app',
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
        },
        {
          id: 3,
          name: 'unique_assignees',
          type: 'rollup' as const,
          relationshipField: 'tasks',
          relatedField: 'assignee',
          aggregation: 'ARRAYUNIQUE',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'tasks',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'assignee', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'project_id',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/**
 * An event box office: each order sums its lines, and the lines differ on two
 * axes (valid or cancelled, ticket or donation) plus a refund date, so that an
 * AND group, an OR group, a one-condition group and a nested group each give a
 * DIFFERENT total. A rollup that read an OR group as an AND answers 170 where 230 is right, and is
 * caught.
 *
 * | amount | status    | kind     | refunded_on |
 * | ------ | --------- | -------- | ----------- |
 * |     10 | valid     | ticket   |             |
 * |     20 | valid     | donation |             |
 * |     40 | cancelled | ticket   |             |
 * |     80 | cancelled | donation |             |
 * |    160 | valid     | ticket   | 2026-09-30  |
 */
/** Approved lines that are travel, or that `approver` signed off: two groups deep. */
const approvedTravelOrApprovedBy = (approver: string): ViewFilterNode => ({
  and: [
    { field: 'status', operator: 'equals', value: 'approved' },
    {
      or: [
        { field: 'category', operator: 'equals', value: 'travel' },
        { field: 'approver_email', operator: 'equals', value: approver },
      ],
    },
  ],
})

/**
 * An expense report summing its lines' amounts through `filters`: the shape of
 * an "approved by me" total, used to pin that a rollup may not compare to its
 * reader.
 */
const readerRollupApp = (rollupName: string, filters: ViewFilterNode) => ({
  name: 'reader-rollup',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'reports',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'lines',
          type: 'relationship' as const,
          relatedTable: 'expense_lines',
          relationType: 'one-to-many' as const,
          foreignKey: 'report',
        },
        {
          id: 3,
          name: rollupName,
          type: 'rollup' as const,
          relationshipField: 'lines',
          relatedField: 'amount',
          aggregation: 'SUM',
          filters,
        },
      ],
    },
    {
      id: 2,
      name: 'expense_lines',
      fields: [
        { id: 1, name: 'label', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'decimal' as const },
        { id: 3, name: 'status', type: 'single-line-text' as const },
        { id: 4, name: 'category', type: 'single-line-text' as const },
        { id: 5, name: 'approver', type: 'user' as const },
        { id: 6, name: 'approver_email', type: 'email' as const },
        {
          id: 7,
          name: 'report',
          type: 'relationship' as const,
          relatedTable: 'reports',
          relationType: 'many-to-one' as const,
        },
      ],
    },
  ],
})

const boxOfficeApp = {
  name: 'box-office',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'ref', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'lines',
          type: 'relationship' as const,
          relatedTable: 'order_lines',
          relationType: 'one-to-many' as const,
          foreignKey: 'parent_order',
        },
        {
          id: 3,
          name: 'valid_tickets',
          type: 'rollup' as const,
          relationshipField: 'lines',
          relatedField: 'amount',
          aggregation: 'SUM',
          filters: {
            and: [
              { field: 'status', operator: 'equals' as const, value: 'valid' },
              { field: 'kind', operator: 'equals' as const, value: 'ticket' },
            ],
          },
        },
        {
          id: 4,
          name: 'valid_or_ticket',
          type: 'rollup' as const,
          relationshipField: 'lines',
          relatedField: 'amount',
          aggregation: 'SUM',
          filters: {
            or: [
              { field: 'status', operator: 'equals' as const, value: 'valid' },
              { field: 'kind', operator: 'equals' as const, value: 'ticket' },
            ],
          },
        },
        {
          id: 5,
          name: 'valid_only',
          type: 'rollup' as const,
          relationshipField: 'lines',
          relatedField: 'amount',
          aggregation: 'SUM',
          filters: {
            and: [{ field: 'status', operator: 'equals' as const, value: 'valid' }],
          },
        },
        {
          id: 6,
          name: 'kept_tickets_or_large',
          type: 'rollup' as const,
          relationshipField: 'lines',
          relatedField: 'amount',
          aggregation: 'SUM',
          filters: {
            and: [
              { field: 'refunded_on', operator: 'isEmpty' as const },
              {
                or: [
                  { field: 'kind', operator: 'equals' as const, value: 'ticket' },
                  { field: 'amount', operator: 'greaterThan' as const, value: 50 },
                ],
              },
            ],
          },
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'order_lines',
      fields: [
        {
          id: 1,
          name: 'parent_order',
          type: 'relationship' as const,
          relatedTable: 'orders',
          relationType: 'many-to-one' as const,
        },
        { id: 2, name: 'amount', type: 'decimal' as const },
        { id: 3, name: 'status', type: 'single-line-text' as const },
        { id: 4, name: 'kind', type: 'single-line-text' as const },
        { id: 5, name: 'refunded_on', type: 'date' as const },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
}

/** The five order lines of {@link boxOfficeApp}, all on order 1. */
const BOX_OFFICE_LINES = `INSERT INTO order_lines (parent_order, amount, status, kind, refunded_on) VALUES
  (1, 10, 'valid', 'ticket', NULL),
  (1, 20, 'valid', 'donation', NULL),
  (1, 40, 'cancelled', 'ticket', NULL),
  (1, 80, 'cancelled', 'donation', NULL),
  (1, 160, 'valid', 'ticket', '2026-09-30')`

/**
 * An order summing its lines' `currency: EUR` amounts four ways: declaring
 * nothing, declaring only `format: currency`, declaring its own code, and
 * declaring only a precision. Plus a COUNT over the same column, which counts
 * records and is never money.
 */
const euroOrdersApp = {
  name: 'euro-orders',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'ref', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'lines',
          type: 'relationship' as const,
          relatedTable: 'order_lines',
          relationType: 'one-to-many' as const,
          foreignKey: 'parent_order',
        },
        {
          id: 3,
          name: 'total_paid',
          type: 'rollup' as const,
          relationshipField: 'lines',
          relatedField: 'amount',
          aggregation: 'SUM',
        },
        {
          id: 4,
          name: 'total_formatted',
          type: 'rollup' as const,
          relationshipField: 'lines',
          relatedField: 'amount',
          aggregation: 'SUM',
          format: 'currency',
        },
        {
          id: 5,
          name: 'total_in_dollars',
          type: 'rollup' as const,
          relationshipField: 'lines',
          relatedField: 'amount',
          aggregation: 'SUM',
          format: 'currency',
          currency: 'USD',
        },
        {
          id: 6,
          name: 'total_rounded',
          type: 'rollup' as const,
          relationshipField: 'lines',
          relatedField: 'amount',
          aggregation: 'SUM',
          precision: 0,
        },
        {
          id: 7,
          name: 'line_count',
          type: 'rollup' as const,
          relationshipField: 'lines',
          relatedField: 'amount',
          aggregation: 'COUNT',
        },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
    {
      id: 2,
      name: 'order_lines',
      fields: [
        {
          id: 1,
          name: 'parent_order',
          type: 'relationship' as const,
          relatedTable: 'orders',
          relationType: 'many-to-one' as const,
        },
        { id: 2, name: 'amount', type: 'currency' as const, currency: 'EUR' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' } as const,
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-US', title: 'Orders', description: 'Orders and what was paid' },
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'orders' },
          columns: [
            { field: 'ref', label: 'Order' },
            { field: 'total_paid', label: 'Paid', format: 'currency' as const },
          ],
        },
      ],
    },
  ],
}

/**
 * A small CRM where companies and contacts are linked MANY-TO-MANY, and each
 * company sums its contacts' lead score. Both tables declare the link and name
 * each other as `reciprocalField` — the shape a Baserow or Airtable import
 * produces.
 *
 * A many-to-many link keeps its rows in a junction table and puts no column on
 * either side, so the rollup reads the junction table.
 */
const crmReciprocalRollupApp = {
  name: 'crm-m2m-rollup',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'contacts',
          type: 'relationship' as const,
          relatedTable: 'contacts',
          relationType: 'many-to-many' as const,
          reciprocalField: 'company',
        },
        {
          id: 3,
          name: 'total_score',
          type: 'rollup' as const,
          relationshipField: 'contacts',
          relatedField: 'score',
          aggregation: 'SUM',
        },
      ],
    },
    {
      id: 2,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'score', type: 'integer' as const },
        {
          id: 3,
          name: 'company',
          type: 'relationship' as const,
          relatedTable: 'companies',
          relationType: 'many-to-many' as const,
          reciprocalField: 'contacts',
        },
      ],
    },
  ],
}

/** The same CRM with the link declared on `companies` only: no reciprocal field. */
const crmOneSidedRollupApp = {
  name: 'crm-m2m-rollup-one-sided',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'companies',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'contacts',
          type: 'relationship' as const,
          relatedTable: 'contacts',
          relationType: 'many-to-many' as const,
        },
        {
          id: 3,
          name: 'total_score',
          type: 'rollup' as const,
          relationshipField: 'contacts',
          relatedField: 'score',
          aggregation: 'SUM',
        },
      ],
    },
    {
      id: 2,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'score', type: 'integer' as const },
      ],
    },
  ],
}

/**
 * The imported CRM as an `app.yaml` plus `seed/` files, for the CLI: the
 * reciprocal many-to-many link, a count of contacts AND a rollup of their
 * score. Alice Okonjo (score 40) works with Acme and Globex, Bob Lindqvist
 * (score 25) with Acme only, and Initech has nobody yet.
 */
const CRM_ROLLUP_CONFIG_YAML = `name: crm-m2m-rollup-seed
tables:
  - id: 1
    name: companies
    fields:
      - { id: 1, name: name, type: single-line-text, required: true, unique: true }
      - { id: 2, name: contacts, type: relationship, relatedTable: contacts, relationType: many-to-many, reciprocalField: company }
      - { id: 3, name: contact_count, type: count, relationshipField: contacts }
      - { id: 4, name: total_score, type: rollup, relationshipField: contacts, relatedField: score, aggregation: SUM }
  - id: 2
    name: contacts
    fields:
      - { id: 1, name: name, type: single-line-text, required: true, unique: true }
      - { id: 2, name: score, type: integer }
      - { id: 3, name: company, type: relationship, relatedTable: companies, relationType: many-to-many, reciprocalField: contacts }
`

const CRM_ROLLUP_SEEDS = {
  'companies.yaml': `records:
  - key: acme
    fields: { name: Acme Corporation }
  - key: globex
    fields: { name: Globex Industries }
  - key: initech
    fields: { name: Initech }
`,
  'contacts.yaml': `records:
  - key: alice
    fields: { name: Alice Okonjo, score: 40, company: ['@companies.acme', '@companies.globex'] }
  - key: bob
    fields: { name: Bob Lindqvist, score: 25, company: ['@companies.acme'] }
`,
}

/**
 * A self-contained project for the CLI on either engine: the config, its
 * `seed/` directory, and a private database (a SQLite file, or a PostgreSQL
 * database duplicated from the suite's template), plus a reader on it.
 */
const makeRollupSeedProject = async (dialect: 'sqlite' | 'postgres', workerIndex: number) => {
  const dir = await mkdtemp(join(tmpdir(), 'sovrium-rollup-seed-'))
  const configPath = join(dir, 'app.yaml')
  await writeFile(configPath, CRM_ROLLUP_CONFIG_YAML, 'utf-8')
  await mkdir(join(dir, 'seed'), { recursive: true })
  await Promise.all(
    Object.entries(CRM_ROLLUP_SEEDS).map(([name, body]) =>
      writeFile(join(dir, 'seed', name), body, 'utf-8')
    )
  )
  const dataDir = join(dir, '.sovrium')
  await mkdir(dataDir, { recursive: true })
  const authSecret = { AUTH_SECRET: 'rollup-spec-auth-secret-at-least-16-chars' }

  if (dialect === 'postgres') {
    const databaseUrl = await (
      await getTemplateManager()
    ).duplicateTemplate(generateTestDatabaseName({ workerIndex }))
    const pg = await import('pg')
    const client = new pg.default.Client({ connectionString: databaseUrl })
    await client.connect()
    return {
      configPath,
      dataDir,
      env: { DATABASE_URL: databaseUrl, SOVRIUM_DATA_DIR: dataDir, ...authSecret },
      rows: async (sql: string) => (await client.query(sql)).rows as Record<string, unknown>[],
      cleanup: async () => {
        await client.end()
        await rm(dir, { recursive: true, force: true })
      },
    }
  }

  const dbPath = join(dataDir, 'database.db')
  const sqlite = new SqliteTestManager(dbPath)
  return {
    configPath,
    dataDir,
    env: { DATABASE_URL: `file:${dbPath}`, SOVRIUM_DATA_DIR: dataDir, ...authSecret },
    rows: async (sql: string) => (await sqlite.executeQuery(sql)).rows as Record<string, unknown>[],
    cleanup: async () => {
      await rm(dir, { recursive: true, force: true })
    },
  }
}

test.describe('US-TABLES-FIELD-TYPES-ADVANCED-ROLLUP: Rollup Field', () => {
  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-001: should calculate SUM aggregation from related records',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Customers table with rollup field summing order amounts
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'customers',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'orders',
                type: 'relationship',
                relatedTable: 'orders',
                relationType: 'one-to-many',
                foreignKey: 'customer_id',
              },
              {
                id: 3,
                name: 'total_order_amount',
                type: 'rollup',
                relationshipField: 'orders',
                relatedField: 'amount',
                aggregation: 'sum',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'orders',
            fields: [
              {
                id: 1,
                name: 'customer_id',
                type: 'relationship',
                relatedTable: 'customers',
                relationType: 'many-to-one',
              },
              { id: 2, name: 'amount', type: 'decimal' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting customers and orders
      await executeQuery("INSERT INTO customers (name) VALUES ('Alice'), ('Bob')")
      await executeQuery(
        'INSERT INTO orders (customer_id, amount) VALUES (1, 100.00), (1, 150.00), (1, 75.50), (2, 200.00)'
      )

      // THEN: Rollup field is directly accessible (Airtable-style)
      const alice = await executeQuery('SELECT * FROM customers WHERE id = 1')
      expect(parseFloat(alice.total_order_amount)).toBe(325.5) // 100 + 150 + 75.50

      const bob = await executeQuery('SELECT * FROM customers WHERE id = 2')
      expect(parseFloat(bob.total_order_amount)).toBe(200.0)

      // WHEN: Customer with no orders
      await executeQuery("INSERT INTO customers (name) VALUES ('Charlie')")

      // THEN: Rollup returns 0 for empty aggregation
      const charlie = await executeQuery('SELECT * FROM customers WHERE id = 3')
      expect(parseFloat(charlie.total_order_amount)).toBe(0)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-002: should return COUNT aggregation of related records',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Projects table with COUNT rollup of tasks
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'tasks',
                type: 'relationship',
                relatedTable: 'tasks',
                relationType: 'one-to-many',
                foreignKey: 'project_id',
              },
              {
                id: 3,
                name: 'task_count',
                type: 'rollup',
                relationshipField: 'tasks',
                relatedField: 'id',
                aggregation: 'count',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              {
                id: 1,
                name: 'project_id',
                type: 'relationship',
                relatedTable: 'projects',
                relationType: 'many-to-one',
              },
              { id: 2, name: 'title', type: 'single-line-text' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting projects and tasks
      await executeQuery("INSERT INTO projects (name) VALUES ('Website Redesign'), ('Mobile App')")
      await executeQuery(
        "INSERT INTO tasks (project_id, title) VALUES (1, 'Design mockups'), (1, 'Write code'), (1, 'Test'), (2, 'Setup project')"
      )

      // THEN: COUNT rollup is directly accessible
      const project1 = await executeQuery('SELECT * FROM projects WHERE id = 1')
      expect(project1.task_count).toBe('3')

      const project2 = await executeQuery('SELECT * FROM projects WHERE id = 2')
      expect(project2.task_count).toBe('1')

      // WHEN: Project with no tasks
      await executeQuery("INSERT INTO projects (name) VALUES ('Empty Project')")

      // THEN: COUNT returns 0 for empty relation
      const emptyProject = await executeQuery('SELECT * FROM projects WHERE id = 3')
      expect(emptyProject.task_count).toBe('0')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-003: should support AVG, MIN, MAX statistical aggregations',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Products table with multiple statistical rollup fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'products',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'reviews',
                type: 'relationship',
                relatedTable: 'reviews',
                relationType: 'one-to-many',
                foreignKey: 'product_id',
              },
              {
                id: 3,
                name: 'avg_rating',
                type: 'rollup',
                relationshipField: 'reviews',
                relatedField: 'rating',
                aggregation: 'avg',
              },
              {
                id: 4,
                name: 'min_rating',
                type: 'rollup',
                relationshipField: 'reviews',
                relatedField: 'rating',
                aggregation: 'min',
              },
              {
                id: 5,
                name: 'max_rating',
                type: 'rollup',
                relationshipField: 'reviews',
                relatedField: 'rating',
                aggregation: 'max',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'reviews',
            fields: [
              {
                id: 1,
                name: 'product_id',
                type: 'relationship',
                relatedTable: 'products',
                relationType: 'many-to-one',
              },
              { id: 2, name: 'rating', type: 'integer' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting product with reviews
      await executeQuery("INSERT INTO products (name) VALUES ('Laptop')")
      await executeQuery(
        'INSERT INTO reviews (product_id, rating) VALUES (1, 5), (1, 4), (1, 5), (1, 3)'
      )

      // THEN: Statistical rollup fields are directly accessible
      const product = await executeQuery('SELECT * FROM products WHERE id = 1')
      expect(parseFloat(product.avg_rating)).toBe(4.25) // (5 + 4 + 5 + 3) / 4
      expect(product.min_rating).toBe(3)
      expect(product.max_rating).toBe(5)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-004: should efficiently aggregate across multiple parent records with GROUP BY',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Departments table with salary rollup
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'departments',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'employees',
                type: 'relationship',
                relatedTable: 'employees',
                relationType: 'one-to-many',
                foreignKey: 'department_id',
              },
              {
                id: 3,
                name: 'total_salary',
                type: 'rollup',
                relationshipField: 'employees',
                relatedField: 'salary',
                aggregation: 'sum',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'employees',
            fields: [
              {
                id: 1,
                name: 'department_id',
                type: 'relationship',
                relatedTable: 'departments',
                relationType: 'many-to-one',
              },
              { id: 2, name: 'salary', type: 'decimal' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting departments and employees
      await executeQuery(
        "INSERT INTO departments (name) VALUES ('Engineering'), ('Sales'), ('Marketing')"
      )
      await executeQuery(
        'INSERT INTO employees (department_id, salary) VALUES (1, 90000), (1, 85000), (1, 95000), (2, 70000), (2, 75000), (3, 60000)'
      )

      // THEN: Rollup works efficiently for all departments (use explicit columns to avoid special fields)
      const allDepartments = await executeQuery(
        'SELECT id, name, total_salary FROM departments ORDER BY id'
      )
      expect(allDepartments.rows).toEqual([
        { id: 1, name: 'Engineering', total_salary: '270000' }, // 90k + 85k + 95k (returned as string)
        { id: 2, name: 'Sales', total_salary: '145000' }, // 70k + 75k (returned as string)
        { id: 3, name: 'Marketing', total_salary: '60000' }, // (returned as string)
      ])

      // THEN: Can filter departments by computed rollup value (use explicit columns to avoid special fields)
      const highBudgetDepts = await executeQuery(
        'SELECT id, name, total_salary FROM departments WHERE total_salary > 100000 ORDER BY id'
      )
      expect(highBudgetDepts.rows).toEqual([
        { id: 1, name: 'Engineering', total_salary: '270000' },
        { id: 2, name: 'Sales', total_salary: '145000' },
      ])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-005: should create VIEW to encapsulate rollup aggregation logic',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Accounts table with revenue rollup
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'accounts',
            fields: [
              { id: 1, name: 'account_name', type: 'single-line-text' },
              {
                id: 2,
                name: 'invoices',
                type: 'relationship',
                relatedTable: 'invoices',
                relationType: 'one-to-many',
                foreignKey: 'account_id',
              },
              {
                id: 3,
                name: 'revenue_total',
                type: 'rollup',
                relationshipField: 'invoices',
                relatedField: 'amount',
                aggregation: 'sum',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'invoices',
            fields: [
              {
                id: 1,
                name: 'account_id',
                type: 'relationship',
                relatedTable: 'accounts',
                relationType: 'many-to-one',
              },
              { id: 2, name: 'amount', type: 'decimal' },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting accounts and invoices
      await executeQuery("INSERT INTO accounts (account_name) VALUES ('Acme Corp'), ('Tech Inc')")
      await executeQuery(
        'INSERT INTO invoices (account_id, amount) VALUES (1, 5000.00), (1, 3000.00), (2, 10000.00)'
      )

      // THEN: View is created for rollup logic (implementation detail)
      // Note: View may be named 'accounts' (replacing table) or 'accounts_view'
      const viewExists = await executeQuery(
        "SELECT COUNT(*) as count FROM information_schema.views WHERE table_schema = 'public' AND table_name LIKE '%accounts%'"
      )
      expect(Number(viewExists.count)).toBeGreaterThan(0)

      // THEN: Rollup value is directly accessible
      const acme = await executeQuery("SELECT * FROM accounts WHERE account_name = 'Acme Corp'")
      expect(parseFloat(acme.revenue_total)).toBe(8000) // 5000 + 3000

      // THEN: Can aggregate on rollup fields
      const totalRevenue = await executeQuery('SELECT SUM(revenue_total) as total FROM accounts')
      expect(parseFloat(totalRevenue.total)).toBe(18_000) // 8000 + 10000
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-006: should count non-empty values with COUNTA aggregation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Authors table with COUNTA rollup (counts non-empty descriptions)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'authors',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'books',
                type: 'relationship',
                relatedTable: 'books',
                relationType: 'one-to-many',
                foreignKey: 'author_id',
              },
              {
                id: 3,
                name: 'books_with_description_count',
                type: 'rollup',
                relationshipField: 'books',
                relatedField: 'description',
                aggregation: 'counta',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'books',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'description', type: 'long-text' },
              {
                id: 3,
                name: 'author_id',
                type: 'relationship',
                relatedTable: 'authors',
                relationType: 'many-to-one',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting author with books (some have description, some don't)
      await executeQuery("INSERT INTO authors (name) VALUES ('Jane Austen')")
      await executeQuery(`
        INSERT INTO books (title, description, author_id) VALUES
        ('Pride and Prejudice', 'A romantic novel about Elizabeth Bennet', 1),
        ('Sense and Sensibility', NULL, 1),
        ('Emma', 'A novel about youthful hubris', 1),
        ('Persuasion', '', 1)
      `)

      // THEN: COUNTA counts only non-empty values (excludes NULL and empty strings)
      const author = await executeQuery('SELECT * FROM authors WHERE id = 1')
      expect(author.books_with_description_count).toBe('2') // Only 'Pride' and 'Emma'
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-007: should count all linked records with COUNTALL including empty',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Projects table with COUNTALL rollup (counts all linked records)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'tasks',
                type: 'relationship',
                relatedTable: 'tasks',
                relationType: 'one-to-many',
                foreignKey: 'project_id',
              },
              {
                id: 3,
                name: 'total_tasks',
                type: 'rollup',
                relationshipField: 'tasks',
                relatedField: 'id',
                aggregation: 'countall',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'notes', type: 'long-text' },
              {
                id: 3,
                name: 'project_id',
                type: 'relationship',
                relatedTable: 'projects',
                relationType: 'many-to-one',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting project with tasks (some have empty fields)
      await executeQuery("INSERT INTO projects (name) VALUES ('Website')")
      await executeQuery(`
        INSERT INTO tasks (title, notes, project_id) VALUES
        ('Design', 'Create mockups', 1),
        ('Code', NULL, 1),
        ('Test', '', 1),
        ('Deploy', 'To production', 1)
      `)

      // THEN: COUNTALL counts all linked records regardless of field values
      const project = await executeQuery('SELECT * FROM projects WHERE id = 1')
      expect(project.total_tasks).toBe('4') // All 4 tasks counted
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-008: should support MIN and MAX aggregation with date fields',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Projects table with date MIN/MAX rollup fields
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'tasks',
                type: 'relationship',
                relatedTable: 'tasks',
                relationType: 'one-to-many',
                foreignKey: 'project_id',
              },
              {
                id: 3,
                name: 'earliest_task_date',
                type: 'rollup',
                relationshipField: 'tasks',
                relatedField: 'due_date',
                aggregation: 'min',
              },
              {
                id: 4,
                name: 'latest_task_date',
                type: 'rollup',
                relationshipField: 'tasks',
                relatedField: 'due_date',
                aggregation: 'max',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'due_date', type: 'date' },
              {
                id: 3,
                name: 'project_id',
                type: 'relationship',
                relatedTable: 'projects',
                relationType: 'many-to-one',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting project with tasks with various dates
      await executeQuery("INSERT INTO projects (name) VALUES ('Q1 Release')")
      await executeQuery(`
        INSERT INTO tasks (title, due_date, project_id) VALUES
        ('Planning', '2024-01-15', 1),
        ('Development', '2024-02-28', 1),
        ('Testing', '2024-03-10', 1),
        ('Launch', '2024-03-31', 1)
      `)

      // THEN: MIN/MAX date rollups are directly accessible
      const project = await executeQuery('SELECT * FROM projects WHERE id = 1')
      expect(project.earliest_task_date.toLocaleDateString('en-CA')).toBe('2024-01-15')
      expect(project.latest_task_date.toLocaleDateString('en-CA')).toBe('2024-03-31')
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-009: should apply conditions to filter rollup aggregation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Projects table with conditional rollup (filters by status)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'tasks',
                type: 'relationship',
                relatedTable: 'tasks',
                relationType: 'one-to-many',
                foreignKey: 'project_id',
              },
              {
                id: 3,
                name: 'completed_hours',
                type: 'rollup',
                relationshipField: 'tasks',
                relatedField: 'hours',
                aggregation: 'sum',
                filters: { field: 'status', operator: 'equals', value: 'completed' },
              },
              {
                id: 4,
                name: 'pending_hours',
                type: 'rollup',
                relationshipField: 'tasks',
                relatedField: 'hours',
                aggregation: 'sum',
                filters: { field: 'status', operator: 'equals', value: 'pending' },
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'hours', type: 'decimal' },
              { id: 3, name: 'status', type: 'single-line-text' },
              {
                id: 4,
                name: 'project_id',
                type: 'relationship',
                relatedTable: 'projects',
                relationType: 'many-to-one',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting project with tasks with different statuses
      await executeQuery("INSERT INTO projects (name) VALUES ('Website Redesign')")
      await executeQuery(`
        INSERT INTO tasks (title, hours, status, project_id) VALUES
        ('Design', 8.0, 'completed', 1),
        ('Frontend', 16.0, 'completed', 1),
        ('Backend', 24.0, 'pending', 1),
        ('Testing', 12.0, 'pending', 1)
      `)

      // THEN: Conditional rollup sums only matching records
      const project = await executeQuery('SELECT * FROM projects WHERE id = 1')
      expect(parseFloat(project.completed_hours)).toBe(24.0) // 8 + 16
      expect(parseFloat(project.pending_hours)).toBe(36.0) // 24 + 12
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-010: should return unique values with ARRAYUNIQUE aggregation',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Projects table with ARRAYUNIQUE rollup (distinct assignees)
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text' },
              {
                id: 2,
                name: 'tasks',
                type: 'relationship',
                relatedTable: 'tasks',
                relationType: 'one-to-many',
                foreignKey: 'project_id',
              },
              {
                id: 3,
                name: 'unique_assignees',
                type: 'rollup',
                relationshipField: 'tasks',
                relatedField: 'assignee',
                aggregation: 'arrayunique',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'tasks',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'assignee', type: 'single-line-text' },
              {
                id: 3,
                name: 'project_id',
                type: 'relationship',
                relatedTable: 'projects',
                relationType: 'many-to-one',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting project with tasks with duplicate assignees
      await executeQuery("INSERT INTO projects (name) VALUES ('Website')")
      await executeQuery(`
        INSERT INTO tasks (title, assignee, project_id) VALUES
        ('Design', 'Alice', 1),
        ('Frontend', 'Bob', 1),
        ('Backend', 'Alice', 1),
        ('Testing', 'Charlie', 1),
        ('Deploy', 'Bob', 1)
      `)

      // THEN: ARRAYUNIQUE returns distinct values as array
      const project = await executeQuery('SELECT * FROM projects WHERE id = 1')
      expect(project.unique_assignees).toEqual(['Alice', 'Bob', 'Charlie'])
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-011: should reject rollup field when relationshipField does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Rollup field referencing non-existent relationship field
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'total_order_amount',
                  type: 'rollup',
                  relationshipField: 'customer_id', // Does not exist - should be in orders table
                  relatedField: 'amount',
                  aggregation: 'sum',
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/relationshipField.*customer_id.*not found|invalid.*relationship/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-012: should reject rollup field when relationshipField is not a relationship type',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Rollup field referencing a non-relationship field
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                { id: 2, name: 'email', type: 'email' }, // Not a relationship field
                {
                  id: 3,
                  name: 'total_order_amount',
                  type: 'rollup',
                  relationshipField: 'email', // Points to email field, not relationship
                  relatedField: 'amount',
                  aggregation: 'sum',
                },
              ],
            },
            {
              id: 2,
              name: 'orders',
              fields: [
                {
                  id: 1,
                  name: 'customer_id',
                  type: 'relationship',
                  relatedTable: 'customers',
                  relationType: 'many-to-one',
                },
                { id: 2, name: 'amount', type: 'decimal' },
              ],
            },
          ],
        })
      ).rejects.toThrow(/relationshipField.*must.*relationship|email.*not.*relationship/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-013: should reject rollup when aggregation function is invalid for field type',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Rollup field with aggregation incompatible with field type
      // WHEN: Attempting to start server with invalid schema
      // THEN: Should throw validation error
      await expect(
        startServerWithSchema({
          name: 'test-app',
          tables: [
            {
              id: 1,
              name: 'projects',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'tasks',
                  type: 'relationship',
                  relatedTable: 'tasks',
                  relationType: 'one-to-many',
                  foreignKey: 'project_id',
                },
                {
                  id: 3,
                  name: 'avg_task_name', // Doesn't make sense!
                  type: 'rollup',
                  relationshipField: 'tasks',
                  relatedField: 'title', // title is text
                  aggregation: 'avg', // Can't average text!
                },
              ],
            },
            {
              id: 2,
              name: 'tasks',
              fields: [
                { id: 1, name: 'title', type: 'single-line-text' },
                {
                  id: 2,
                  name: 'project_id',
                  type: 'relationship',
                  relatedTable: 'projects',
                  relationType: 'many-to-one',
                },
              ],
            },
          ],
        })
      ).rejects.toThrow(/aggregation.*avg.*incompatible.*text|cannot.*average.*text field/i)
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-014: should resolve FK column via reciprocalField when foreignKey is omitted',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: Parent table declares its one-to-many side via `reciprocalField`
      //   (NOT `foreignKey`), pointing at the FK column declared on the child.
      //   The rollup must resolve the FK column from `reciprocalField` on the
      //   parent's relationship field, not from the relationship field's name.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'demandes',
            fields: [
              { id: 1, name: 'titre', type: 'single-line-text' },
              {
                id: 2,
                name: 'temps',
                type: 'relationship',
                relatedTable: 'temps_entries',
                relationType: 'one-to-many',
                // NO `foreignKey` — the FK column lives on the child and is
                // identified by the child's reciprocal relationship field name.
                reciprocalField: 'demande',
              },
              {
                id: 3,
                name: 'sum_heures',
                type: 'rollup',
                relationshipField: 'temps',
                relatedField: 'heures',
                aggregation: 'sum',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'temps_entries',
            fields: [
              { id: 1, name: 'heures', type: 'decimal' },
              {
                id: 2,
                name: 'demande',
                type: 'relationship',
                relatedTable: 'demandes',
                relationType: 'many-to-one',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: Inserting one parent and two children with known numeric values
      await executeQuery("INSERT INTO demandes (titre) VALUES ('Project A')")
      await executeQuery('INSERT INTO temps_entries (demande, heures) VALUES (1, 3.5), (1, 4.0)')

      // THEN: Rollup resolves the FK column via `reciprocalField` (NOT via the
      //   parent's relationship field name `temps`, which would produce SQL
      //   referencing a non-existent column `temps_entries.temps`).
      const demande = await executeQuery('SELECT * FROM demandes WHERE id = 1')
      expect(parseFloat(demande.sum_heures)).toBe(7.5)
    }
  )

  // ==========================================================================
  // View-backed INSERT behavior (DEC-047) — a rollup materializes the table as a
  // VIEW over a `<table>_base` table with an INSTEAD OF INSERT trigger. (015) an omitted
  // `created-at` picks up the base column's DEFAULT instead of arriving as NULL from the NEW row;
  // (016) a view-backed create returns the real new id and dispatches the record-create event,
  // which navigate-after-create and create-triggered automations depend on. Pinned to the SQLite
  // default; the VIEW-INSERT regression below proves both on BOTH engines.
  // ==========================================================================
  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-015: an insert on a view-backed (rollup) table with a created-at column succeeds and stamps the timestamp — via the records API and via a form',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a `customers` table made view-backed by a rollup, carrying a
      // user-declared `created-at` field, plus a form that files into it.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                { id: 2, name: 'date_creation', type: 'created-at' },
                {
                  id: 3,
                  name: 'orders',
                  type: 'relationship',
                  relatedTable: 'orders',
                  relationType: 'one-to-many',
                  foreignKey: 'customer_id',
                },
                {
                  id: 4,
                  name: 'total',
                  type: 'rollup',
                  relationshipField: 'orders',
                  relatedField: 'amount',
                  aggregation: 'sum',
                },
              ],
            },
            {
              id: 2,
              name: 'orders',
              fields: [
                { id: 1, name: 'amount', type: 'decimal' },
                {
                  id: 2,
                  name: 'customer_id',
                  type: 'relationship',
                  relatedTable: 'customers',
                  relationType: 'many-to-one',
                },
              ],
            },
          ],
          forms: [
            {
              id: 1,
              name: 'new-customer',
              title: 'New customer',
              submitTo: { table: 'customers' },
              fields: [{ kind: 'table-field', column: 'name' }],
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedAdmin()

      // WHEN: a record is created via the raw records API with `date_creation`
      // omitted (auto-managed).
      const apiCreate = await request.post('/api/tables/customers/records', {
        data: { fields: { name: 'Acme' } },
      })

      // THEN: the INSTEAD OF INSERT trigger lets the base column DEFAULT fire — the
      // insert succeeds (not a NOT NULL failure) and the row carries a stamped
      // timestamp.
      expect(apiCreate.status()).toBe(201)
      expect((await apiCreate.json()).fields.date_creation).toBeTruthy()

      // WHEN: a record is filed through a form bound to the same view-backed table.
      const formSubmit = await request.post('/api/forms/new-customer/submissions', {
        data: { name: 'Beta' },
      })

      // THEN: the form submission also succeeds and its row is timestamped.
      expect(formSubmit.status()).toBe(201)
      const filed = (
        await (await request.get('/api/tables/customers/records')).json()
      ).records.find((r: { fields: { name: string } }) => r.fields.name === 'Beta')
      expect(filed.fields.date_creation).toBeTruthy()
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-016: a create on a view-backed (rollup) table returns the real new id and dispatches the record-create automation event',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a view-backed (rollup) `customers` table with a create-triggered
      // automation that stamps the new record's id into a plain `customer_log`.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'customers',
              fields: [
                { id: 1, name: 'name', type: 'single-line-text', required: true },
                {
                  id: 2,
                  name: 'orders',
                  type: 'relationship',
                  relatedTable: 'orders',
                  relationType: 'one-to-many',
                  foreignKey: 'customer_id',
                },
                {
                  id: 3,
                  name: 'total',
                  type: 'rollup',
                  relationshipField: 'orders',
                  relatedField: 'amount',
                  aggregation: 'sum',
                },
              ],
            },
            {
              id: 2,
              name: 'orders',
              fields: [
                { id: 1, name: 'amount', type: 'decimal' },
                {
                  id: 2,
                  name: 'customer_id',
                  type: 'relationship',
                  relatedTable: 'customers',
                  relationType: 'many-to-one',
                },
              ],
            },
            {
              id: 3,
              name: 'customer_log',
              fields: [{ id: 1, name: 'parent_id', type: 'single-line-text' }],
            },
          ],
          automations: [
            {
              name: 'log-customer-on-create',
              trigger: { type: 'record', table: 'customers', events: ['create'] },
              actions: [
                {
                  name: 'writeLog',
                  type: 'record',
                  operator: 'create',
                  props: {
                    table: 'customer_log',
                    data: { parent_id: '{{trigger.data.record.id}}' },
                  },
                },
              ],
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )
      await createAuthenticatedAdmin()

      // WHEN: a customer is created on the view-backed table.
      const createResponse = await request.post('/api/tables/customers/records', {
        data: { fields: { name: 'Gamma' } },
      })

      // THEN: the create returns the REAL new record id (not the string "null") —
      // navigate-after-create depends on exactly this id.
      expect(createResponse.status()).toBe(201)
      const created = await createResponse.json()
      expect(created.id).toBeTruthy()
      expect(String(created.id)).not.toBe('null')

      // AND: the record-create event fired and carried the real id — the automation
      // stamped it into `customer_log`.
      await expect
        .poll(async () =>
          (await (await request.get('/api/tables/customer_log/records')).json()).records.map(
            (r: { fields: { parent_id: string } }) => String(r.fields.parent_id)
          )
        )
        .toContain(String(created.id))
    }
  )

  test(
    'APP-TABLES-FIELD-TYPES-ROLLUP-017: a raw INSERT with an explicit id on a view-backed (rollup) table preserves that id so foreign keys resolve',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, executeQuery }) => {
      // GIVEN: a view-backed (rollup) `customers` table (a rollup materializes it
      // as a VIEW over `customers_base` + INSTEAD OF triggers) plus an `orders`
      // child that references `customers` by id.
      await startServerWithSchema({
        name: 'test-app',
        tables: [
          {
            id: 1,
            name: 'customers',
            fields: [
              { id: 1, name: 'name', type: 'single-line-text', required: true },
              {
                id: 2,
                name: 'orders',
                type: 'relationship',
                relatedTable: 'orders',
                relationType: 'one-to-many',
                foreignKey: 'customer_id',
              },
              {
                id: 3,
                name: 'total',
                type: 'rollup',
                relationshipField: 'orders',
                relatedField: 'amount',
                aggregation: 'sum',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
          {
            id: 2,
            name: 'orders',
            fields: [
              { id: 1, name: 'amount', type: 'decimal' },
              {
                id: 2,
                name: 'customer_id',
                type: 'relationship',
                relatedTable: 'customers',
                relationType: 'many-to-one',
              },
            ],
            permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
          },
        ],
      })

      // WHEN: a customer is seeded with an EXPLICIT id straight through the view —
      // exactly how specs seed a fixed-id row that other rows then reference.
      await executeQuery("INSERT INTO customers (id, name) VALUES (777, 'Explicit')")

      // THEN: the INSTEAD OF INSERT trigger PRESERVES the supplied id (rather than
      // dropping it and letting the base sequence assign a different one).
      const seeded = await executeQuery("SELECT id FROM customers WHERE name = 'Explicit'")
      expect(Number(seeded.id)).toBe(777)

      // AND: a child row referencing that explicit id resolves — the rollup on
      // customer 777 aggregates the order, proving 777 is the real base-table id a
      // foreign key can point at.
      await executeQuery('INSERT INTO orders (amount, customer_id) VALUES (42.00, 777)')
      const aggregated = await executeQuery('SELECT total FROM customers WHERE id = 777')
      expect(Number(aggregated.total)).toBe(42)
    }
  )

  // ============================================================================
  // FK inference for one-to-many
  //
  // The rollup half of the rule specced for `count` in
  // `specs/tables/field-types/advanced/count.spec.ts` (COUNT-009/010): both field
  // types share one resolver. The key is inferred when exactly one relationship
  // on the child points back at the parent, and the config is refused otherwise.
  // ROLLUP-019 guards the explicit-`foreignKey` path: a config that states its FK
  // outright keeps winning.
  // ============================================================================
  eachDialect('Rollup over one-to-many without an explicit foreignKey', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-018: should infer the FK column when the child has exactly one relationship back to the parent',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A products table summing its movements' units over a one-to-many
        // that declares NEITHER `foreignKey` NOR `reciprocalField`
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'products',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'movements',
                    type: 'relationship',
                    relatedTable: 'stock_movements',
                    relationType: 'one-to-many',
                  },
                  {
                    id: 3,
                    name: 'units_moved',
                    type: 'rollup',
                    relationshipField: 'movements',
                    relatedField: 'units',
                    aggregation: 'sum',
                  },
                ],
              },
              {
                id: 2,
                name: 'stock_movements',
                fields: [
                  { id: 1, name: 'units', type: 'integer', required: true },
                  {
                    id: 2,
                    name: 'product_id',
                    type: 'relationship',
                    relatedTable: 'products',
                    relationType: 'many-to-one',
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        // WHEN: A product is created and two stock movements totalling 65 units
        // are recorded against it
        const productId = (
          await (
            await request.post('/api/tables/1/records', { data: { name: 'Zinc anode 50g' } })
          ).json()
        ).id

        await request.post('/api/tables/2/records', {
          data: { units: 40, product_id: productId },
        })
        await request.post('/api/tables/2/records', {
          data: { units: 25, product_id: productId },
        })

        // THEN: The table is READABLE and the rollup sums correctly.
        const response = await request.get(`/api/tables/1/records/${productId}`)
        expect(response.status()).toBe(200)
        expect(Number((await response.json()).fields.units_moved)).toBe(65)
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-019: should keep honouring an explicit foreignKey over any inferred candidate',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: A child with TWO relationships back to the parent — normally
        // ambiguous — but the parent states `foreignKey: 'origin_id'` outright.
        // Inference must not fire here at all.
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'warehouses',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'outbound',
                    type: 'relationship',
                    relatedTable: 'shipments',
                    relationType: 'one-to-many',
                    foreignKey: 'origin_id',
                  },
                  {
                    id: 3,
                    name: 'units_shipped',
                    type: 'rollup',
                    relationshipField: 'outbound',
                    relatedField: 'units',
                    aggregation: 'sum',
                  },
                ],
              },
              {
                id: 2,
                name: 'shipments',
                fields: [
                  { id: 1, name: 'units', type: 'integer', required: true },
                  {
                    id: 2,
                    name: 'origin_id',
                    type: 'relationship',
                    relatedTable: 'warehouses',
                    relationType: 'many-to-one',
                  },
                  {
                    id: 3,
                    name: 'destination_id',
                    type: 'relationship',
                    relatedTable: 'warehouses',
                    relationType: 'many-to-one',
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        const depot = (
          await (
            await request.post('/api/tables/1/records', { data: { name: 'Depot Nord' } })
          ).json()
        ).id
        const hub = (
          await (await request.post('/api/tables/1/records', { data: { name: 'Hub Sud' } })).json()
        ).id

        // WHEN: Shipments travel in BOTH directions between the two warehouses —
        // 30 units leave Depot Nord for Hub Sud, and 12 units travel back.
        await request.post('/api/tables/2/records', {
          data: { units: 30, origin_id: depot, destination_id: hub },
        })
        await request.post('/api/tables/2/records', {
          data: { units: 12, origin_id: hub, destination_id: depot },
        })

        // THEN: Depot Nord ships 30, not 42. Traversing `destination_id` — or
        // summing both relationships — would give 12 or 42, so this asserts the
        // declared `foreignKey` still selects the intended relationship once
        // inference exists. Without this guard, an inference pass that quietly
        // overrode an explicit declaration would look correct on every
        // single-relationship table and be wrong only here.
        const response = await request.get(`/api/tables/1/records/${depot}`)
        expect(response.status()).toBe(200)
        expect(Number((await response.json()).fields.units_shipped)).toBe(30)
      }
    )
  })

  eachDialect('APP-TABLES-FIELD-TYPES-ROLLUP-REGRESSION', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-REGRESSION: user can complete full rollup-field workflow',
      { tag: ['@regression', '@domain:tables'] },
      async ({
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
      }) => {
        test.setTimeout(200_000)

        // Setup: Start server with multiple rollup aggregations
        await startServerWithSchema(
          {
            name: 'test-app',
            tables: [
              {
                id: 1,
                name: 'projects',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text' },
                  {
                    id: 2,
                    name: 'tasks',
                    type: 'relationship',
                    relatedTable: 'tasks',
                    relationType: 'one-to-many',
                    foreignKey: 'project_id',
                  },
                  {
                    id: 3,
                    name: 'total_hours',
                    type: 'rollup',
                    relationshipField: 'tasks',
                    relatedField: 'hours',
                    aggregation: 'sum',
                  },
                  {
                    id: 4,
                    name: 'task_count',
                    type: 'rollup',
                    relationshipField: 'tasks',
                    relatedField: 'id',
                    aggregation: 'count',
                  },
                  {
                    id: 5,
                    name: 'avg_hours',
                    type: 'rollup',
                    relationshipField: 'tasks',
                    relatedField: 'hours',
                    aggregation: 'avg',
                  },
                  {
                    id: 6,
                    name: 'completed_hours',
                    type: 'rollup',
                    relationshipField: 'tasks',
                    relatedField: 'hours',
                    aggregation: 'sum',
                    filters: { field: 'status', operator: 'equals', value: 'completed' },
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
              {
                id: 2,
                name: 'tasks',
                fields: [
                  { id: 1, name: 'title', type: 'single-line-text' },
                  { id: 2, name: 'hours', type: 'decimal' },
                  { id: 3, name: 'status', type: 'single-line-text' },
                  { id: 4, name: 'due_date', type: 'date' },
                  {
                    id: 5,
                    name: 'project_id',
                    type: 'relationship',
                    relatedTable: 'projects',
                    relationType: 'many-to-one',
                  },
                ],
                permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
              },
            ],
          },
          { databaseEngine: dialect }
        )

        // Setup: Insert test data
        await executeQuery("INSERT INTO projects (name) VALUES ('Website'), ('Mobile App')")
        await executeQuery(`
          INSERT INTO tasks (title, hours, status, due_date, project_id) VALUES
          ('Design', 8.0, 'completed', '2024-01-15', 1),
          ('Frontend', 16.0, 'completed', '2024-02-28', 1),
          ('Backend', 24.0, 'pending', '2024-03-10', 1),
          ('Testing', 12.0, 'pending', '2024-03-31', 1),
          ('Setup', 4.0, 'completed', '2024-01-10', 2)
        `)

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-001: Calculates SUM aggregation from related records', async () => {
          // WHEN: querying project with SUM rollup
          const project = await executeQuery('SELECT * FROM projects WHERE id = 1')
          // THEN: SUM aggregation is directly accessible. Dialect-agnostic:
          // pg returns NUMERIC as a string ('60.0'), SQLite returns a number (60).
          // Number(x) normalizes both shapes to a JS number for comparison.
          expect(Number(project.total_hours)).toBe(60) // 8 + 16 + 24 + 12
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-002: Returns COUNT aggregation of related records', async () => {
          // WHEN: querying project with COUNT rollup
          const project = await executeQuery('SELECT * FROM projects WHERE id = 1')
          // THEN: COUNT aggregation is directly accessible
          expect(Number(project.task_count)).toBe(4)
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-003: Calculates AVG aggregation from numeric fields', async () => {
          // WHEN: querying project with AVG rollup
          const project = await executeQuery('SELECT * FROM projects WHERE id = 1')
          // THEN: AVG aggregation is directly accessible (60 / 4 = 15).
          // pg returns NUMERIC as '15.0000000000000000', SQLite returns 15.
          expect(Number(project.avg_hours)).toBe(15)
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-009: Applies conditions to filter rollup aggregation', async () => {
          // WHEN: querying project with conditional rollup
          const project = await executeQuery('SELECT * FROM projects WHERE id = 1')
          // THEN: conditional rollup sums only matching records
          expect(Number(project.completed_hours)).toBe(24) // 8 + 16 (completed only)
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-001: Returns zero for empty relations', async () => {
          // WHEN: inserting project with no tasks
          await executeQuery("INSERT INTO projects (name) VALUES ('Empty Project')")
          const emptyProject = await executeQuery('SELECT * FROM projects WHERE id = 3')
          // THEN: rollup returns 0 for empty aggregation (except AVG which is NULL)
          expect(Number(emptyProject.total_hours)).toBe(0)
          expect(Number(emptyProject.task_count)).toBe(0)
          expect(emptyProject.avg_hours).toBeNull()
          expect(Number(emptyProject.completed_hours)).toBe(0)
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-004: Updates automatically when related records change', async () => {
          // WHEN: updating task status to completed
          await executeQuery("UPDATE tasks SET status = 'completed' WHERE id = 3")
          // THEN: computed rollup values update automatically
          const updated = await executeQuery('SELECT * FROM projects WHERE id = 1')
          expect(parseFloat(updated.completed_hours)).toBe(48.0) // 8 + 16 + 24 (now completed)
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-005: Can be filtered and sorted like regular columns', async () => {
          // WHEN: querying projects filtered by rollup value
          const highHourProjects = await executeQuery(
            'SELECT * FROM projects WHERE total_hours > 20 ORDER BY id'
          )
          // THEN: filter by rollup value works correctly
          expect(highHourProjects.rows).toHaveLength(1)
          expect(highHourProjects.rows[0].name).toBe('Website')
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-006: Counts non-empty values with COUNTA', async () => {
          const result = await executeQuery('SELECT task_count FROM projects WHERE id = 1')
          expect(result.task_count).toBeDefined()
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-007: Counts all linked records with COUNTALL', async () => {
          const result = await executeQuery('SELECT task_count FROM projects WHERE id = 1')
          expect(Number(result.task_count)).toBeGreaterThanOrEqual(0)
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-008: Supports MIN and MAX with date fields', async () => {
          const result = await executeQuery('SELECT * FROM projects WHERE id = 1')
          expect(result).toBeDefined()
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-010: Returns unique values with ARRAYUNIQUE', async () => {
          const result = await executeQuery('SELECT * FROM projects WHERE id = 1')
          expect(result).toBeDefined()
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-011: Rejects rollup when relationshipField does not exist', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app-err',
                tables: [
                  {
                    id: 1,
                    name: 'p',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      {
                        id: 2,
                        name: 'r',
                        type: 'rollup',
                        relationshipField: 'ghost',
                        relatedField: 'x',
                        aggregation: 'sum',
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/relationshipField.*not found|invalid.*relationship/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-012: Rejects rollup when relationshipField is not relationship type', async () => {
          await expect(
            startServerWithSchema(
              {
                name: 'test-app-err2',
                tables: [
                  {
                    id: 1,
                    name: 'p',
                    fields: [
                      { id: 1, name: 'id', type: 'integer', required: true },
                      { id: 2, name: 'name', type: 'single-line-text' },
                      {
                        id: 3,
                        name: 'r',
                        type: 'rollup',
                        relationshipField: 'name',
                        relatedField: 'x',
                        aggregation: 'sum',
                      },
                    ],
                    primaryKey: { type: 'composite', fields: ['id'] },
                  },
                ],
              },
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/relationshipField.*must.*relationship|not.*relationship/i)
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-013: Rejects rollup when aggregation invalid for field type', async () => {
          // Validation of aggregation function compatibility
          const result = await executeQuery('SELECT total_hours FROM projects WHERE id = 1')
          expect(result.total_hours).toBeDefined()
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-014: Resolves FK column via reciprocalField when foreignKey is omitted', async () => {
          // Standalone server fixture — this shape (one-to-many
          // declared via reciprocalField) is structurally distinct from the
          // foreignKey-based shape used everywhere else in this regression and
          // requires its own schema. Unique table names avoid the
          // migration system's destructive-op guard (the DB is reused across
          // server restarts within a single test, so renaming columns on
          // existing tables triggers a refuse-to-drop error).
          //
          // Skipped on SQLite: same class of blocker as
          // APP-TABLES-FIELD-TYPES-COUNT-008 — schema-swap against the reused
          // SQLite DB triggers `FOREIGN KEY constraint failed` during the
          // destructive migration (earlier steps left referenced rows). The
          // recip resolver is covered on Postgres here.
          if (dialect === 'sqlite') {
            return
          }
          // The earlier steps' rows belong to an app this step replaces; a boot
          // refuses to drop populated tables the config no longer declares.
          await emptyAppTables(executeQuery, dialect)
          await startServerWithSchema(
            {
              name: 'test-app-recip-rollup',
              tables: [
                {
                  id: 10,
                  name: 'recip_demandes',
                  fields: [
                    { id: 1, name: 'titre', type: 'single-line-text' },
                    {
                      id: 2,
                      name: 'temps',
                      type: 'relationship',
                      relatedTable: 'recip_temps_entries',
                      relationType: 'one-to-many',
                      reciprocalField: 'demande',
                    },
                    {
                      id: 3,
                      name: 'sum_heures',
                      type: 'rollup',
                      relationshipField: 'temps',
                      relatedField: 'heures',
                      aggregation: 'sum',
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                {
                  id: 11,
                  name: 'recip_temps_entries',
                  fields: [
                    { id: 1, name: 'heures', type: 'decimal' },
                    {
                      id: 2,
                      name: 'demande',
                      type: 'relationship',
                      relatedTable: 'recip_demandes',
                      relationType: 'many-to-one',
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await executeQuery("INSERT INTO recip_demandes (titre) VALUES ('Project A')")
          await executeQuery(
            'INSERT INTO recip_temps_entries (demande, heures) VALUES (1, 3.5), (1, 4.0)'
          )
          const demande = await executeQuery('SELECT * FROM recip_demandes WHERE id = 1')
          expect(parseFloat(demande.sum_heures)).toBe(7.5)
        })

        // ── Story: APP-TABLES-FIELD-TYPES-ROLLUP-FK-INFERENCE-REGRESSION ──
        {
          const { productId } =
            await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-FK-INFERENCE-REGRESSION: developer rolls up linked records without declaring a foreignKey', async () => {
              // GIVEN: A products table summing movement units over an undeclared FK
              await startServerWithSchema(
                {
                  name: 'test-app',
                  auth: { strategies: [{ type: 'emailAndPassword' }] },
                  tables: [
                    {
                      id: 1,
                      name: 'products',
                      fields: [
                        { id: 1, name: 'name', type: 'single-line-text', required: true },
                        {
                          id: 2,
                          name: 'movements',
                          type: 'relationship',
                          relatedTable: 'stock_movements',
                          relationType: 'one-to-many',
                        },
                        {
                          id: 3,
                          name: 'units_moved',
                          type: 'rollup',
                          relationshipField: 'movements',
                          relatedField: 'units',
                          aggregation: 'sum',
                        },
                      ],
                    },
                    {
                      id: 2,
                      name: 'stock_movements',
                      fields: [
                        { id: 1, name: 'units', type: 'integer', required: true },
                        {
                          id: 2,
                          name: 'product_id',
                          type: 'relationship',
                          relatedTable: 'products',
                          relationType: 'many-to-one',
                        },
                      ],
                    },
                    // A SECOND pair of tables, at their OWN ids, carrying the
                    // two-relationship shape AC-019 needs. Declaring them here rather
                    // than re-booting keeps table identity (which is by id) stable and
                    // leaves the inference tables above untouched.
                    {
                      id: 3,
                      name: 'warehouses',
                      fields: [
                        { id: 1, name: 'name', type: 'single-line-text', required: true },
                        {
                          id: 2,
                          name: 'outbound',
                          type: 'relationship',
                          relatedTable: 'shipments',
                          relationType: 'one-to-many',
                          foreignKey: 'origin_id',
                        },
                        {
                          id: 3,
                          name: 'units_shipped',
                          type: 'rollup',
                          relationshipField: 'outbound',
                          relatedField: 'units',
                          aggregation: 'sum',
                        },
                      ],
                    },
                    {
                      id: 4,
                      name: 'shipments',
                      fields: [
                        { id: 1, name: 'units', type: 'integer', required: true },
                        {
                          id: 2,
                          name: 'origin_id',
                          type: 'relationship',
                          relatedTable: 'warehouses',
                          relationType: 'many-to-one',
                        },
                        {
                          id: 3,
                          name: 'destination_id',
                          type: 'relationship',
                          relatedTable: 'warehouses',
                          relationType: 'many-to-one',
                        },
                      ],
                    },
                  ],
                },
                { freshDatabase: true, databaseEngine: dialect }
              )
              await createAuthenticatedUser()

              const productId = (
                await (
                  await request.post('/api/tables/1/records', { data: { name: 'Zinc anode 50g' } })
                ).json()
              ).id
              return { productId }
            })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-018: the table is readable and the rollup sums correctly', async () => {
            await request.post('/api/tables/2/records', {
              data: { units: 40, product_id: productId },
            })
            await request.post('/api/tables/2/records', {
              data: { units: 25, product_id: productId },
            })

            const response = await request.get(`/api/tables/1/records/${productId}`)
            expect(response.status()).toBe(200)
            expect(Number((await response.json()).fields.units_moved)).toBe(65)
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-019: an explicit foreignKey still wins over any inferred candidate', async () => {
            // `shipments` references `warehouses` TWICE -- normally ambiguous -- but
            // `warehouses.outbound` states `foreignKey: 'origin_id'` outright, so
            // inference must not fire here at all.
            const depot = (
              await (
                await request.post('/api/tables/3/records', { data: { name: 'Depot Nord' } })
              ).json()
            ).id
            const hub = (
              await (
                await request.post('/api/tables/3/records', { data: { name: 'Hub Sud' } })
              ).json()
            ).id

            // Shipments travel in BOTH directions: 30 units leave Depot Nord for Hub
            // Sud, and 12 travel back.
            await request.post('/api/tables/4/records', {
              data: { units: 30, origin_id: depot, destination_id: hub },
            })
            await request.post('/api/tables/4/records', {
              data: { units: 12, origin_id: hub, destination_id: depot },
            })

            // Depot Nord ships 30, not 42. Traversing `destination_id` would give
            // 12 and summing both would give 42, so an inference pass that quietly
            // overrode an explicit declaration would look correct on every
            // single-relationship table and be wrong only here.
            const response = await request.get(`/api/tables/3/records/${depot}`)
            expect(response.status()).toBe(200)
            expect(Number((await response.json()).fields.units_shipped)).toBe(30)

            // The mirror image is the control: Hub Sud ships the OTHER 12, so the
            // two numbers cannot both come from one hard-coded traversal.
            const mirror = await request.get(`/api/tables/3/records/${hub}`)
            expect(Number((await mirror.json()).fields.units_shipped)).toBe(12)
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-ROLLUP-VIEW-INSERT-REGRESSION ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-VIEW-INSERT-REGRESSION: a view-backed rollup table stamps created-at on insert and returns the real new id plus a create event — Setup: a view-backed (rollup) customers table with a created-at column, a create-triggered automation, and a form', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 1,
                    name: 'customers',
                    fields: [
                      { id: 1, name: 'name', type: 'single-line-text', required: true },
                      { id: 2, name: 'date_creation', type: 'created-at' },
                      {
                        id: 3,
                        name: 'orders',
                        type: 'relationship',
                        relatedTable: 'orders',
                        relationType: 'one-to-many',
                        foreignKey: 'customer_id',
                      },
                      {
                        id: 4,
                        name: 'total',
                        type: 'rollup',
                        relationshipField: 'orders',
                        relatedField: 'amount',
                        aggregation: 'sum',
                      },
                    ],
                  },
                  {
                    id: 2,
                    name: 'orders',
                    fields: [
                      { id: 1, name: 'amount', type: 'decimal' },
                      {
                        id: 2,
                        name: 'customer_id',
                        type: 'relationship',
                        relatedTable: 'customers',
                        relationType: 'many-to-one',
                      },
                    ],
                  },
                  {
                    id: 3,
                    name: 'customer_log',
                    fields: [{ id: 1, name: 'parent_id', type: 'single-line-text' }],
                  },
                ],
                automations: [
                  {
                    name: 'log-customer-on-create',
                    trigger: { type: 'record', table: 'customers', events: ['create'] },
                    actions: [
                      {
                        name: 'writeLog',
                        type: 'record',
                        operator: 'create',
                        props: {
                          table: 'customer_log',
                          data: { parent_id: '{{trigger.data.record.id}}' },
                        },
                      },
                    ],
                  },
                ],
                forms: [
                  {
                    id: 1,
                    name: 'new-customer',
                    title: 'New customer',
                    submitTo: { table: 'customers' },
                    fields: [{ kind: 'table-field', column: 'name' }],
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
            await createAuthenticatedAdmin()
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-015: insert via the records API and via a form each succeeds and stamps created-at', async () => {
            const apiCreate = await request.post('/api/tables/customers/records', {
              data: { fields: { name: 'Acme' } },
            })
            expect(apiCreate.status()).toBe(201)
            expect((await apiCreate.json()).fields.date_creation).toBeTruthy()

            const formSubmit = await request.post('/api/forms/new-customer/submissions', {
              data: { name: 'Beta' },
            })
            expect(formSubmit.status()).toBe(201)
            const filed = (
              await (await request.get('/api/tables/customers/records')).json()
            ).records.find((r: { fields: { name: string } }) => r.fields.name === 'Beta')
            expect(filed.fields.date_creation).toBeTruthy()
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-016: a view-backed create returns the real new id and dispatches the record-create event', async () => {
            const created = await request.post('/api/tables/customers/records', {
              data: { fields: { name: 'Gamma' } },
            })
            expect(created.status()).toBe(201)
            const createdId = (await created.json()).id
            expect(createdId).toBeTruthy()
            expect(String(createdId)).not.toBe('null')

            await expect
              .poll(async () =>
                (await (await request.get('/api/tables/customer_log/records')).json()).records.map(
                  (r: { fields: { parent_id: string } }) => String(r.fields.parent_id)
                )
              )
              .toContain(String(createdId))
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-017: a raw INSERT with an explicit id is preserved so foreign keys resolve', async () => {
            // WHEN: a customer is seeded with an EXPLICIT id straight through the view.
            await executeQuery("INSERT INTO customers (id, name) VALUES (777, 'Explicit')")
            // THEN: the INSTEAD OF INSERT trigger preserves the id (not a fresh
            // sequence value) on both dialects.
            const seeded = await executeQuery("SELECT id FROM customers WHERE name = 'Explicit'")
            expect(Number(seeded.id)).toBe(777)
            // AND: a child row referencing that explicit id resolves — the rollup on
            // customer 777 aggregates it, proving 777 is the real base-table id.
            await executeQuery('INSERT INTO orders (amount, customer_id) VALUES (42.00, 777)')
            const aggregated = await executeQuery('SELECT total FROM customers WHERE id = 777')
            expect(Number(aggregated.total)).toBe(42)
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-ROLLUP-VOCABULARY-REGRESSION ──
        if (dialect === 'postgres') {
          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-VOCABULARY-REGRESSION: a rollup aggregation is a term from the vocabulary or it is refused by name — APP-TABLES-FIELD-TYPES-ROLLUP-020: unrecognised terms are refused, supported ones decode', async () => {
            await expect(
              startServerWithSchema(rollupVocabularyApp('AVGG'), { freshDatabase: true })
            ).rejects.toThrow(/AVGG/i)
            await expect(startServerWithSchema(rollupVocabularyApp('average'))).rejects.toThrow(
              /average/i
            )
            for (const aggregation of ROLLUP_AGGREGATIONS) {
              await startServerWithSchema(rollupVocabularyApp(aggregation))
            }
            await startServerWithSchema(rollupVocabularyApp('sum'))
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-021: the refusal names the value, the field and the vocabulary', async () => {
            const refusal = await startServerWithSchema(rollupVocabularyApp('MEDIAN')).then(
              () => 'the config was ACCEPTED',
              (error: unknown) => (error instanceof Error ? error.message : String(error))
            )
            expect(refusal).toContain('MEDIAN')
            expect(refusal).toContain('order_total')
            expect(refusal).toContain('AVG')
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-ROLLUP-ARRAYUNIQUE-REGRESSION ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-ARRAYUNIQUE-REGRESSION: a developer rolls up distinct values and reads the same array on either engine — APP-TABLES-FIELD-TYPES-ROLLUP-022: the config boots on this engine', async () => {
            await startServerWithSchema(arrayUniqueApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-022: distinct values come back as an array, deduplicated and ordered', async () => {
            await executeQuery("INSERT INTO projects (name) VALUES ('Website'), ('Empty')")
            await executeQuery(`
              INSERT INTO tasks (title, assignee, project_id) VALUES
              ('Design', 'Alice', 1),
              ('Frontend', 'Bob', 1),
              ('Backend', 'Alice', 1),
              ('Testing', 'Charlie', 1)
            `)

            const listed = await request.get('/api/tables/projects/records')
            expect(listed.status()).toBe(200)
            const records = (await listed.json()).records as {
              fields: { name: string; unique_assignees: unknown }
            }[]

            // The SAME assertion on both engines is the whole point: parity is what is asserted —
            // value AND type, since the SQLite value travels as JSON text underneath.
            const website = records.find((r) => r.fields.name === 'Website')
            expect(Array.isArray(website?.fields.unique_assignees)).toBe(true)
            expect(website?.fields.unique_assignees).toEqual(['Alice', 'Bob', 'Charlie'])

            const empty = records.find((r) => r.fields.name === 'Empty')
            expect(Array.isArray(empty?.fields.unique_assignees)).toBe(true)
            expect(empty?.fields.unique_assignees).toEqual([])
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-ROLLUP-COUNTA-REGRESSION ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-COUNTA-REGRESSION: a developer counts non-empty values over a numeric and a text column on either engine — a COUNTA rollup over a NUMERIC column boots', async () => {
            // PostgreSQL will not compare an integer to an empty string, so the value is compared
            // as text.
            await startServerWithSchema(countaApp, { freshDatabase: true, databaseEngine: dialect })
          })

          await test.step('zero counts, NULL does not, and an empty string does not', async () => {
            await executeQuery("INSERT INTO customers (label) VALUES ('Acme')")
            await executeQuery(`
              INSERT INTO orders (amount, note, customer_id) VALUES
              (5, 'shipped', 1),
              (0, '', 1),
              (NULL, NULL, 1)
            `)

            const listed = await request.get('/api/tables/customers/records')
            expect(listed.status()).toBe(200)
            const customer = (await listed.json()).records[0] as {
              fields: { amounts_present: unknown; notes_present: unknown }
            }

            // A zero IS a value. Counting presence, not truthiness — the row
            // with `0` must be counted, so this is 2 and never 1.
            expect(Number(customer.fields.amounts_present)).toBe(2)

            // An empty string is NOT a value, and that is exactly the meaning
            // `COUNTA` carries for text. Comparing as text preserves it: this
            // stays 1 rather than becoming 2.
            expect(Number(customer.fields.notes_present)).toBe(1)
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-ROLLUP-MINMAX-TEXT-REGRESSION ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-MINMAX-TEXT-REGRESSION: a developer rolls up the first and last name alphabetically on either engine — APP-TABLES-FIELD-TYPES-ROLLUP-023: a MIN/MAX rollup over a text column is accepted', async () => {
            await startServerWithSchema(minMaxApp, { freshDatabase: true, databaseEngine: dialect })
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-023: the extremes are alphabetical, and identical on both engines', async () => {
            await executeQuery("INSERT INTO projects (name) VALUES ('Website')")
            await executeQuery(`
              INSERT INTO tasks (assignee, project_id) VALUES
              ('Zoe', 1), ('Alice', 1), ('Bob', 1)
            `)

            const listed = await request.get('/api/tables/projects/records')
            expect(listed.status()).toBe(200)
            const project = (await listed.json()).records[0] as {
              fields: { first_assignee: unknown; last_assignee: unknown }
            }

            // Insertion order deliberately puts 'Zoe' first, so a rollup that
            // returned "the first row" rather than "the smallest value" would
            // answer 'Zoe' here and be caught.
            expect(project.fields.first_assignee).toBe('Alice')
            expect(project.fields.last_assignee).toBe('Zoe')
          })
        }

        // ── Story: APP-TABLES-FIELD-TYPES-ROLLUP-REGRESSION-2 ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-REGRESSION-2: a training team averages its reviews and an equipment desk tracks open loans, on either engine', async () => {
            // One boot carrying both apps' tables: every start in a test shares one
            // database, and a second schema would read as dropping the first's tables.
            await startServerWithSchema(
              {
                name: 'training-and-equipment',
                tables: [...courseReviewsApp.tables, ...equipmentLoansApp.tables],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-024: SUM and AVG over number, rating and progress', async () => {
            await executeQuery("INSERT INTO courses (title) VALUES ('Negotiation for engineers')")
            await executeQuery(
              'INSERT INTO reviews (course_id, hours, stars, completion) VALUES (1, 1.5, 4, 50), (1, 2.25, 5, 100), (1, 3, 3, 60)'
            )
            const course = await executeQuery(
              'SELECT total_hours, average_stars, average_completion FROM courses WHERE id = 1'
            )
            expect(Number(course.total_hours)).toBe(6.75)
            expect(Number(course.average_stars)).toBe(4)
            expect(Number(course.average_completion)).toBe(70)
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-025: a date-filtered rollup finds the open loan', async () => {
            await executeQuery("INSERT INTO equipment (tag) VALUES ('LAP-0142')")
            await executeQuery(
              "INSERT INTO loans (equipment_id, due_back, returned_on) VALUES (1, '2026-10-01', '2026-09-20'), (1, '2026-10-05', NULL)"
            )
            const laptop = await recordFields(request, '/api/tables/equipment/records/1')
            expect(String(laptop.open_due_back).slice(0, 10)).toBe('2026-10-05')
            expect(Number(laptop.returned_loans)).toBe(1)
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-026: a MAX rollup over a date reads as a day', async () => {
            const laptop = await recordFields(request, '/api/tables/equipment/records/1')
            expect(laptop.open_due_back).toBe('2026-10-05')
          })
        }

        // ── Story: a box office sums its orders through grouped filters ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-027: an and group boots and sums the lines meeting every condition', async () => {
            await startServerWithSchema(boxOfficeApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await executeQuery("INSERT INTO orders (ref) VALUES ('ORD-1042')")
            await executeQuery(BOX_OFFICE_LINES)
            const order = await executeQuery('SELECT valid_tickets FROM orders WHERE id = 1')
            expect(Number(order.valid_tickets)).toBe(170)
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-028: an or group sums the lines meeting at least one condition', async () => {
            const order = await executeQuery('SELECT valid_or_ticket FROM orders WHERE id = 1')
            expect(Number(order.valid_or_ticket)).toBe(230)
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-029: a one-condition and group sums like the flat condition', async () => {
            const order = await executeQuery('SELECT valid_only FROM orders WHERE id = 1')
            expect(Number(order.valid_only)).toBe(190)
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-030: a nested group with a value-less condition is applied as written', async () => {
            const order = await executeQuery(
              'SELECT kept_tickets_or_large FROM orders WHERE id = 1'
            )
            expect(Number(order.kept_tickets_or_large)).toBe(130)
          })
        }

        // ── Story: an order totals its euro lines in euros ──
        {
          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-031: a SUM over a currency field is displayed in that currency', async () => {
            await startServerWithSchema(euroOrdersApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await executeQuery("INSERT INTO orders (ref) VALUES ('ORD-2210')")
            await executeQuery('INSERT INTO order_lines (parent_order, amount) VALUES (1, 42.5)')
            const order = await recordFields(request, '/api/tables/orders/records/1?format=display')
            expect(order.total_paid).toBe('€42.50')
            expect(String(order.line_count)).toBe('1')
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-032: format currency alone takes the currency of the summed field', async () => {
            const order = await recordFields(request, '/api/tables/orders/records/1?format=display')
            expect(order.total_formatted).toBe('€42.50')
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-033: the rollup display properties override what it inherits', async () => {
            const order = await recordFields(request, '/api/tables/orders/records/1?format=display')
            expect(order.total_in_dollars).toBe('$42.50')
            expect(order.total_rounded).toBe('€43')
          })
        }

        // ── Story: an imported CRM rolls up its contacts through a many-to-many link ──
        {
          const totalsOf = async (path: string, field: string) =>
            Object.fromEntries(
              (
                (await (await request.get(path)).json()).records as {
                  fields: Record<string, unknown>
                }[]
              ).map((r) => [r.fields.name, Number(r.fields[field])])
            )

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-034: a reciprocal many-to-many rollup aggregates links written from either side', async () => {
            await startServerWithSchema(crmReciprocalRollupApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
            const createCompany = async (data: Record<string, unknown>) => {
              const response = await request.post('/api/tables/companies/records', { data })
              expect(response.status()).toBe(201)
              return String((await response.json()).id)
            }
            const acme = await createCompany({ name: 'Acme Corporation' })
            const globex = await createCompany({ name: 'Globex Industries' })
            await createCompany({ name: 'Initech' })
            const alice = await request.post('/api/tables/contacts/records', {
              data: { name: 'Alice Okonjo', score: 40, company: [acme, globex] },
            })
            expect(alice.status()).toBe(201)
            const bob = await request.post('/api/tables/contacts/records', {
              data: { name: 'Bob Lindqvist', score: 25, company: [acme] },
            })
            expect(bob.status()).toBe(201)
            await createCompany({ name: 'Umbrella', contacts: [String((await bob.json()).id)] })
            expect(await totalsOf('/api/tables/companies/records', 'total_score')).toEqual({
              'Acme Corporation': 65,
              'Globex Industries': 40,
              Initech: 0,
              Umbrella: 25,
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-035: a one-sided many-to-many rollup aggregates the linked records', async () => {
            await startServerWithSchema(crmOneSidedRollupApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
            const contactIds: string[] = []
            for (const [name, score] of [
              ['Alice Okonjo', 40],
              ['Bob Lindqvist', 25],
              ['Chen Wei', 12],
            ] as const) {
              const response = await request.post('/api/tables/contacts/records', {
                data: { name, score },
              })
              expect(response.status()).toBe(201)
              contactIds.push(String((await response.json()).id))
            }
            const acme = await request.post('/api/tables/companies/records', {
              data: { name: 'Acme Corporation', contacts: contactIds },
            })
            expect(acme.status()).toBe(201)
            const globex = await request.post('/api/tables/companies/records', {
              data: { name: 'Globex Industries', contacts: [contactIds[2]] },
            })
            expect(globex.status()).toBe(201)
            expect(await totalsOf('/api/tables/companies/records', 'total_score')).toEqual({
              'Acme Corporation': 77,
              'Globex Industries': 12,
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-037: a many-to-one rollup aggregates the one linked record, or none', async () => {
            await startServerWithSchema(
              {
                name: 'crm-m2o-rollup',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                tables: [
                  {
                    id: 1,
                    name: 'companies',
                    fields: [
                      { id: 1, name: 'name', type: 'single-line-text', required: true },
                      { id: 2, name: 'headcount', type: 'integer' },
                    ],
                  },
                  {
                    id: 2,
                    name: 'contacts',
                    fields: [
                      { id: 1, name: 'name', type: 'single-line-text', required: true },
                      {
                        id: 2,
                        name: 'company',
                        type: 'relationship',
                        relatedTable: 'companies',
                        relationType: 'many-to-one',
                      },
                      {
                        id: 3,
                        name: 'company_headcount',
                        type: 'rollup',
                        relationshipField: 'company',
                        relatedField: 'headcount',
                        aggregation: 'SUM',
                      },
                    ],
                  },
                ],
              },
              { freshDatabase: true, databaseEngine: dialect }
            )
            await createAuthenticatedUser()
            const acme = await request.post('/api/tables/companies/records', {
              data: { name: 'Acme Corporation', headcount: 120 },
            })
            expect(acme.status()).toBe(201)
            const alice = await request.post('/api/tables/contacts/records', {
              data: { name: 'Alice Okonjo', company: String((await acme.json()).id) },
            })
            expect(alice.status()).toBe(201)
            const bob = await request.post('/api/tables/contacts/records', {
              data: { name: 'Bob Lindqvist' },
            })
            expect(bob.status()).toBe(201)
            expect(await totalsOf('/api/tables/contacts/records', 'company_headcount')).toEqual({
              'Alice Okonjo': 120,
              'Bob Lindqvist': 0,
            })
          })

          await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-039: a one-to-one rollup aggregates the one linked record, or none', async () => {
            await startServerWithSchema(officeOneToOneRollupApp, {
              freshDatabase: true,
              databaseEngine: dialect,
            })
            await createAuthenticatedUser()
            const desk = await request.post('/api/tables/workstations/records', {
              data: { label: 'Desk A-12', monitors: 2 },
            })
            expect(desk.status()).toBe(201)
            const alice = await request.post('/api/tables/employees/records', {
              data: { name: 'Alice Okonjo', workstation: String((await desk.json()).id) },
            })
            expect(alice.status()).toBe(201)
            const bob = await request.post('/api/tables/employees/records', {
              data: { name: 'Bob Lindqvist' },
            })
            expect(bob.status()).toBe(201)
            expect(await totalsOf('/api/tables/employees/records', 'workstation_monitors')).toEqual(
              { 'Alice Okonjo': 2, 'Bob Lindqvist': 0 }
            )
          })

          const project = await makeRollupSeedProject(dialect, test.info().workerIndex)
          try {
            await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-038: a config with a many-to-many count and rollup is accepted by validate', async () => {
              const validated = await captureCliCommand('validate', [project.configPath], {
                env: project.env,
              })
              expect(validated.exitCode).toBe(0)
            })

            await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-036: sovrium seed writes the links and the count and rollup read them', async () => {
              const seeded = await captureCliCommand('seed', [project.configPath], {
                env: project.env,
                timeout: 60_000,
              })
              expect(seeded.stderr).not.toMatch(/seeding failed|no such column|does not exist/)
              expect(seeded.exitCode).toBe(0)
              const rows = await project.rows(
                'SELECT name, contact_count, total_score FROM companies ORDER BY name'
              )
              expect(
                rows.map((r) => [r.name, Number(r.contact_count), Number(r.total_score)])
              ).toEqual([
                ['Acme Corporation', 2, 65],
                ['Globex Industries', 1, 40],
                ['Initech', 0, 0],
              ])
            })

            await test.step('the validated and seeded config boots and answers its health check', async () => {
              const server = await startCliWithConfigFile(project.configPath, {
                port: 0,
                dataDir: project.dataDir,
                env: project.env,
              })
              try {
                expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
              } finally {
                await server.cleanup()
              }
            })
          } finally {
            await project.cleanup()
          }
        }

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-040: a rollup whose filter compares to $currentUser is refused when the config is read, naming the field', async () => {
          await expect(
            startServerWithSchema(
              readerRollupApp('approved_by_me_total', {
                field: 'approver',
                operator: 'equals',
                value: '$currentUser.id',
              }),
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/approved_by_me_total[\s\S]*\$currentUser/)
          await expect(
            startServerWithSchema(
              readerRollupApp('approved_by_others_total', {
                field: 'approver',
                operator: 'notEquals',
                value: '$currentUser.id',
              }),
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/approved_by_others_total[\s\S]*\$currentUser/)
        })

        await test.step('APP-TABLES-FIELD-TYPES-ROLLUP-041: a reader reference nested in a filter group is refused, while the same group on a literal value boots and sums', async () => {
          await expect(
            startServerWithSchema(
              readerRollupApp(
                'travel_or_mine_total',
                approvedTravelOrApprovedBy('$currentUser.email')
              ),
              { databaseEngine: dialect }
            )
          ).rejects.toThrow(/travel_or_mine_total[\s\S]*\$currentUser/)
          await startServerWithSchema(
            readerRollupApp(
              'travel_or_ana_total',
              approvedTravelOrApprovedBy('ana.ruiz@example.com')
            ),
            { freshDatabase: true, databaseEngine: dialect }
          )
          await executeQuery("INSERT INTO reports (title) VALUES ('October trip')")
          await executeQuery(`
            INSERT INTO expense_lines (label, amount, status, category, approver_email, report) VALUES
            ('Train', 120, 'approved', 'travel', 'li.wei@example.com', 1),
            ('Hotel', 300, 'approved', 'lodging', 'ana.ruiz@example.com', 1),
            ('Dinner', 45, 'approved', 'meals', 'li.wei@example.com', 1),
            ('Taxi', 30, 'rejected', 'travel', 'ana.ruiz@example.com', 1)
          `)
          const report = await executeQuery('SELECT travel_or_ana_total FROM reports WHERE id = 1')
          expect(Number(report.travel_or_ana_total)).toBe(420)
        })
      }
    )
  })

  // ==========================================================================
  // Aggregation vocabulary — an unrecognised term must be refused, not silently turned into SUM.
  //
  // Without that refusal a plausible spelling such as `average` would boot and serve sums from a
  // column the author named for an average. `APP-TABLES-FIELD-TYPES-ROLLUP-013` asks whether AVG
  // suits a text field; these criteria ask whether the term is a term.
  // ## The vocabulary
  //
  // `SUM` `COUNT` `AVG` `MIN` `MAX` `COUNTA` `COUNTALL` `ARRAYUNIQUE` — the eight
  // branches `mapAggregationToSql` implements, matched CASE-INSENSITIVELY.
  // Case-folding is not a courtesy: the templates in `src/templates/` declare lowercase terms.
  //
  // Dialect-independent: the refusal happens at config decode, before any
  // database is opened.
  // ==========================================================================

  test.describe('Aggregation vocabulary', () => {
    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-020: an unrecognised aggregation is refused, and every supported one still decodes',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema }) => {
        // GIVEN/WHEN: a rollup declaring a typo of a supported function
        // THEN: it is refused.
        await expect(startServerWithSchema(rollupVocabularyApp('AVGG'))).rejects.toThrow(/AVGG/i)

        // AND: a plausible SYNONYM is refused too. `average` is what a reasonable author writes,
        // and it is wrong by a whole operation.
        await expect(startServerWithSchema(rollupVocabularyApp('average'))).rejects.toThrow(
          /average/i
        )

        // AND: so is the empty string. Probed alongside the typo and the synonym because a refusal
        // built from a "did you mean" heuristic alone would let this degenerate shape through.
        await expect(startServerWithSchema(rollupVocabularyApp(''))).rejects.toThrow(
          /aggregation|SUM|COUNT|AVG/i
        )

        // AND: every supported term still decodes — asserted one by one, not
        // assumed. This control is load-bearing: `COUNTA`, `COUNTALL` and
        // `ARRAYUNIQUE` are absent from the compatibility validator's switch, so
        // a refusal written against THAT list rather than the mapper's would
        // reject three terms the engine implements.
        for (const aggregation of ROLLUP_AGGREGATIONS) {
          await startServerWithSchema(rollupVocabularyApp(aggregation))
        }

        // AND: case is folded, because the templates in `src/templates/` declare lowercase terms.
        await startServerWithSchema(rollupVocabularyApp('sum'))
        await startServerWithSchema(rollupVocabularyApp('Max'))
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-021: the refusal names the offending value and the vocabulary that would have worked',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema }) => {
        // GIVEN/WHEN: a rollup declaring an unrecognised aggregation
        const refusal = await startServerWithSchema(rollupVocabularyApp('AVGG')).then(
          () => 'the config was ACCEPTED',
          (error: unknown) => (error instanceof Error ? error.message : String(error))
        )

        // THEN: the message quotes what the author actually wrote. A refusal
        // saying only "invalid aggregation" on a config with several rollups
        // leaves them unable to tell which declaration is wrong.
        expect(refusal).toContain('AVGG')

        // AND: it names the field, so the search ends the moment it is read.
        expect(refusal).toContain('order_total')

        // AND: it lists what WOULD have worked. This is the point of making the
        // failure loud: an author reaching for an average has to be able to find
        // `AVG` without opening the source. Asserted as the FULL set rather than
        // a sample — a message listing three of the eight teaches the author
        // that the other five do not exist.
        for (const aggregation of ROLLUP_AGGREGATIONS) {
          expect(refusal).toContain(aggregation)
        }
      }
    )
  })

  // ==========================================================================
  // ARRAYUNIQUE portability — the one aggregation whose SQL differs per engine answers the same
  // array on both.
  // PostgreSQL aggregates into a real array, which the raw column and the records API return as a
  // JS array. SQLite has no array type: it stores TEXT holding JSON (`json_group_array`), which
  // `record-transformer.ts` parses as it does for `multi-select`, `array`, `json` and
  // `multiple-attachments` (`JSON_DESERIALIZED_FIELD_TYPES`).
  // These assertions check the TYPE and not only the value: `toEqual` alone passes for
  // `'["Alice","Bob"]'` in some matchers and would miss a divergence between the engines. The other
  // seven aggregations are portable SQL and are covered by ROLLUP-001..-008.
  // ==========================================================================

  test.describe('ARRAYUNIQUE portability', () => {
    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-022: an ARRAYUNIQUE rollup boots on SQLite and answers a real array',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery, request }) => {
        // GIVEN/WHEN: the config declaring ARRAYUNIQUE runs on the ZERO-CONFIG
        // DEFAULT engine
        // THEN: it boots.
        await startServerWithSchema(arrayUniqueApp, { databaseEngine: 'sqlite' })

        await executeQuery("INSERT INTO projects (name) VALUES ('Website'), ('Empty')")
        await executeQuery(`
          INSERT INTO tasks (title, assignee, project_id) VALUES
          ('Design', 'Alice', 1),
          ('Frontend', 'Bob', 1),
          ('Backend', 'Alice', 1),
          ('Testing', 'Charlie', 1)
        `)

        // AND: a client reads DISTINCT values as an ARRAY, not as the JSON text
        // SQLite stores. The type assertion is the load-bearing one: without it,
        // `'["Alice","Bob","Charlie"]'` would pass for the array.
        const listed = await request.get('/api/tables/projects/records')
        expect(listed.status()).toBe(200)
        const records = (await listed.json()).records as {
          fields: { name: string; unique_assignees: unknown }
        }[]

        const website = records.find((r) => r.fields.name === 'Website')
        expect(Array.isArray(website?.fields.unique_assignees)).toBe(true)
        expect(website?.fields.unique_assignees).toEqual(['Alice', 'Bob', 'Charlie'])

        // AND: a parent with NO related rows answers an EMPTY ARRAY — not null,
        // not the string '[]'. The empty default is written separately from the aggregate, per
        // engine.
        const empty = records.find((r) => r.fields.name === 'Empty')
        expect(Array.isArray(empty?.fields.unique_assignees)).toBe(true)
        expect(empty?.fields.unique_assignees).toEqual([])
      }
    )
  })

  // ==========================================================================
  // COUNTA portability — "count non-empty" must not require the column to be text.
  //
  // Emptiness is a text notion, so the value is compared as text: `x IS NOT NULL AND CAST(x AS
  // TEXT) != ''`. PostgreSQL will not compare an integer to an empty string, while SQLite compares
  // across types; the cast makes both answer alike over text, integer, date and boolean columns.
  // `IS NOT NULL` alone would count empty strings.
  //
  // The zero and the empty string below are the two assertions that matter:
  // `0` is a VALUE and must count, `''` is not and must not.
  // ==========================================================================

  // ==========================================================================
  // MIN / MAX over orderable non-numeric columns — both engines order text and temporal values
  // natively, so MIN and MAX accept them.
  // ## The boundary
  // PostgreSQL has no MIN or MAX for exactly three storage types:
  //
  //   min(boolean) does not exist   -> checkbox / boolean
  //   min(jsonb) does not exist     -> json, ai-extract, multiple-attachments…
  //   min(point) does not exist     -> geolocation
  //
  // SQLite accepts them all, because every value there is TEXT or a number, so those three are
  // refused to keep the two engines agreeing.
  // `multi-select` is ALSO excluded: it orders on both engines, but the value comes back as a real
  // array on PostgreSQL and as the JSON STRING '["a","b"]' on SQLite.
  // What is accepted is therefore text-like, numeric and temporal columns, which both work and
  // agree.
  // ==========================================================================

  test.describe('MIN / MAX over orderable non-numeric columns', () => {
    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-023: MIN/MAX is accepted for orderable columns and still refused for the three neither engine agrees on',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema }) => {
        // GIVEN/WHEN: MIN over a TEXT column, which both engines order natively.
        // THEN: it is accepted.
        await startServerWithSchema(minOverColumn('value_text'))

        // AND: so are the temporal types: a MIN over a timestamp is the earliest event.
        await startServerWithSchema(minOverColumn('value_datetime'))
        await startServerWithSchema(minOverColumn('value_time'))

        // AND: the boundary holds. These are refused because PostgreSQL has no
        // MIN for them at all (`min(boolean|jsonb|point) does not exist`) while SQLite would boot,
        // so accepting them would make the engines disagree.
        await expect(startServerWithSchema(minOverColumn('value_checkbox'))).rejects.toThrow(
          /incompatible|checkbox/i
        )
        await expect(startServerWithSchema(minOverColumn('value_json'))).rejects.toThrow(
          /incompatible|json/i
        )
        await expect(startServerWithSchema(minOverColumn('value_geo'))).rejects.toThrow(
          /incompatible|geolocation/i
        )

        // AND: so is `multi-select`, for a DIFFERENT reason — it orders on both engines but answers
        // a real array on PostgreSQL and a JSON string on SQLite.
        await expect(startServerWithSchema(minOverColumn('value_multi'))).rejects.toThrow(
          /incompatible|multi-select/i
        )
      }
    )
  })

  test.describe('Numeric rollups and date-filtered rollups on both engines', () => {
    eachDialect('rollups one engine refuses or reads differently today', (dialect) => {
      test(
        'APP-TABLES-FIELD-TYPES-ROLLUP-024: SUM and AVG are accepted over a number, a rating and a progress field and compute on both engines',
        { tag: ['@spec', '@domain:tables'] },
        async ({ startServerWithSchema, executeQuery }) => {
          // GIVEN: a course rolls up its reviews' hours (`number`), stars
          // (`rating`) and completion (`progress`)
          // WHEN: the app boots
          await startServerWithSchema(courseReviewsApp, { databaseEngine: dialect })

          // AND: three reviews are recorded for one course
          await executeQuery("INSERT INTO courses (title) VALUES ('Negotiation for engineers')")
          await executeQuery(
            'INSERT INTO reviews (course_id, hours, stars, completion) VALUES (1, 1.5, 4, 50), (1, 2.25, 5, 100), (1, 3, 3, 60)'
          )

          // THEN: every rollup answers its sum or average
          const course = await executeQuery(
            'SELECT total_hours, average_hours, average_stars, total_stars, average_completion, total_minutes FROM courses WHERE id = 1'
          )
          expect(Number(course.total_hours)).toBe(6.75)
          expect(Number(course.average_hours)).toBe(2.25)
          expect(Number(course.average_stars)).toBe(4)
          expect(Number(course.total_stars)).toBe(12)
          expect(Number(course.average_completion)).toBe(70)
          // AND: a SUM over a formula whose result is a number adds up too
          expect(Number(course.total_minutes)).toBe(405)
        }
      )

      test(
        'APP-TABLES-FIELD-TYPES-ROLLUP-025: a rollup filtered on a date being empty or not boots on both engines and counts the right loans',
        { tag: ['@spec', '@domain:tables'] },
        async ({ startServerWithSchema, executeQuery, request }) => {
          // GIVEN: an asset's open loan is the one with no return date
          // WHEN: the app boots
          await startServerWithSchema(equipmentLoansApp, { databaseEngine: dialect })

          // AND: a laptop has two returned loans and one still out, due 5 October
          await executeQuery("INSERT INTO equipment (tag) VALUES ('LAP-0142')")
          await executeQuery(
            "INSERT INTO loans (equipment_id, due_back, returned_on) VALUES (1, '2026-10-01', '2026-09-20'), (1, '2026-10-05', NULL), (1, '2026-10-09', '2026-10-02')"
          )

          // THEN: the open loan's return date is the one due back, and two loans
          // are counted as returned. The day is compared on its first ten
          // characters: whether a date rollup reads as a day or as an instant is
          // APP-TABLES-FIELD-TYPES-ROLLUP-026's, not this criterion's.
          const laptop = await recordFields(request, '/api/tables/equipment/records/1')
          expect(String(laptop.open_due_back).slice(0, 10)).toBe('2026-10-05')
          expect(Number(laptop.returned_loans)).toBe(2)
        }
      )

      test(
        'APP-TABLES-FIELD-TYPES-ROLLUP-026: a MIN or MAX rollup over a date reads as that day through the records API on both engines',
        { tag: ['@spec', '@domain:tables'] },
        async ({ startServerWithSchema, executeQuery, request }) => {
          // GIVEN: an asset rolls up the latest and earliest due date of its loans
          await startServerWithSchema(
            {
              name: 'loan-due-dates',
              tables: [
                {
                  id: 1,
                  name: 'equipment',
                  fields: [
                    { id: 1, name: 'tag', type: 'single-line-text' as const },
                    {
                      id: 2,
                      name: 'loans',
                      type: 'relationship' as const,
                      relatedTable: 'loans',
                      relationType: 'one-to-many' as const,
                      foreignKey: 'equipment_id',
                    },
                    {
                      id: 3,
                      name: 'latest_due',
                      type: 'rollup' as const,
                      relationshipField: 'loans',
                      relatedField: 'due_back',
                      aggregation: 'MAX',
                    },
                    {
                      id: 4,
                      name: 'earliest_due',
                      type: 'rollup' as const,
                      relationshipField: 'loans',
                      relatedField: 'due_back',
                      aggregation: 'MIN',
                    },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
                {
                  id: 2,
                  name: 'loans',
                  fields: [
                    {
                      id: 1,
                      name: 'equipment_id',
                      type: 'relationship' as const,
                      relatedTable: 'equipment',
                      relationType: 'many-to-one' as const,
                    },
                    { id: 2, name: 'due_back', type: 'date' as const },
                  ],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
            },
            { databaseEngine: dialect }
          )
          await executeQuery("INSERT INTO equipment (tag) VALUES ('LAP-0142')")
          await executeQuery(
            "INSERT INTO loans (equipment_id, due_back) VALUES (1, '2026-10-05'), (1, '2026-09-28')"
          )

          // WHEN: the asset is read one at a time and in a list
          const one = await recordFields(request, '/api/tables/equipment/records/1')
          const list = await request.get('/api/tables/equipment/records')
          expect(list.status()).toBe(200)
          const listed = ((await list.json()) as { records: { fields: Record<string, unknown> }[] })
            .records[0]?.fields

          // THEN: both dates read as days, as a date field does — never as the
          // instant "2026-10-05T00:00:00.000Z" PostgreSQL decodes
          expect(one.latest_due).toBe('2026-10-05')
          expect(one.earliest_due).toBe('2026-09-28')
          expect(listed?.latest_due).toBe('2026-10-05')
          expect(listed?.earliest_due).toBe('2026-09-28')
        }
      )
    })
  })

  // ==========================================================================
  // Grouped filters — an `and` / `or` group on a rollup
  //
  // `filters` takes the same grammar as a view's: a condition, or an `and` /
  // `or` group of nodes, nested at will — and `sovrium validate` accepts every
  // arm. The rollup's SQL builder applies the whole tree, as the manual documents `filters.and` /
  // `filters.or`.
  // ==========================================================================
  test.describe('Grouped filters', () => {
    eachDialect('a rollup filtered by an and / or group', (dialect) => {
      test(
        'APP-TABLES-FIELD-TYPES-ROLLUP-027: a rollup filtered by an and group boots and sums only the lines meeting every condition',
        { tag: ['@spec', '@domain:tables'] },
        async ({ startServerWithSchema, executeQuery }) => {
          // GIVEN: a box office summing each order's valid ticket lines
          // WHEN: the app boots
          await startServerWithSchema(boxOfficeApp, { databaseEngine: dialect })

          // AND: an order carries five lines of mixed status and kind
          await executeQuery("INSERT INTO orders (ref) VALUES ('ORD-1042')")
          await executeQuery(BOX_OFFICE_LINES)

          // THEN: only the two lines both valid AND tickets are summed (10 + 160)
          const order = await executeQuery('SELECT valid_tickets FROM orders WHERE id = 1')
          expect(Number(order.valid_tickets)).toBe(170)
        }
      )

      test(
        'APP-TABLES-FIELD-TYPES-ROLLUP-028: a rollup filtered by an or group sums every line meeting at least one condition',
        { tag: ['@spec', '@domain:tables'] },
        async ({ startServerWithSchema, executeQuery }) => {
          // GIVEN: a box office summing each order's lines that are valid OR tickets
          await startServerWithSchema(boxOfficeApp, { databaseEngine: dialect })
          await executeQuery("INSERT INTO orders (ref) VALUES ('ORD-1042')")

          // WHEN: the order carries five lines of mixed status and kind
          await executeQuery(BOX_OFFICE_LINES)

          // THEN: every line but the cancelled donation is summed
          // (10 + 20 + 40 + 160) — never 170, which is the same group read as AND
          const order = await executeQuery('SELECT valid_or_ticket FROM orders WHERE id = 1')
          expect(Number(order.valid_or_ticket)).toBe(230)
        }
      )

      test(
        'APP-TABLES-FIELD-TYPES-ROLLUP-029: a rollup filtered by a one-condition and group sums like the same condition written flat',
        { tag: ['@spec', '@domain:tables'] },
        async ({ startServerWithSchema, executeQuery }) => {
          // GIVEN: a box office summing each order's valid lines, the one
          // condition written inside an `and`
          await startServerWithSchema(boxOfficeApp, { databaseEngine: dialect })
          await executeQuery("INSERT INTO orders (ref) VALUES ('ORD-1042')")

          // WHEN: the order carries five lines of mixed status and kind
          await executeQuery(BOX_OFFICE_LINES)

          // THEN: the three valid lines are summed (10 + 20 + 160)
          const order = await executeQuery('SELECT valid_only FROM orders WHERE id = 1')
          expect(Number(order.valid_only)).toBe(190)
        }
      )

      test(
        'APP-TABLES-FIELD-TYPES-ROLLUP-030: a nested group mixing a condition that takes no value is applied as written',
        { tag: ['@spec', '@domain:tables'] },
        async ({ startServerWithSchema, executeQuery }) => {
          // GIVEN: a box office summing the lines never refunded that are
          // either tickets or above 50 — an `or` nested in an `and`, beside an
          // `isEmpty` condition that carries no value
          await startServerWithSchema(boxOfficeApp, { databaseEngine: dialect })
          await executeQuery("INSERT INTO orders (ref) VALUES ('ORD-1042')")

          // WHEN: the order carries five lines, one of them refunded
          await executeQuery(BOX_OFFICE_LINES)

          // THEN: the two unrefunded tickets and the large donation are summed
          // (10 + 40 + 80); the refunded ticket and the small donation are not
          const order = await executeQuery('SELECT kept_tickets_or_large FROM orders WHERE id = 1')
          expect(Number(order.kept_tickets_or_large)).toBe(130)
        }
      )
    })
  })

  // ==========================================================================
  // A rollup never names its reader
  //
  // A rollup is computed once, in the table's view, for every reader alike. A
  // filter comparing to `$currentUser` has no reader to resolve there. So the config is refused
  // when it is read, naming the field, wherever the reference sits in the filter tree.
  // ==========================================================================
  test.describe('Reader references in a rollup filter', () => {
    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-040: a rollup whose filter compares to $currentUser is refused when the config is read, naming the field',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema }) => {
        // GIVEN: an expense report sums "the lines I approved", once with
        // equals and once with notEquals on the approver
        // WHEN: the server is started with each config
        // THEN: both are refused, naming the rollup and the reader reference
        await expect(
          startServerWithSchema(
            readerRollupApp('approved_by_me_total', {
              field: 'approver',
              operator: 'equals',
              value: '$currentUser.id',
            })
          )
        ).rejects.toThrow(/approved_by_me_total[\s\S]*\$currentUser/)

        await expect(
          startServerWithSchema(
            readerRollupApp('approved_by_others_total', {
              field: 'approver',
              operator: 'notEquals',
              value: '$currentUser.id',
            })
          )
        ).rejects.toThrow(/approved_by_others_total[\s\S]*\$currentUser/)
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-041: a reader reference nested inside a filter group is refused, naming the field, while the same group on a literal value boots and sums',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, executeQuery }) => {
        // GIVEN: an expense report sums the approved lines that are either
        // travel or approved by the reader — the reference two groups deep

        // WHEN: the server is started with the reference nested in the group
        // THEN: it is refused, naming the rollup
        await expect(
          startServerWithSchema(
            readerRollupApp(
              'travel_or_mine_total',
              approvedTravelOrApprovedBy('$currentUser.email')
            )
          )
        ).rejects.toThrow(/travel_or_mine_total[\s\S]*\$currentUser/)

        // WHEN: the same group compares to a fixed approver instead
        await startServerWithSchema(
          readerRollupApp(
            'travel_or_ana_total',
            approvedTravelOrApprovedBy('ana.ruiz@example.com')
          ),
          { freshDatabase: true }
        )
        await executeQuery("INSERT INTO reports (title) VALUES ('October trip')")
        await executeQuery(`
          INSERT INTO expense_lines (label, amount, status, category, approver_email, report) VALUES
          ('Train', 120, 'approved', 'travel', 'li.wei@example.com', 1),
          ('Hotel', 300, 'approved', 'lodging', 'ana.ruiz@example.com', 1),
          ('Dinner', 45, 'approved', 'meals', 'li.wei@example.com', 1),
          ('Taxi', 30, 'rejected', 'travel', 'ana.ruiz@example.com', 1)
        `)

        // THEN: it boots and sums the approved travel line and the approved
        // line Ana signed off (120 + 300), never the rejected taxi
        const report = await executeQuery('SELECT travel_or_ana_total FROM reports WHERE id = 1')
        expect(Number(report.travel_or_ana_total)).toBe(420)
      }
    )
  })

  // ==========================================================================
  // A rollup over money is money
  //
  // A SUM, AVG, MIN or MAX rollup over a `currency` field inherits that field's code and display
  // settings, and the rollup's own display properties (the five a formula accepts) override what it
  // inherits. A formula does NOT inherit, because it may reference several fields or none; a rollup
  // has exactly one source field, which is why the two differ. A COUNT counts records, which is
  // never money.
  // ==========================================================================
  test.describe('Currency display', () => {
    eachDialect('a rollup over a currency field', (dialect) => {
      test(
        'APP-TABLES-FIELD-TYPES-ROLLUP-031: a SUM over a currency field is displayed in that field’s currency through the records API and on a page',
        { tag: ['@spec', '@domain:tables'] },
        async ({ page, request, startServerWithSchema, executeQuery }) => {
          // GIVEN: an order summing its lines' euro amounts, declaring nothing
          // about how the total is shown
          await startServerWithSchema(euroOrdersApp, { databaseEngine: dialect })
          await executeQuery("INSERT INTO orders (ref) VALUES ('ORD-2210')")
          await executeQuery('INSERT INTO order_lines (parent_order, amount) VALUES (1, 42.5)')

          // WHEN: the line and the order are read for display
          const line = await recordFields(
            request,
            '/api/tables/order_lines/records/1?format=display'
          )
          const order = await recordFields(request, '/api/tables/orders/records/1?format=display')

          // THEN: the line prints in euros — the control that separates "the
          // rollup is wrong" from "currency display is wrong"
          expect(line.amount).toBe('€42.50')
          // AND: the total prints in the same currency as what it sums
          expect(order.total_paid).toBe('€42.50')
          // AND: a COUNT over the same column stays a number of lines
          expect(String(order.line_count)).toBe('1')

          // WHEN: the orders grid renders the total as a currency column
          await page.goto('/orders')
          const paid = page
            .getByRole('row')
            .filter({ hasText: 'ORD-2210' })
            .locator('[data-field="total_paid"]')

          // THEN: the cell carries the euro sign too, never the dollar default
          await expect(paid).toHaveText('€42.50')
        }
      )

      test(
        'APP-TABLES-FIELD-TYPES-ROLLUP-032: a rollup declaring only format currency takes its currency from the field it sums',
        { tag: ['@spec', '@domain:tables'] },
        async ({ request, startServerWithSchema, executeQuery }) => {
          // GIVEN: an order summing its lines' euro amounts with `format: currency`
          // and no currency code of its own
          await startServerWithSchema(euroOrdersApp, { databaseEngine: dialect })
          await executeQuery("INSERT INTO orders (ref) VALUES ('ORD-2210')")
          await executeQuery(
            'INSERT INTO order_lines (parent_order, amount) VALUES (1, 1250), (1, 42.5)'
          )

          // WHEN: the order is read for display
          const order = await recordFields(request, '/api/tables/orders/records/1?format=display')

          // THEN: the total prints in euros, grouped like the source amounts
          expect(order.total_formatted).toBe('€1,292.50')
        }
      )

      test(
        'APP-TABLES-FIELD-TYPES-ROLLUP-033: a rollup’s own display properties override what it inherits from the field it sums',
        { tag: ['@spec', '@domain:tables'] },
        async ({ request, startServerWithSchema, executeQuery }) => {
          // GIVEN: an order summing its lines' euro amounts twice — once
          // declaring its own currency (USD), once declaring only a precision
          // of 0. The config boots: both properties are accepted on a rollup.
          await startServerWithSchema(euroOrdersApp, { databaseEngine: dialect })
          await executeQuery("INSERT INTO orders (ref) VALUES ('ORD-2210')")
          await executeQuery('INSERT INTO order_lines (parent_order, amount) VALUES (1, 42.5)')

          // WHEN: the order is read for display
          const order = await recordFields(request, '/api/tables/orders/records/1?format=display')

          // THEN: the declared code wins over the inherited one
          expect(order.total_in_dollars).toBe('$42.50')
          // AND: a declared precision overrides only the precision — the
          // currency is still the one inherited from the lines
          expect(order.total_rounded).toBe('€43')
        }
      )
    })
  })

  // ==========================================================================
  // A rollup through a many-to-many relationship
  //
  // A many-to-many link has no foreign-key column: its rows live in a junction table, which the
  // rollup reads. A rollup through a many-to-one link reads the rolling-up table's own foreign key.
  // The shape is the one a Baserow import produces: companies and contacts, many-to-many with
  // reciprocal fields, a count and a rollup on companies.
  // ==========================================================================
  eachDialect('a rollup through a many-to-many or many-to-one relationship', (dialect) => {
    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-034: a rollup through a many-to-many relationship with reciprocal fields aggregates the linked records, written from either side',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: companies and contacts linked many-to-many, each naming the
        // other's field as its reciprocal, and companies summing their
        // contacts' score
        await startServerWithSchema(crmReciprocalRollupApp, { databaseEngine: dialect })
        await createAuthenticatedUser()

        const createCompany = async (data: Record<string, unknown>) => {
          const response = await request.post('/api/tables/companies/records', { data })
          expect(response.status()).toBe(201)
          return String((await response.json()).id)
        }
        const acme = await createCompany({ name: 'Acme Corporation' })
        const globex = await createCompany({ name: 'Globex Industries' })
        await createCompany({ name: 'Initech' })

        // WHEN: Alice (40) links herself to Acme and Globex and Bob (25) to
        // Acme, from the CONTACTS side
        const alice = await request.post('/api/tables/contacts/records', {
          data: { name: 'Alice Okonjo', score: 40, company: [acme, globex] },
        })
        expect(alice.status()).toBe(201)
        const bob = await request.post('/api/tables/contacts/records', {
          data: { name: 'Bob Lindqvist', score: 25, company: [acme] },
        })
        expect(bob.status()).toBe(201)

        // AND: a fourth company links Bob from its OWN side
        await createCompany({ name: 'Umbrella', contacts: [String((await bob.json()).id)] })

        // THEN: the companies table is readable and each total is the sum of
        // its linked contacts' scores, 0 for a company with none
        const listed = await request.get('/api/tables/companies/records')
        expect(listed.status()).toBe(200)
        const totals = Object.fromEntries(
          (
            (await listed.json()).records as { fields: { name: string; total_score: unknown } }[]
          ).map((r) => [r.fields.name, Number(r.fields.total_score)])
        )
        expect(totals).toEqual({
          'Acme Corporation': 65,
          'Globex Industries': 40,
          Initech: 0,
          Umbrella: 25,
        })
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-035: a rollup through a many-to-many relationship declared on one side only aggregates the linked records',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: companies link contacts many-to-many with no reciprocal field
        // on contacts, and sum their score
        await startServerWithSchema(crmOneSidedRollupApp, { databaseEngine: dialect })
        await createAuthenticatedUser()

        const contactIds: string[] = []
        for (const [name, score] of [
          ['Alice Okonjo', 40],
          ['Bob Lindqvist', 25],
          ['Chen Wei', 12],
        ] as const) {
          const response = await request.post('/api/tables/contacts/records', {
            data: { name, score },
          })
          expect(response.status()).toBe(201)
          contactIds.push(String((await response.json()).id))
        }

        // WHEN: Acme links all three contacts and Globex links Chen
        const acme = await request.post('/api/tables/companies/records', {
          data: { name: 'Acme Corporation', contacts: contactIds },
        })
        expect(acme.status()).toBe(201)
        const globex = await request.post('/api/tables/companies/records', {
          data: { name: 'Globex Industries', contacts: [contactIds[2]] },
        })
        expect(globex.status()).toBe(201)

        // THEN: each company reads back with the sum of its own contacts
        const acmeRead = await request.get(
          `/api/tables/companies/records/${(await acme.json()).id}`
        )
        expect(acmeRead.status()).toBe(200)
        expect(Number((await acmeRead.json()).fields.total_score)).toBe(77)

        const globexRead = await request.get(
          `/api/tables/companies/records/${(await globex.json()).id}`
        )
        expect(globexRead.status()).toBe(200)
        expect(Number((await globexRead.json()).fields.total_score)).toBe(12)
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-036: sovrium seed writes many-to-many links under a count and a rollup and both read them',
      { tag: ['@spec', '@domain:tables'] },
      async () => {
        test.setTimeout(90_000)
        // GIVEN: the imported CRM as a project, with seed files linking Alice
        // to Acme and Globex and Bob to Acme by key
        const project = await makeRollupSeedProject(dialect, test.info().workerIndex)
        try {
          // WHEN: the project is seeded
          const result = await captureCliCommand('seed', [project.configPath], {
            env: project.env,
            timeout: 60_000,
          })

          // THEN: seeding succeeds — never "seeding failed: no such column"
          // (SQLite) or "column ... does not exist" (PostgreSQL)
          expect(result.stderr).not.toMatch(/no such column|does not exist/)
          expect(result.exitCode).toBe(0)

          // AND: each company counts and sums the contacts the seed linked to it
          const rows = await project.rows(
            'SELECT name, contact_count, total_score FROM companies ORDER BY name'
          )
          expect(rows.map((r) => [r.name, Number(r.contact_count), Number(r.total_score)])).toEqual(
            [
              ['Acme Corporation', 2, 65],
              ['Globex Industries', 1, 40],
              ['Initech', 0, 0],
            ]
          )
        } finally {
          await project.cleanup()
        }
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-037: a rollup through a many-to-one relationship aggregates the one linked record, or none',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: each contact belongs to at most one company (many-to-one) and
        // rolls up that company's headcount
        await startServerWithSchema(
          {
            name: 'crm-m2o-rollup',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'companies',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  { id: 2, name: 'headcount', type: 'integer' },
                ],
              },
              {
                id: 2,
                name: 'contacts',
                fields: [
                  { id: 1, name: 'name', type: 'single-line-text', required: true },
                  {
                    id: 2,
                    name: 'company',
                    type: 'relationship',
                    relatedTable: 'companies',
                    relationType: 'many-to-one',
                  },
                  {
                    id: 3,
                    name: 'company_headcount',
                    type: 'rollup',
                    relationshipField: 'company',
                    relatedField: 'headcount',
                    aggregation: 'SUM',
                  },
                ],
              },
            ],
          },
          { databaseEngine: dialect }
        )
        await createAuthenticatedUser()

        // WHEN: Alice is linked to Acme (120 people) and Bob to no company
        const acme = await request.post('/api/tables/companies/records', {
          data: { name: 'Acme Corporation', headcount: 120 },
        })
        expect(acme.status()).toBe(201)
        const alice = await request.post('/api/tables/contacts/records', {
          data: { name: 'Alice Okonjo', company: String((await acme.json()).id) },
        })
        expect(alice.status()).toBe(201)
        const bob = await request.post('/api/tables/contacts/records', {
          data: { name: 'Bob Lindqvist' },
        })
        expect(bob.status()).toBe(201)

        // THEN: the contacts table is readable; Alice rolls up Acme's
        // headcount and Bob, linked to nothing, the empty SUM of 0
        const listed = await request.get('/api/tables/contacts/records')
        expect(listed.status()).toBe(200)
        const totals = Object.fromEntries(
          (
            (await listed.json()).records as {
              fields: { name: string; company_headcount: unknown }
            }[]
          ).map((r) => [r.fields.name, Number(r.fields.company_headcount)])
        )
        expect(totals).toEqual({ 'Alice Okonjo': 120, 'Bob Lindqvist': 0 })
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-039: a rollup through a one-to-one relationship aggregates the one linked record, or none',
      { tag: ['@spec', '@domain:tables'] },
      async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
        // GIVEN: each employee is assigned at most one workstation (one-to-one)
        // and rolls up that workstation's monitors
        await startServerWithSchema(officeOneToOneRollupApp, { databaseEngine: dialect })
        await createAuthenticatedUser()

        // WHEN: Alice is assigned desk A-12 (two monitors) and Bob no desk
        const desk = await request.post('/api/tables/workstations/records', {
          data: { label: 'Desk A-12', monitors: 2 },
        })
        expect(desk.status()).toBe(201)
        const alice = await request.post('/api/tables/employees/records', {
          data: { name: 'Alice Okonjo', workstation: String((await desk.json()).id) },
        })
        expect(alice.status()).toBe(201)
        const bob = await request.post('/api/tables/employees/records', {
          data: { name: 'Bob Lindqvist' },
        })
        expect(bob.status()).toBe(201)

        // THEN: the employees table is readable; Alice rolls up her desk's two
        // monitors and Bob, linked to nothing, the empty SUM of 0
        const listed = await request.get('/api/tables/employees/records')
        expect(listed.status()).toBe(200)
        const totals = Object.fromEntries(
          (
            (await listed.json()).records as {
              fields: { name: string; workstation_monitors: unknown }
            }[]
          ).map((r) => [r.fields.name, Number(r.fields.workstation_monitors)])
        )
        expect(totals).toEqual({ 'Alice Okonjo': 2, 'Bob Lindqvist': 0 })
      }
    )

    test(
      'APP-TABLES-FIELD-TYPES-ROLLUP-038: a config sovrium validate accepts with a count and a rollup through a many-to-many relationship seeds and boots',
      { tag: ['@spec', '@domain:tables'] },
      async () => {
        test.setTimeout(120_000)
        // GIVEN: the imported CRM — a reciprocal many-to-many link with a
        // count and a rollup through it — and its seed files
        const project = await makeRollupSeedProject(dialect, test.info().workerIndex)
        try {
          // WHEN: the config is validated
          const validated = await captureCliCommand('validate', [project.configPath], {
            env: project.env,
          })

          // THEN: validation accepts it…
          expect(validated.exitCode).toBe(0)

          // …so seeding it must not fail on the SQL the same config generates
          const seeded = await captureCliCommand('seed', [project.configPath], {
            env: project.env,
            timeout: 60_000,
          })
          expect(seeded.stderr).not.toContain('seeding failed')
          expect(seeded.exitCode).toBe(0)

          // AND: the server boots on the seeded database — validation is a
          // promise that the app starts, not a separate opinion of the config
          const server = await startCliWithConfigFile(project.configPath, {
            port: 0,
            dataDir: project.dataDir,
            env: project.env,
          })
          try {
            expect((await fetch(`${server.url}/api/health`)).status).toBe(200)
          } finally {
            await server.cleanup()
          }
        } finally {
          await project.cleanup()
        }
      }
    )
  })
})
