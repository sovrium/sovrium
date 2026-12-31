/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow, decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  cancelRunResponseSchema,
  listAutomationsResponseSchema,
  listRunsByNameResponseSchema,
  listRunsResponseSchema,
  replayRunAcceptedResponseSchema,
  resolveApprovalResponseSchema,
} from './runs'

/** The route's literal body must leave the decode byte for byte. */
const expectUnchanged = (schema: Parameters<typeof decodeOrThrow>[0], body: unknown) =>
  expect(JSON.stringify(decodeOrThrow(schema)(body))).toBe(JSON.stringify(body))

const run = {
  id: 'run-not-a-uuid',
  automationName: 'welcome-mail',
  status: 'an-older-engine-status',
  triggerType: 'webhook',
  triggerName: 'webhook',
  triggerData: { body: { name: 'Ada' } },
  startedAt: '2026-10-30 09:15:00+00',
  completedAt: null,
  durationMs: null,
  attempt: 1,
}

const tail = { error: null, valuesErasedAt: null, resumeAt: null }

describe('listAutomationsResponseSchema', () => {
  test('keeps the secret-free trigger whole, nested values included', () => {
    const trigger = { type: 'cron', schedule: '0 8 * * *', nextRunAt: '2026-10-31T08:00:00.000Z' }
    expectUnchanged(listAutomationsResponseSchema, [
      { name: 'digest', enabled: true, trigger, triggers: [trigger] },
    ])
  })
})

describe('listRunsResponseSchema', () => {
  test('keeps a row one older engine wrote, and the key order of the page', () => {
    expectUnchanged(listRunsResponseSchema, {
      runs: [{ ...run, ...tail }],
      pagination: { page: 2, pageSize: 20, total: 21, totalPages: 2 },
    })
  })

  test('keeps the mark of a run a received email started', () => {
    expectUnchanged(listRunsResponseSchema, {
      runs: [
        {
          id: 'run-mail-1',
          automationName: 'support-inbox',
          status: 'completed',
          triggerType: 'email',
          triggerName: 'email',
          origin: { kind: 'mail', rootRunId: 'run-mail-1' },
          triggerData: { subject: 'Delivery of the oak table' },
          startedAt: '2026-11-16 09:12:00+00',
          completedAt: null,
          durationMs: null,
          attempt: 1,
          ...tail,
        },
      ],
    })
  })

  test('has no pagination unless the request sent pageSize', () => {
    expectUnchanged(listRunsResponseSchema, { runs: [] })
  })
})

describe('listRunsByNameResponseSchema', () => {
  test('keeps the attempts, whatever they recorded, and the steps', () => {
    expectUnchanged(listRunsByNameResponseSchema, [
      {
        ...run,
        attempts: [{ attemptNumber: 1, timestamp: '2026-10-30T09:15:00.000Z', delayMs: 200 }],
        ...tail,
        steps: [
          {
            name: 'send',
            type: '',
            status: 'completed',
            startedAt: '2026-10-30T09:15:00.000Z',
            completedAt: '2026-10-30T09:15:01.000Z',
            durationMs: 1000,
            output: null,
            error: null,
          },
        ],
      },
    ])
  })
})

describe('run control answers', () => {
  test('cancel answers the id and the status, and no timestamp', () => {
    expectUnchanged(cancelRunResponseSchema, { id: 'run-1', status: 'cancelled' })
  })

  test('a replay by id answers both names of the new run', () => {
    expectUnchanged(replayRunAcceptedResponseSchema, {
      id: 'run-2',
      runId: 'run-2',
      status: 'accepted',
    })
  })
})

describe('resolveApprovalResponseSchema', () => {
  const body = { success: true, runId: 'run-1', approvalId: 'approval-1', status: 'rejected' }

  test('answers the decision', () => {
    const decoded = decodeSafe(resolveApprovalResponseSchema)(body)
    expect(decoded.success && JSON.stringify(decoded.data)).toBe(JSON.stringify(body))
  })

  test('answers a decision, or an answer counted toward a quorum, and nothing else', () => {
    const pending = { ...body, status: 'pending' }
    expect(decodeSafe(resolveApprovalResponseSchema)(pending).success).toBe(true)
    const waiting = { ...body, status: 'waiting' }
    expect(decodeSafe(resolveApprovalResponseSchema)(waiting).success).toBe(false)
  })
})
