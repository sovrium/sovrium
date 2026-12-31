/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  activityFeedEntrySchema,
  activityLogDetailSchema,
  activityLogSchema,
  activityLogUserSchema,
  activityPaginationSchema,
  getActivityLogResponseSchema,
  listActivityLogsResponseSchema,
} from './activity'

const validUser = { id: 'u1', name: 'Alice', email: 'alice@example.com' }

const validActivity = {
  id: 'act_1',
  createdAt: '2025-01-15T10:30:00Z',
  action: 'create' as const,
  tableName: 'tasks',
  recordId: 'rec_1',
  user: validUser,
}

describe('activityLogUserSchema', () => {
  test('accepts valid user', () => {
    expect(decodeSafe(activityLogUserSchema)(validUser).success).toBe(true)
  })

  test('rejects missing fields', () => {
    expect(decodeSafe(activityLogUserSchema)({ id: 'u1' }).success).toBe(false)
  })

  test('accepts a user named without her email, as a non-admin reader sees another actor', () => {
    expect(decodeSafe(activityLogUserSchema)({ id: 'u1', name: 'Alice' }).success).toBe(true)
  })
})

describe('activityLogSchema', () => {
  test('accepts valid activity log entry', () => {
    expect(decodeSafe(activityLogSchema)(validActivity).success).toBe(true)
  })

  test('accepts null user for system activities', () => {
    const result = decodeSafe(activityLogSchema)({ ...validActivity, user: null })
    expect(result.success).toBe(true)
  })

  test('accepts optional userId', () => {
    const result = decodeSafe(activityLogSchema)({ ...validActivity, userId: 'u1' })
    expect(result.success).toBe(true)
  })

  test('rejects a numeric recordId: a record id reads as a string', () => {
    const result = decodeSafe(activityLogSchema)({ ...validActivity, recordId: 42 })
    expect(result.success).toBe(false)
  })

  test('rejects invalid action', () => {
    const result = decodeSafe(activityLogSchema)({ ...validActivity, action: 'archive' })
    expect(result.success).toBe(false)
  })

  test('accepts all valid actions', () => {
    for (const action of [
      'create',
      'update',
      'delete',
      'restore',
      'permanent_delete',
      'share',
      'unshare',
    ]) {
      expect(decodeSafe(activityLogSchema)({ ...validActivity, action }).success).toBe(true)
    }
  })
})

/** The stored row, in the order the read spreads it. */
const validDetail = {
  id: 'act_1',
  userId: 'u1',
  action: 'update',
  tableName: 'tasks',
  recordId: 'rec_1',
  changes: { name: 'New Name' },
  createdAt: '2025-01-15T10:30:00.000Z',
  user: validUser,
}

/** The route's literal body must leave the decode byte for byte. */
const expectUnchanged = (schema: Parameters<typeof decodeSafe>[0], body: unknown) => {
  const decoded = decodeSafe(schema)(body)
  expect(decoded.success && JSON.stringify(decoded.data)).toBe(JSON.stringify(body))
}

describe('activityLogDetailSchema', () => {
  test('keeps the stored row in its own key order', () => {
    expectUnchanged(activityLogDetailSchema, validDetail)
  })

  test('accepts null changes', () => {
    expectUnchanged(activityLogDetailSchema, { ...validDetail, changes: null })
  })

  test('reads a row whose author is gone, with empty identifiers', () => {
    expectUnchanged(activityLogDetailSchema, {
      ...validDetail,
      userId: '',
      user: { id: '', name: '', email: '' },
    })
  })
})

describe('activityFeedEntrySchema', () => {
  test('keeps an approval decision, the email included or left out', () => {
    const decision = {
      action: 'approval.approved',
      approvalId: 'appr-1',
      agentName: 'support',
      actor: { id: 'u1', name: 'Alice', email: 'alice@example.com' },
      id: 'entry-1',
      createdAt: '2025-01-15T10:30:00.000Z',
    }
    expectUnchanged(activityFeedEntrySchema, decision)
    expectUnchanged(activityFeedEntrySchema, { ...decision, actor: { id: 'u1', name: 'Alice' } })
  })

  test('keeps a decision whose author has no account any more', () => {
    expectUnchanged(activityFeedEntrySchema, {
      action: 'approval.rejected',
      approvalId: 'appr-2',
      agentName: 'support',
      actor: null,
      id: 'entry-3',
      createdAt: '2025-01-15T10:30:00.000Z',
    })
  })

  test('keeps an agent action, with or without a target', () => {
    const action = {
      id: 'entry-2',
      action: 'record.update',
      agentName: 'support',
      actor: { type: 'agent', name: 'support' },
      createdAt: '2025-01-15T10:30:00.000Z',
    }
    expectUnchanged(activityFeedEntrySchema, action)
    const { createdAt, ...head } = action
    expectUnchanged(activityFeedEntrySchema, {
      ...head,
      targetTable: 'tasks',
      recordId: '7',
      createdAt,
    })
  })
})

describe('activityPaginationSchema', () => {
  test('accepts valid pagination', () => {
    const result = decodeSafe(activityPaginationSchema)({
      total: 100,
      page: 1,
      pageSize: 20,
      totalPages: 5,
    })
    expect(result.success).toBe(true)
  })
})

describe('Response Schemas', () => {
  test('listActivityLogsResponseSchema accepts valid response', () => {
    const result = decodeSafe(listActivityLogsResponseSchema)({
      activities: [validActivity],
      pagination: { total: 1, page: 1, pageSize: 20, totalPages: 1 },
      entries: [],
    })
    expect(result.success).toBe(true)
  })

  test('listActivityLogsResponseSchema refuses an answer without the agent feed', () => {
    const result = decodeSafe(listActivityLogsResponseSchema)({
      activities: [],
      pagination: { total: 0, page: 1, pageSize: 20, totalPages: 0 },
    })
    expect(result.success).toBe(false)
  })

  test('getActivityLogResponseSchema accepts detail with changes', () => {
    expectUnchanged(getActivityLogResponseSchema, validDetail)
  })
})

describe('activityLogSchema share change set', () => {
  test('carries the recipient, level and end date of a share entry', () => {
    const result = decodeSafe(activityLogSchema)({
      ...validActivity,
      action: 'share',
      changes: {
        recipient: 'bob@example.com',
        recipientKind: 'user',
        level: 'edit',
        expiresAt: '2026-12-31T00:00:00.000Z',
      },
    })
    expect(result.success).toBe(true)
  })

  test('accepts an unshare entry, which has no end date', () => {
    const result = decodeSafe(activityLogSchema)({
      ...validActivity,
      action: 'unshare',
      changes: { recipient: 'reviewers', recipientKind: 'group', level: 'view' },
    })
    expect(result.success).toBe(true)
  })

  test('refuses a level no share can hold', () => {
    const result = decodeSafe(activityLogSchema)({
      ...validActivity,
      action: 'share',
      changes: { recipient: 'bob@example.com', level: 'owner' },
    })
    expect(result.success).toBe(false)
  })
})
