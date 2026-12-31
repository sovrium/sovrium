/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  firstUndeclaredGroup,
  groupMemberCap,
  planMembershipDiff,
} from './group-membership-service'

const app = {
  auth: {
    groups: [
      { name: 'facilitation', maxMembers: 2 },
      { name: 'coaching', description: 'Follows each participant' },
    ],
  },
}

describe('firstUndeclaredGroup', () => {
  test('answers nothing when every named group is declared', () => {
    expect(firstUndeclaredGroup(app, { mode: 'set', groups: ['coaching', 'facilitation'] })).toBe(
      undefined
    )
    expect(firstUndeclaredGroup(app, { mode: 'add', group: 'coaching' })).toBe(undefined)
  })

  test('names the first group the config does not declare', () => {
    expect(firstUndeclaredGroup(app, { mode: 'set', groups: ['coaching', 'board', 'other'] })).toBe(
      'board'
    )
    expect(firstUndeclaredGroup(app, { mode: 'remove', group: 'facilitaton' })).toBe('facilitaton')
  })

  test('treats an app with no auth as declaring no group', () => {
    expect(firstUndeclaredGroup({}, { mode: 'add', group: 'coaching' })).toBe('coaching')
    expect(firstUndeclaredGroup({}, { mode: 'set', groups: [] })).toBe(undefined)
  })
})

describe('groupMemberCap', () => {
  test('reads the cap a group declares, and nothing for a group without one', () => {
    expect(groupMemberCap(app, 'facilitation')).toBe(2)
    expect(groupMemberCap(app, 'coaching')).toBe(undefined)
    expect(groupMemberCap(app, 'unknown')).toBe(undefined)
  })
})

describe('planMembershipDiff', () => {
  test('a set replaces the membership and reports both sides, sorted', () => {
    expect(
      planMembershipDiff(['facilitation', 'alpha'], {
        mode: 'set',
        groups: ['coaching', 'facilitation', 'coaching'],
      })
    ).toEqual({
      groups: ['coaching', 'facilitation'],
      added: ['coaching'],
      removed: ['alpha'],
    })
  })

  test('an empty set leaves every group', () => {
    expect(planMembershipDiff(['coaching'], { mode: 'set', groups: [] })).toEqual({
      groups: [],
      added: [],
      removed: ['coaching'],
    })
  })

  test('adding a held group and removing an unheld one change nothing', () => {
    expect(planMembershipDiff(['coaching'], { mode: 'add', group: 'coaching' })).toEqual({
      groups: ['coaching'],
      added: [],
      removed: [],
    })
    expect(planMembershipDiff(['coaching'], { mode: 'remove', group: 'facilitation' })).toEqual({
      groups: ['coaching'],
      added: [],
      removed: [],
    })
  })

  test('add and remove move exactly one group', () => {
    expect(planMembershipDiff([], { mode: 'add', group: 'coaching' })).toEqual({
      groups: ['coaching'],
      added: ['coaching'],
      removed: [],
    })
    expect(
      planMembershipDiff(['coaching', 'facilitation'], { mode: 'remove', group: 'coaching' })
    ).toEqual({ groups: ['facilitation'], added: [], removed: ['coaching'] })
  })
})
