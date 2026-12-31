/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { recordApprovalsResponseSchema, tableApprovalsResponseSchema } from './approvals'

const decode = Schema.decodeUnknownSync(recordApprovalsResponseSchema)

describe('recordApprovalsResponseSchema', () => {
  test('decodes a pending request and a decided one', () => {
    const result = decode({
      approvals: [
        {
          id: 'apr_2',
          automation: 'contract-review',
          status: 'pending',
          locked: true,
          message: 'Please review the Northwind contract',
          requestedAt: '2026-11-11T09:00:00.000Z',
        },
        {
          id: 'apr_1',
          automation: 'contract-review',
          status: 'approved',
          locked: false,
          message: 'Please review the draft',
          requestedAt: '2026-11-10T09:00:00.000Z',
          decidedAt: '2026-11-10T10:00:00.000Z',
          decidedBy: 'Dana Legal',
        },
      ],
    })
    expect(result.approvals[1]?.decidedBy).toBe('Dana Legal')
  })

  test('refuses a status the engine never writes', () => {
    expect(() =>
      decode({
        approvals: [
          {
            id: 'apr_3',
            automation: 'contract-review',
            status: 'waiting',
            locked: false,
            message: 'x',
            requestedAt: '2026-11-11T09:00:00.000Z',
          },
        ],
      })
    ).toThrow()
  })
})

describe('tableApprovalsResponseSchema', () => {
  const decodeTable = Schema.decodeUnknownSync(tableApprovalsResponseSchema)

  test('decodes a pending request naming two tables', () => {
    const result = decodeTable({
      approvals: [
        {
          id: 'apr_9',
          automation: 'budget-review',
          status: 'pending',
          locked: true,
          tables: ['budget_lines', 'budget_totals'],
          message: 'Please approve the 2027 budget',
          requestedAt: '2026-11-12T09:00:00.000Z',
        },
      ],
    })
    expect(result.approvals[0]?.tables).toEqual(['budget_lines', 'budget_totals'])
  })

  test('refuses a request without the tables it names', () => {
    expect(() =>
      decodeTable({
        approvals: [
          {
            id: 'apr_9',
            automation: 'budget-review',
            status: 'pending',
            locked: true,
            message: 'Please approve the 2027 budget',
            requestedAt: '2026-11-12T09:00:00.000Z',
          },
        ],
      })
    ).toThrow()
  })
})
