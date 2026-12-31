/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  validateAllAuthActionReferences,
  validateAllInviteRoleReferences,
} from './invite-role-validation'

const invite = (role: string) => ({
  name: 'invite',
  type: 'auth',
  operator: 'inviteUser',
  props: { email: '{{trigger.data.email}}', role },
})

const appWith = (actions: readonly unknown[]) => ({
  auth: { roles: [{ name: 'coworker' }], groups: [{ name: 'studio' }] },
  automations: [{ name: 'onboard-hire', actions }],
})

describe('validateAllInviteRoleReferences', () => {
  test('accepts a role the app declares', () => {
    expect(validateAllInviteRoleReferences(appWith([invite('coworker')]))).toBe(true)
  })

  test('accepts a built-in and an admin-tier role', () => {
    expect(validateAllInviteRoleReferences(appWith([invite('member')]))).toBe(true)
    expect(validateAllInviteRoleReferences(appWith([invite('operator')]))).toBe(true)
  })

  test('refuses an unknown literal role, naming the automation, the step and the role', () => {
    const result = validateAllInviteRoleReferences(appWith([invite('superadmin')]))
    expect(result).toContain("'onboard-hire'")
    expect(result).toContain("'invite'")
    expect(result).toContain("'superadmin'")
  })

  test('leaves a templated role to the run', () => {
    expect(validateAllInviteRoleReferences(appWith([invite('{{trigger.data.role}}')]))).toBe(true)
  })

  test('finds a step nested in a loop', () => {
    const loop = { name: 'each', type: 'loop', props: { actions: [invite('ghost')] } }
    expect(validateAllInviteRoleReferences(appWith([loop]))).toContain("'ghost'")
  })

  test('ignores the role props of other auth operators', () => {
    const assign = { name: 'promote', type: 'auth', operator: 'assignRole', props: { role: 'x' } }
    expect(validateAllInviteRoleReferences(appWith([assign]))).toBe(true)
  })
})

describe('validateAllAuthActionReferences', () => {
  test('reports an undeclared group before an unknown role', () => {
    const join = { name: 'join', type: 'auth', operator: 'addToGroup', props: { group: 'nope' } }
    expect(validateAllAuthActionReferences(appWith([join, invite('ghost')]))).toContain("'nope'")
  })

  test('reports an unknown role when every group is declared', () => {
    expect(validateAllAuthActionReferences(appWith([invite('ghost')]))).toContain("'ghost'")
  })

  test('accepts a config naming only known groups and roles', () => {
    expect(validateAllAuthActionReferences(appWith([invite('coworker')]))).toBe(true)
  })
})
