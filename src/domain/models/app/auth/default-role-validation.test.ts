/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { collectDefaultRoleRefusals } from './default-role-validation'

const appWith = (auth: object) => ({ name: 'studio-workspace', auth })

describe('collectDefaultRoleRefusals', () => {
  test('an admin default is refused once, naming the key, the role, the consequence and the fix', () => {
    expect(collectDefaultRoleRefusals(appWith({ defaultRole: 'admin' }))).toEqual([
      'auth.defaultRole is "admin", a role that administers the app: every new account would administer the app. Give new accounts a role such as "member" instead.',
    ])
  })

  test('a member or viewer default is accepted', () => {
    expect(collectDefaultRoleRefusals(appWith({ defaultRole: 'member' }))).toEqual([])
    expect(collectDefaultRoleRefusals(appWith({ defaultRole: 'viewer' }))).toEqual([])
  })

  test("the app's top custom role at the admin level is refused", () => {
    const roles = [{ name: 'director', level: 90 }]
    expect(collectDefaultRoleRefusals(appWith({ defaultRole: 'director', roles }))).toHaveLength(1)
  })

  test('a custom role as high as admin is refused, even below the top role', () => {
    const roles = [
      { name: 'director', level: 90 },
      { name: 'manager', level: 80 },
    ]
    expect(collectDefaultRoleRefusals(appWith({ defaultRole: 'manager', roles }))).toHaveLength(1)
  })

  test('a custom role below admin is accepted', () => {
    const roles = [{ name: 'editor', level: 50 }]
    expect(collectDefaultRoleRefusals(appWith({ defaultRole: 'editor', roles }))).toEqual([])
  })

  test('no auth, no defaultRole or a malformed config is left alone', () => {
    expect(collectDefaultRoleRefusals({ name: 'x' })).toEqual([])
    expect(collectDefaultRoleRefusals(appWith({}))).toEqual([])
    expect(collectDefaultRoleRefusals('not a config')).toEqual([])
  })
})
