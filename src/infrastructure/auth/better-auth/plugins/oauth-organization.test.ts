/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { runWithRequestState } from '@better-auth/core/context'
import { describe, expect, test } from 'bun:test'
import { connectionOrganizationOptions } from './oauth-organization'
import type { ProgramApprovalPolicies } from './device-approval'
import type { Auth } from '@/domain/models/app/auth'

const serving = { strategies: [], organizations: {} } as unknown as Auth

const NORTH = { id: 'north', name: 'North', role: 'member' }
const SOUTH = { id: 'south', name: 'South', role: 'owner' }

/** The organisation an authorisation asked again is for, for a person of `hers` working in `working`. */
const askedAgain = (hers: readonly (typeof NORTH)[], working: string | null) =>
  runWithRequestState(new WeakMap(), async () => {
    const policies = {
      approvableOrganizations: () => Promise.resolve(hers),
    } as unknown as ProgramApprovalPolicies
    const options = connectionOrganizationOptions(serving, policies, '/oauth/consent')
    return options.postLogin?.consentReferenceId({
      user: { id: 'u1' },
      session: { activeOrganizationId: working },
    })
  })

describe('the organisation an authorisation asked again is for', () => {
  test('is her only one, wherever she works', async () => {
    expect(await askedAgain([NORTH], null)).toBe('north')
    expect(await askedAgain([NORTH], 'north')).toBe('north')
  })

  test('is none of hers for a person of several, so the consent screen asks her', async () => {
    for (const working of [null, 'north', 'south']) {
      const reference = await askedAgain([NORTH, SOUTH], working)
      expect(reference).toBeDefined()
      expect(['north', 'south']).not.toContain(reference)
    }
  })

  test('is nothing for a person of none, and in an app serving none', async () => {
    expect(await askedAgain([], null)).toBeUndefined()
    expect(
      connectionOrganizationOptions({ strategies: [] } as unknown as Auth, undefined, '/x')
    ).toEqual({})
  })
})
