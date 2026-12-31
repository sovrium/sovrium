/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { aggregateRowRuleNotices } from './aggregate-row-rule-notice-service'
import type { App } from '@/domain/models/app'

type Variant = 'row-rule' | 'no-rule' | 'admin-only'

/** Projects summing, counting and listing their tasks; each member sees only her tasks. */
const projectHoursApp = (variant: Variant, extra: Partial<App> = {}): App =>
  ({
    name: 'project-hours',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    tables: [
      {
        id: 1,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'hours', type: 'decimal' },
          { id: 3, name: 'assignee', type: 'single-line-text' },
          {
            id: 4,
            name: 'project',
            type: 'relationship',
            relatedTable: 'projects',
            relationType: 'many-to-one',
          },
        ],
        permissions: { read: 'authenticated' },
        ...(variant === 'no-rule'
          ? {}
          : {
              rowLevelPermissions: {
                read: { when: { field: 'assignee', operator: 'eq', value: '$currentUser.email' } },
              },
            }),
      },
      {
        id: 2,
        name: 'projects',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' },
          {
            id: 2,
            name: 'tasks',
            type: 'relationship',
            relatedTable: 'tasks',
            relationType: 'one-to-many',
            foreignKey: 'project',
          },
          {
            id: 3,
            name: 'hours_total',
            type: 'rollup',
            relationshipField: 'tasks',
            relatedField: 'hours',
            aggregation: 'SUM',
          },
          { id: 4, name: 'task_count', type: 'count', relationshipField: 'tasks' },
          {
            id: 5,
            name: 'task_titles',
            type: 'lookup',
            relationshipField: 'tasks',
            relatedField: 'title',
          },
        ],
        permissions:
          variant === 'admin-only'
            ? {
                read: 'authenticated',
                fields: [
                  { field: 'name', read: 'authenticated' },
                  { field: 'hours_total', read: ['admin'] },
                  { field: 'task_count', read: ['admin'] },
                ],
              }
            : { read: 'authenticated' },
      },
    ],
    ...extra,
  }) as unknown as App

describe('aggregateRowRuleNotices', () => {
  test('names each rollup and count reading into a table with a row-level read rule', () => {
    expect(aggregateRowRuleNotices(projectHoursApp('row-rule'))).toEqual([
      'Rollup "hours_total" on table "projects" reads every record of table "tasks" it links to, including the records the row-level read rule of "tasks" hides from a reader: everyone who may read "hours_total" reads the value over all of them.',
      'Count "task_count" on table "projects" reads every record of table "tasks" it links to, including the records the row-level read rule of "tasks" hides from a reader: everyone who may read "task_count" reads the value over all of them.',
    ])
  })

  test('names no lookup, and nothing when the related table has no row-level read rule', () => {
    expect(aggregateRowRuleNotices(projectHoursApp('row-rule')).join('\n')).not.toContain(
      'task_titles'
    )
    expect(aggregateRowRuleNotices(projectHoursApp('no-rule'))).toEqual([])
  })

  test('names no field only an administrator may read', () => {
    expect(aggregateRowRuleNotices(projectHoursApp('admin-only'))).toEqual([])
  })

  test('is empty for an app without auth', () => {
    expect(aggregateRowRuleNotices(projectHoursApp('row-rule', { auth: undefined }))).toEqual([])
  })
})
