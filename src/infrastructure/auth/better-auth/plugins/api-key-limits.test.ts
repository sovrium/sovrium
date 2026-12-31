/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { holdToLimits } from './api-key-limits'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'

const FULL: ApiKeyScopeAnswer = { access: 'full', surfaces: ['api', 'mcp'] }
const NOTE: ApiKeyScopeAnswer = { ...FULL, records: { table: 'notes', ids: ['17'] } }

/** The application's word, counting how often it is asked: each ask is a read. */
const policyAnswering = (stands: boolean) => {
  const asked: unknown[] = []
  return {
    asked,
    keyLimitsStand: async (question: unknown) => {
      asked.push(question)
      return stands
    },
  }
}

describe('holdToLimits', () => {
  test('asks nothing for a key without an organisation or records', async () => {
    const policy = policyAnswering(false)
    const session = { id: 'key-1', userId: 'zoe', apiKeyScope: FULL }
    await holdToLimits(session, policy)
    await holdToLimits({ ...session, apiKeyScope: { ...FULL, automations: ['push'] } }, policy)
    await holdToLimits(undefined, policy)
    expect(policy.asked).toEqual([])
    expect(session).not.toHaveProperty('activeOrganizationId')
  })

  test('asks once for a key limited to records, and lets it go on while they stand', async () => {
    const policy = policyAnswering(true)
    await holdToLimits({ userId: 'zoe', apiKeyScope: NOTE }, policy)
    expect(policy.asked).toEqual([{ ownerId: 'zoe', scope: NOTE }])
  })

  test('refuses a key whose limits stand no more, or cannot be asked about', async () => {
    const session = { userId: 'zoe', apiKeyScope: NOTE }
    await expect(holdToLimits(session, policyAnswering(false))).rejects.toThrow('Invalid API key')
    await expect(holdToLimits(session, undefined)).rejects.toThrow('Invalid API key')
    await expect(holdToLimits({ apiKeyScope: NOTE }, policyAnswering(true))).rejects.toThrow(
      'Invalid API key'
    )
  })

  test('makes a key of an organisation work in it, whichever its owner works in', async () => {
    const session = {
      userId: 'zoe',
      activeOrganizationId: 'org-2',
      apiKeyScope: { ...FULL, organization: 'org-1' },
    }
    await holdToLimits(session, policyAnswering(true))
    expect(session.activeOrganizationId).toBe('org-1')
  })
})
