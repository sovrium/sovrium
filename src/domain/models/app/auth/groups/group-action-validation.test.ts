/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateAllGroupActionReferences } from './group-action-validation'

const step = (group: string, operator = 'addToGroup') => ({
  name: 'join',
  type: 'auth',
  operator,
  props: { userId: '{{trigger.data.userId}}', group },
})

const appWith = (actions: readonly unknown[]) => ({
  auth: { groups: [{ name: 'facilitation' }] },
  automations: [{ name: 'join-group', actions }],
})

describe('validateAllGroupActionReferences', () => {
  test('accepts a literal group the config declares', () => {
    expect(validateAllGroupActionReferences(appWith([step('facilitation')]))).toBe(true)
  })

  test('refuses a literal undeclared group, naming it and auth.groups', () => {
    const result = validateAllGroupActionReferences(appWith([step('facilitaton')]))
    expect(result).toContain("'facilitaton'")
    expect(result).toContain('auth.groups')
    expect(result).toContain("'join-group'")
  })

  test('refuses on removeFromGroup as on addToGroup', () => {
    expect(validateAllGroupActionReferences(appWith([step('board', 'removeFromGroup')]))).toContain(
      "'board'"
    )
  })

  test('leaves a templated group to the run', () => {
    expect(validateAllGroupActionReferences(appWith([step('{{trigger.data.group}}')]))).toBe(true)
  })

  test('finds a step nested in a loop or a path branch', () => {
    expect(
      validateAllGroupActionReferences(
        appWith([{ name: 'each', type: 'loop', props: { actions: [step('board')] } }])
      )
    ).toContain("'board'")
    expect(
      validateAllGroupActionReferences(
        appWith([{ name: 'route', type: 'path', props: { paths: [{ actions: [step('board')] }] } }])
      )
    ).toContain("'board'")
  })

  test('ignores every other action and an app with no automations', () => {
    expect(
      validateAllGroupActionReferences(
        appWith([{ name: 'role', type: 'auth', operator: 'assignRole', props: { group: 'x' } }])
      )
    ).toBe(true)
    expect(validateAllGroupActionReferences({})).toBe(true)
  })
})
