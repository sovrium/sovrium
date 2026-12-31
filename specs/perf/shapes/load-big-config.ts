/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A config as large as the largest business apps built with Sovrium: 60
 * tables of 24 fields (1,440 fields, with links, lookups, counts and
 * formulas), 80 pages and 160 automations whose step is a small code step.
 * Synthetic: every name is generic. Used by `load-boot` to time a boot and a
 * restart, not to read data.
 */

import { range } from './seed'

export const BIG_TABLES = 60
export const BIG_PAGES = 80
export const BIG_AUTOMATIONS = 160

const tableName = (i: number) => `module_${i + 1}`

const tableOf = (i: number) => {
  const linked = i > 0
  return {
    id: i + 1,
    name: tableName(i),
    fields: [
      { id: 1, name: 'name', type: 'single-line-text' as const },
      {
        id: 2,
        name: 'status',
        type: 'single-select' as const,
        options: ['open', 'closed', 'waiting'],
      },
      { id: 3, name: 'amount', type: 'decimal' as const },
      { id: 4, name: 'quantity', type: 'integer' as const },
      { id: 5, name: 'due_on', type: 'date' as const },
      { id: 6, name: 'done', type: 'checkbox' as const },
      { id: 7, name: 'notes', type: 'long-text' as const },
      ...range(10).map((k) => ({
        id: 8 + k,
        name: `text_${k + 1}`,
        type: 'single-line-text' as const,
      })),
      {
        id: 18,
        name: 'total',
        type: 'formula' as const,
        formula: 'amount * quantity',
        resultType: 'decimal' as const,
      },
      {
        id: 19,
        name: 'is_late',
        type: 'formula' as const,
        formula: "CASE WHEN done THEN 'no' ELSE 'yes' END",
        resultType: 'string' as const,
      },
      {
        id: 20,
        name: 'label',
        type: 'formula' as const,
        formula: "name || ' (' || status || ')'",
        resultType: 'string' as const,
      },
      ...(linked
        ? [
            {
              id: 21,
              name: 'parent',
              type: 'relationship' as const,
              relatedTable: tableName(i - 1),
              relationType: 'many-to-one' as const,
            },
            {
              id: 22,
              name: 'parent_name',
              type: 'lookup' as const,
              relationshipField: 'parent',
              relatedField: 'name',
            },
            {
              id: 23,
              name: 'parent_status',
              type: 'lookup' as const,
              relationshipField: 'parent',
              relatedField: 'status',
            },
            {
              id: 24,
              name: 'parent_amount',
              type: 'lookup' as const,
              relationshipField: 'parent',
              relatedField: 'amount',
            },
          ]
        : [
            { id: 21, name: 'code', type: 'single-line-text' as const },
            { id: 22, name: 'owner', type: 'email' as const },
            { id: 23, name: 'score', type: 'integer' as const },
            { id: 24, name: 'region', type: 'single-line-text' as const },
          ]),
    ],
    permissions: {
      read: 'authenticated' as const,
      create: 'authenticated' as const,
      update: 'authenticated' as const,
    },
  }
}

const pageOf = (i: number) => {
  const table = tableName(i % BIG_TABLES)
  return {
    id: `page-${i + 1}`,
    name: `page-${i + 1}`,
    path: `/page-${i + 1}`,
    meta: { lang: 'en-US', title: `Page ${i + 1}`, description: `Page ${i + 1}` },
    components: [
      { type: 'text' as const, element: 'h1' as const, content: `Page ${i + 1}` },
      ...range(12).map((k) => ({
        type: 'text' as const,
        element: 'p' as const,
        content: `Paragraph ${k + 1} of page ${i + 1}.`,
      })),
      {
        type: 'kpi' as const,
        label: 'Count',
        dataSource: { table },
        kpiAggregate: { function: 'count' as const },
        kpiFormat: { type: 'number' as const },
      },
      {
        type: 'kpi' as const,
        label: 'Amount',
        dataSource: { table },
        kpiAggregate: { function: 'sum' as const, field: 'amount' },
        kpiFormat: { type: 'number' as const },
      },
      {
        type: 'table' as const,
        props: { id: `grid-${i + 1}` },
        dataSource: { table },
        columns: [
          { field: 'name' },
          { field: 'status' },
          { field: 'amount' },
          { field: 'total' },
          { field: 'label' },
        ],
      },
    ],
  }
}

const automationOf = (i: number) => ({
  name: `step-${i + 1}`,
  trigger: { type: 'manual' as const },
  actions: [
    {
      name: 'compute',
      type: 'code' as const,
      operator: 'runTypescript' as const,
      props: {
        code: [
          'async function execute(context: CodeContext) {',
          `  const items: number[] = [${i}, ${i + 1}, ${i + 2}]`,
          '  const total = items.reduce((sum, value) => sum + value, 0)',
          '  return { total }',
          '}',
        ].join('\n'),
      },
    },
  ],
})

export const bigConfigApp = {
  name: 'perf-load-big-config',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: range(BIG_TABLES).map(tableOf),
  pages: range(BIG_PAGES).map(pageOf),
  automations: range(BIG_AUTOMATIONS).map(automationOf),
}

/** The same config without its code steps, to tell their share of the boot. */
export const bigConfigWithoutCode = {
  ...bigConfigApp,
  name: 'perf-load-big-config-nocode',
  automations: [],
}
