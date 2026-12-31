/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { accountExportApprovalAnswerSchema } from './approval-sections'

describe('account export approval sections', () => {
  test('an answer names its request, its automation, the choice and when', () => {
    const answer = decodeOrThrow(accountExportApprovalAnswerSchema)({
      requestId: 'b1d2c3e4-0000-4000-8000-000000000001',
      automation: 'committee-sign-off',
      answer: 'approve',
      answeredAt: '2026-11-11T09:12:44.000Z',
    })
    expect(answer.automation).toBe('committee-sign-off')
  })

  test('an answer without its time is refused', () => {
    expect(() =>
      decodeOrThrow(accountExportApprovalAnswerSchema)({
        requestId: 'b1d2c3e4-0000-4000-8000-000000000001',
        automation: 'committee-sign-off',
        answer: 'reject',
      })
    ).toThrow()
  })
})
