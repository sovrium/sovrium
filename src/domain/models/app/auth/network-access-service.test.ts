/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  networkAllows,
  networkRulesOf,
  reachesNoSurface,
  rulesCoverSurface,
} from './network-access-service'
import type { NetworkAccessRule } from './network-access'

const OFFICE = '203.0.113.0/24'
const adminsFromOffice: readonly NetworkAccessRule[] = [{ roles: ['admin'], allow: [OFFICE] }]

describe('networkAllows', () => {
  test('leaves an account no rule names unrestricted', () => {
    expect(networkAllows(adminsFromOffice, 'member', 'api', '198.51.100.9')).toBe(true)
    expect(networkAllows([], 'admin', 'console', '198.51.100.9')).toBe(true)
  })

  test('lets a covered account in from its networks only', () => {
    expect(networkAllows(adminsFromOffice, 'admin', 'api', '203.0.113.7')).toBe(true)
    expect(networkAllows(adminsFromOffice, 'admin', 'api', '198.51.100.9')).toBe(false)
    expect(networkAllows(adminsFromOffice, 'member,admin', 'app', '198.51.100.9')).toBe(false)
  })

  test('reads an IPv4-mapped IPv6 client as its IPv4 address', () => {
    expect(networkAllows(adminsFromOffice, 'admin', 'app', '::ffff:203.0.113.7')).toBe(true)
  })

  test('applies a rule to the surfaces it names only', () => {
    const consoleOnly: readonly NetworkAccessRule[] = [
      { roles: ['admin'], surfaces: ['console'], allow: [OFFICE] },
    ]
    expect(networkAllows(consoleOnly, 'admin', 'api', '198.51.100.9')).toBe(true)
    expect(networkAllows(consoleOnly, 'admin', 'console', '198.51.100.9')).toBe(false)
  })

  test('accepts any of several applying rules, and names every account without roles', () => {
    const rules: readonly NetworkAccessRule[] = [
      { allow: ['10.0.0.0/8'] },
      { roles: ['admin'], allow: [OFFICE] },
    ]
    expect(networkAllows(rules, 'admin', 'api', '10.1.2.3')).toBe(true)
    expect(networkAllows(rules, undefined, 'api', '203.0.113.7')).toBe(false)
  })

  test('refuses an address it cannot read', () => {
    expect(networkAllows(adminsFromOffice, 'admin', 'api', 'unknown')).toBe(false)
  })
})

describe('reachesNoSurface', () => {
  test('is true only when every surface is closed from the address', () => {
    expect(reachesNoSurface(adminsFromOffice, 'admin', '198.51.100.9')).toBe(true)
    const consoleOnly: readonly NetworkAccessRule[] = [
      { roles: ['admin'], surfaces: ['console'], allow: [OFFICE] },
    ]
    expect(reachesNoSurface(consoleOnly, 'admin', '198.51.100.9')).toBe(false)
  })

  test('reads the rules off the object form only', () => {
    expect(networkRulesOf({ networkAccess: adminsFromOffice })).toHaveLength(1)
    expect(networkRulesOf(undefined)).toEqual([])
  })
})

describe('rulesCoverSurface', () => {
  test('is true for a rule naming the surface or naming none, whatever its roles', () => {
    expect(
      rulesCoverSurface([{ roles: ['member'], surfaces: ['api'], allow: [OFFICE] }], 'api')
    ).toBe(true)
    expect(rulesCoverSurface(adminsFromOffice, 'api')).toBe(true)
  })

  test('is false for a rule on other surfaces only, or no rule', () => {
    expect(rulesCoverSurface([{ surfaces: ['console'], allow: [OFFICE] }], 'api')).toBe(false)
    expect(rulesCoverSurface([], 'api')).toBe(false)
  })
})
