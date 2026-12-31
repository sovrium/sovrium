/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  connectionNamesItsOrganization,
  connectionOrganizationOf,
} from './oauth-connection-organization-service'

describe('connectionOrganizationOf', () => {
  test('reads the organisation a token names, and nothing else', () => {
    expect(connectionOrganizationOf({ organization: 'org-1' })).toBe('org-1')
    expect(connectionOrganizationOf({ organization: '' })).toBeUndefined()
    expect(connectionOrganizationOf({ organization: 7 })).toBeUndefined()
    expect(connectionOrganizationOf({})).toBeUndefined()
  })
})

describe('connectionNamesItsOrganization', () => {
  test('asks for one only where the app serves organisations', () => {
    const serving = { auth: { strategies: [], organizations: {} } } as unknown as Parameters<
      typeof connectionNamesItsOrganization
    >[0]
    expect(connectionNamesItsOrganization(serving, undefined)).toBe(false)
    expect(connectionNamesItsOrganization(serving, 'org-1')).toBe(true)
    expect(connectionNamesItsOrganization({}, undefined)).toBe(true)
  })
})
