/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { isBatchableReadPath } from './batch-read-paths'

describe('isBatchableReadPath', () => {
  test.each([
    '/api/tables/deals/records',
    '/api/tables/deals/records/42',
    '/api/tables/deals/aggregate',
    '/api/tables/deals/views/won-deals/records',
    '/api/tables/7/records',
    '/api/tables/orders/records/1043/comments/count',
  ])('accepts the read route %s', (path) => {
    expect(isBatchableReadPath(path)).toBe(true)
  })

  test.each([
    '/api/tables',
    '/api/tables/deals',
    '/api/tables/deals/export',
    '/api/tables/deals/trash',
    '/api/tables/deals/records/42/history',
    '/api/tables/orders/records/1043/comments',
    '/api/tables/orders/records/1043/comments/mentionable',
    '/api/tables/orders/records/1043/comments/count/extra',
    '/api/tables/deals/records?limit=5',
    '/api/tables/../admin/records',
    '/api/tables/deals%2Fx/records',
    '/api/tables/deals/records\n',
    '/api/admin/automations',
    '/api/reads',
    'api/tables/deals/records',
    'https://elsewhere.example/api/tables/deals/records',
  ])('refuses %s, which is not a batchable read route', (path) => {
    expect(isBatchableReadPath(path)).toBe(false)
  })
})
