/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  adminRoleNamesFor,
  bansAnAdmin,
  demotesAnAdmin,
  findUnassignableRoleSegment,
  grantsAnyOf,
  isLastAdmin,
  lastAdminRemovalMessage,
  leavesNoAdmin,
  namesNoAdminRole,
  otherActiveAdmins,
  roleChangeOf,
  roleSegments,
  unassignableRoleMessage,
} from './role-write-validation'

const plainApp = {}
const customApp = {
  auth: {
    roles: [
      { name: 'engineer', level: 80 },
      { name: 'editor', level: 30 },
    ],
  },
}

describe('roleSegments', () => {
  test('splits a comma list, trims, and drops empties', () => {
    expect(roleSegments('member, superadmin,,')).toEqual(['member', 'superadmin'])
  })

  test('flattens arrays, including comma-joined members', () => {
    expect(roleSegments(['member', 'viewer,editor'])).toEqual(['member', 'viewer', 'editor'])
  })

  test('ignores non-string values', () => {
    expect(roleSegments(undefined)).toEqual([])
    expect(roleSegments([1, null, 'viewer'])).toEqual(['viewer'])
  })
})

describe('findUnassignableRoleSegment', () => {
  test('returns undefined for built-in, admin-tier and declared names', () => {
    expect(findUnassignableRoleSegment('member', plainApp)).toBeUndefined()
    expect(findUnassignableRoleSegment('operator', plainApp)).toBeUndefined()
    expect(findUnassignableRoleSegment('editor', customApp)).toBeUndefined()
  })

  test('returns the first undeclared segment, even behind a valid one', () => {
    expect(findUnassignableRoleSegment('superadmin', plainApp)).toBe('superadmin')
    expect(findUnassignableRoleSegment('member,superadmin', plainApp)).toBe('superadmin')
  })

  test('returns undefined when the payload carries no role', () => {
    expect(findUnassignableRoleSegment(undefined, plainApp)).toBeUndefined()
    expect(findUnassignableRoleSegment(null, plainApp)).toBeUndefined()
  })

  test('accepts a one-element array, as Better Auth stores it joined', () => {
    expect(findUnassignableRoleSegment(['admin'], plainApp)).toBeUndefined()
  })

  test('refuses a value stored verbatim that no reader would match', () => {
    // Each of these holds only valid names per segment, yet is stored as-is
    // and compared whole on read — on the last admin, a silent lockout.
    expect(findUnassignableRoleSegment(' admin', plainApp)).toBe(' admin')
    expect(findUnassignableRoleSegment('admin,', plainApp)).toBe('admin,')
    expect(findUnassignableRoleSegment('member,admin', plainApp)).toBe('member,admin')
    expect(findUnassignableRoleSegment(['admin', 'member'], plainApp)).toBe('admin,member')
    expect(findUnassignableRoleSegment('Admin', plainApp)).toBe('Admin')
    expect(findUnassignableRoleSegment('', plainApp)).toBe('')
    expect(findUnassignableRoleSegment([], plainApp)).toBe('')
  })
})

describe('unassignableRoleMessage', () => {
  test('names the value and lists the valid roles, sorted', () => {
    expect(unassignableRoleMessage('superadmin', plainApp)).toBe(
      "Role 'superadmin' is not assignable. Valid roles: admin, admin-editor, admin-viewer, member, operator, viewer."
    )
  })
})

describe('adminRoleNamesFor', () => {
  test('is just admin when no custom role reaches admin level', () => {
    expect(adminRoleNamesFor(plainApp)).toEqual(['admin'])
  })

  test('adds the literal admin beside a custom top role', () => {
    expect(adminRoleNamesFor({ auth: { roles: [{ name: 'owner', level: 100 }] } })).toEqual([
      'owner',
      'admin',
    ])
  })
})

describe('grantsAnyOf', () => {
  test('matches any segment and treats an absent role as not granted', () => {
    expect(grantsAnyOf('member,admin', ['admin'])).toBe(true)
    expect(grantsAnyOf('member', ['admin'])).toBe(false)
    expect(grantsAnyOf(undefined, ['admin'])).toBe(false)
  })
})

describe('namesNoAdminRole', () => {
  test('is true for a non-admin role, false for an admin one or none', () => {
    expect(namesNoAdminRole('member', plainApp)).toBe(true)
    expect(namesNoAdminRole('member,admin', plainApp)).toBe(false)
    expect(namesNoAdminRole('', plainApp)).toBe(false)
  })
})

