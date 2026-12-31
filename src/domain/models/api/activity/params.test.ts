/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { activityIdParamSchema, activityQuerySchema } from './params'

describe('Activity Path Parameter Schemas', () => {
  test('activityIdParamSchema accepts valid activity ID', () => {
    const result = decodeSafe(activityIdParamSchema)({ activityId: 'act_1' })
    expect(result.success).toBe(true)
  })
})

describe('Activity Query Parameter Schemas', () => {
  test('activityQuerySchema accepts valid action filter', () => {
    const result = decodeSafe(activityQuerySchema)({ action: 'create' })
    expect(result.success).toBe(true)
  })

  test('activityQuerySchema accepts the filters the list reads', () => {
    const result = decodeSafe(activityQuerySchema)({
      tableName: 'orders',
      action: 'permanent_delete',
      userId: 'u1',
      startDate: '2026-01-01T00:00:00Z',
    })
    expect(result.success).toBe(true)
  })

  test('activityQuerySchema accepts the share and unshare filters', () => {
    for (const action of ['share', 'unshare']) {
      expect(decodeSafe(activityQuerySchema)({ action }).success).toBe(true)
    }
  })

  test('activityQuerySchema rejects invalid action', () => {
    const result = decodeSafe(activityQuerySchema)({ action: 'archive' })
    expect(result.success).toBe(false)
  })
})
