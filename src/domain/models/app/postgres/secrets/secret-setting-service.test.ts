/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  handsTriggerSecrets,
  holdsNul,
  SECRET_SETTING_PREFIX,
  secretListsRole,
  secretSettingName,
  triggerSecretsOf,
} from './secret-setting-service'

const ROLES = ['admin', 'member', 'viewer'] as const

const deliveryKey = { name: 'delivery_key', roles: ['member'] } as const
const sealKey = { name: 'seal_key', roles: ['member'], triggers: true } as const

describe('secretSettingName', () => {
  test('reads a secret under its prefixed name', () => {
    expect(SECRET_SETTING_PREFIX).toBe('sovrium_secret.')
    expect(secretSettingName('delivery_key')).toBe('sovrium_secret.delivery_key')
  })
})

describe('secretListsRole', () => {
  test('reads a listed role, and no other', () => {
    expect(secretListsRole(deliveryKey, 'member', ROLES)).toBe(true)
    expect(secretListsRole(deliveryKey, 'admin', ROLES)).toBe(false)
  })

  test('reads every declared role for authenticated, and no undeclared one', () => {
    const everyone = { roles: 'authenticated' } as const
    expect(secretListsRole(everyone, 'viewer', ROLES)).toBe(true)
    expect(secretListsRole(everyone, '', ROLES)).toBe(false)
  })
})

describe('the trigger secrets', () => {
  test('are those marked triggers: true', () => {
    expect(triggerSecretsOf([deliveryKey, sealKey, { ...sealKey, triggers: false }])).toEqual([
      sealKey,
    ])
    expect(triggerSecretsOf(undefined)).toEqual([])
  })

  test('are handed only on a table carrying a trigger, for a listed role', () => {
    const base = {
      secrets: [deliveryKey, sealKey],
      triggers: [{ table: 'deliveries' }],
      table: 'deliveries',
      role: 'member',
      declaredRoles: ROLES,
    }
    expect(handsTriggerSecrets(base)).toBe(true)
    expect(handsTriggerSecrets({ ...base, role: 'admin' })).toBe(false)
    expect(handsTriggerSecrets({ ...base, table: 'orders' })).toBe(false)
    expect(handsTriggerSecrets({ ...base, secrets: [deliveryKey] })).toBe(false)
    expect(handsTriggerSecrets({ ...base, triggers: undefined })).toBe(false)
  })
})

describe('holdsNul', () => {
  test('tells a value a setting cannot carry', () => {
    expect(holdsNul('a\u0000b')).toBe(true)
    expect(holdsNul('dlv_live_key')).toBe(false)
  })
})