describe('demotesAnAdmin', () => {
  test('is true only when an admin is given a non-admin role', () => {
    expect(demotesAnAdmin('member', 'admin', plainApp)).toBe(true)
    expect(demotesAnAdmin('admin', 'admin', plainApp)).toBe(false)
    expect(demotesAnAdmin('viewer', 'member', plainApp)).toBe(false)
    expect(demotesAnAdmin('member', undefined, plainApp)).toBe(false)
  })
})

describe('isLastAdmin', () => {
  test('is true at one or zero, false above, and false when unknown', () => {
    expect(isLastAdmin(1)).toBe(true)
    expect(isLastAdmin(0)).toBe(true)
    expect(isLastAdmin(2)).toBe(false)
    expect(isLastAdmin(undefined)).toBe(false)
  })
})

describe('lastAdminRemovalMessage', () => {
  test('names the role to promote', () => {
    expect(lastAdminRemovalMessage(plainApp)).toBe(
      "Cannot remove the last remaining admin. Promote another user to 'admin' first."
    )
  })
})

describe('leavesNoAdmin', () => {
  test('is true only for a count of zero', () => {
    expect(leavesNoAdmin(0)).toBe(true)
    expect(leavesNoAdmin(1)).toBe(false)
    expect(leavesNoAdmin(undefined)).toBe(false)
  })
})

describe('bansAnAdmin', () => {
  test('is true for an admin not yet banned', () => {
    expect(bansAnAdmin('admin', false, plainApp)).toBe(true)
    expect(bansAnAdmin('engineer', false, customApp)).toBe(true)
  })

  test('is false for an admin already banned, a non-admin, or an unknown role', () => {
    expect(bansAnAdmin('admin', true, plainApp)).toBe(false)
    expect(bansAnAdmin('member', false, plainApp)).toBe(false)
    expect(bansAnAdmin(undefined, false, plainApp)).toBe(false)
    expect(bansAnAdmin('operator', false, plainApp)).toBe(false)
  })
})

describe('otherActiveAdmins', () => {
  test('counts the admins who can sign in, without the account being erased', () => {
    const candidates = [
      { id: 'elodie', role: 'admin', banned: false },
      { id: 'chloe', role: 'admin', banned: null },
      { id: 'hugo', role: 'member', banned: false },
    ]
    expect(otherActiveAdmins(candidates, 'elodie', plainApp)).toBe(1)
    expect(otherActiveAdmins(candidates, 'hugo', plainApp)).toBe(2)
  })

  test('is zero when the erased account is the only admin who can sign in', () => {
    const candidates = [
      { id: 'elodie', role: 'admin', banned: false },
      { id: 'chloe', role: 'admin', banned: true },
      { id: 'nadia', role: undefined, banned: false },
    ]
    expect(otherActiveAdmins(candidates, 'elodie', plainApp)).toBe(0)
    expect(otherActiveAdmins([], 'elodie', plainApp)).toBe(0)
  })

  test("uses the app's admin-equivalent role", () => {
    const candidates = [
      { id: 'elodie', role: 'engineer', banned: false },
      { id: 'chloe', role: 'engineer', banned: false },
      { id: 'hugo', role: 'editor', banned: false },
    ]
    expect(otherActiveAdmins(candidates, 'elodie', customApp)).toBe(1)
    expect(otherActiveAdmins(candidates, 'elodie', plainApp)).toBe(0)
  })
})

describe('roleChangeOf', () => {
  test('describes a change from the stored role to the payload', () => {
    expect(roleChangeOf('member', 'viewer')).toEqual({ previousRole: 'member', role: 'viewer' })
  })

  test('joins an array payload the way it is stored', () => {
    expect(roleChangeOf('member', ['viewer'])).toEqual({ previousRole: 'member', role: 'viewer' })
  })

  test('is undefined when the role is unchanged or absent', () => {
    expect(roleChangeOf('viewer', 'viewer')).toBeUndefined()
    expect(roleChangeOf('viewer', undefined)).toBeUndefined()
  })

  test('reports an empty role column as null', () => {
    expect(roleChangeOf(undefined, 'member')).toEqual({ previousRole: null, role: 'member' })
  })
})
