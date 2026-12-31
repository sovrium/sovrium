/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { accountExportAiFactSchema, accountExportAiMemberUsageSchema } from './ai-memory-sections'

describe('account export AI memory sections', () => {
  test('a fact names its namespace, its agent and when it was learned', () => {
    const fact = decodeOrThrow(accountExportAiFactSchema)({
      id: 'fact_1',
      namespace: 'sales',
      agentName: 'quote-assistant',
      fact: 'Prefers quotes in euros',
      learnedAt: '2026-05-16T09:30:00Z',
    })
    expect(fact.agentName).toBe('quote-assistant')
  })

  test('a period of spending names its agent, when it began and the tokens spent', () => {
    const usage = decodeOrThrow(accountExportAiMemberUsageSchema)({
      agentName: 'kit-assistant',
      periodStart: '2026-11-01T00:00:00.000Z',
      tokens: 1242,
    })
    expect(usage.tokens).toBe(1242)
  })

  test('a period without its tokens is refused', () => {
    expect(() =>
      decodeOrThrow(accountExportAiMemberUsageSchema)({
        agentName: 'kit-assistant',
        periodStart: '2026-11-01T00:00:00.000Z',
      })
    ).toThrow()
  })
})
