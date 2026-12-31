/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { viewHiddenFieldNotices } from './view-field-notice-service'
import type { App } from '@/domain/models/app'

const directory = (views: readonly object[], auth = true): App =>
  ({
    name: 'harbour-payroll',
    ...(auth && { auth: { strategies: [{ type: 'emailAndPassword' }] } }),
    tables: [
      {
        id: 1,
        name: 'employees',
        fields: [
          { id: 1, name: 'full_name', type: 'single-line-text' },
          { id: 2, name: 'salary', type: 'decimal' },
        ],
        permissions: { read: 'all', fields: [{ field: 'salary', read: ['admin'] }] },
        views,
      },
    ],
  }) as unknown as App

const highEarners = {
  id: 'high_earners',
  name: 'High earners',
  filters: { and: [{ field: 'salary', operator: 'greaterThan', value: 4000 }] },
  sorts: [{ field: 'salary', direction: 'desc' }],
}

describe('viewHiddenFieldNotices', () => {
  test('names each filter and sort on a field a reader of the view may not read', () => {
    const notices = viewHiddenFieldNotices(directory([highEarners]))
    expect(notices).toHaveLength(2)
    expect(notices[0]).toMatch(
      /^View 'high_earners' of table 'employees' filters on 'salary', which visitors and roles .*"member".* may not read: the rows it shows them, and their order, follow that field\.$/
    )
    expect(notices[1]).toContain("View 'high_earners' of table 'employees' sorts by 'salary'")
  })

  test('asks only the readers the view admits', () => {
    const adminsOnly = { ...highEarners, permissions: { read: ['admin'] } }
    expect(viewHiddenFieldNotices(directory([adminsOnly]))).toEqual([])
  })

  test('says nothing for a view over readable fields, or an app without auth', () => {
    const byName = {
      id: 'by_name',
      name: 'By name',
      sorts: [{ field: 'full_name', direction: 'asc' }],
    }
    expect(viewHiddenFieldNotices(directory([byName]))).toEqual([])
    expect(viewHiddenFieldNotices(directory([highEarners], false))).toEqual([])
  })
})
