/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  grantedCallerCapabilities,
  isShownToSession,
  sessionGatesAdmit,
  sessionHoldsCapability,
  viewerConditionVerdict,
  viewerIdentityOf,
  viewerPresenceVerdict,
  visibilityOf,
} from './component-session-visibility-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

const app = { name: 'clinic' } as unknown as App
const member: SessionInfo = { userId: 'u1', role: 'member' }
const admin: SessionInfo = { userId: 'u2', role: 'admin' }

describe('visibilityOf', () => {
  test('reads props.visibility first, then the root', () => {
    expect(visibilityOf({ props: { visibility: { when: 'authenticated' } } })).toEqual({
      when: 'authenticated',
    })
    expect(visibilityOf({ visibility: { roles: ['admin'] } })).toEqual({ roles: ['admin'] })
    expect(
      visibilityOf({ visibility: { roles: ['admin'] }, props: { visibility: { roles: ['x'] } } })
    ).toEqual({ roles: ['x'] })
    expect(visibilityOf({ type: 'button' })).toBeUndefined()
    expect(visibilityOf('text')).toBeUndefined()
  })
})

describe('sessionGatesAdmit', () => {
  test('when is judged on whether there is a session', () => {
    expect(sessionGatesAdmit({ when: 'authenticated' }, undefined, app)).toBe(false)
    expect(sessionGatesAdmit({ when: 'authenticated' }, member, app)).toBe(true)
    expect(sessionGatesAdmit({ when: 'unauthenticated' }, member, app)).toBe(false)
  })

  test('roles match the role, an overlay role, a group, or admin when named', () => {
    expect(sessionGatesAdmit({ roles: ['member'] }, member, app)).toBe(true)
    expect(sessionGatesAdmit({ roles: ['auditor'] }, admin, app)).toBe(false)
    expect(sessionGatesAdmit({ roles: ['admin'] }, admin, app)).toBe(true)
    expect(
      sessionGatesAdmit({ roles: ['auditor'] }, { ...member, effectiveRoles: ['auditor'] }, app)
    ).toBe(true)
    expect(
      sessionGatesAdmit({ roles: ['group:nurses'] }, { ...member, groups: ['nurses'] }, app)
    ).toBe(true)
    expect(sessionGatesAdmit({ roles: ['member'] }, undefined, app)).toBe(false)
  })

  test('a $user condition compares a session field', () => {
    const condition = { field: '$user.role', operator: 'eq', value: 'member' } as const
    expect(sessionGatesAdmit({ condition }, member, app)).toBe(true)
    expect(sessionGatesAdmit({ condition }, admin, app)).toBe(false)
    expect(sessionGatesAdmit({ condition }, undefined, app)).toBe(false)
  })

  test('a boolean condition keeps its type: true matches true only, never the string', () => {
    const protectedReader: SessionInfo = { ...member, twoFactorEnabled: true }
    const unprotectedReader: SessionInfo = { ...member, twoFactorEnabled: false }
    const isOn = { field: '$user.twoFactorEnabled', operator: 'eq', value: true } as const
    const isOff = { field: '$user.twoFactorEnabled', operator: 'eq', value: false } as const
    const stringTrue = { field: '$user.twoFactorEnabled', operator: 'eq', value: 'true' } as const
    expect(sessionGatesAdmit({ condition: isOn }, protectedReader, app)).toBe(true)
    expect(sessionGatesAdmit({ condition: isOn }, unprotectedReader, app)).toBe(false)
    expect(sessionGatesAdmit({ condition: isOff }, unprotectedReader, app)).toBe(true)
    expect(sessionGatesAdmit({ condition: isOff }, undefined, app)).toBe(false)
    expect(sessionGatesAdmit({ condition: stringTrue }, protectedReader, app)).toBe(false)
  })
})

describe('sessionHoldsCapability', () => {
  test('an anonymous caller holds nothing; an admin holds the console', () => {
    expect(sessionHoldsCapability('admin-console', undefined, app)).toBe(false)
    expect(sessionHoldsCapability('admin-console', member, app)).toBe(false)
    expect(sessionHoldsCapability('admin-console', admin, app)).toBe(true)
  })

  test('edit-operations is the admin-editor tier: absent for a viewer, present for editor and admin', () => {
    const viewer: SessionInfo = { userId: 'u3', role: 'admin-viewer' }
    const operator: SessionInfo = { userId: 'u4', role: 'operator' }
    const editor: SessionInfo = { userId: 'u5', role: 'admin-editor' }
    expect(sessionHoldsCapability('edit-operations', undefined, app)).toBe(false)
    expect(sessionHoldsCapability('edit-operations', member, app)).toBe(false)
    expect(sessionHoldsCapability('edit-operations', viewer, app)).toBe(false)
    expect(sessionHoldsCapability('edit-operations', operator, app)).toBe(false)
    expect(sessionHoldsCapability('edit-operations', editor, app)).toBe(true)
    expect(sessionHoldsCapability('edit-operations', admin, app)).toBe(true)
  })
})

describe('sessionHoldsCapability where administrators need a passkey', () => {
  const guarded = {
    ...app,
    auth: { ...app.auth, passkeys: { requireForAdmin: true } },
  } as typeof app

  test('an administrator holds no power on a session no passkey opened', () => {
    expect(grantedCallerCapabilities(admin, guarded)).toEqual([])
    expect(grantedCallerCapabilities({ ...admin, signInMethod: 'passkey' }, guarded)).toEqual([
      'admin-console',
      'administer-accounts',
      'edit-operations',
    ])
  })

  test('what the app itself shows her role stays hers', () => {
    expect(sessionGatesAdmit({ roles: ['admin'] }, admin, guarded)).toBe(true)
  })
})

describe('grantedCallerCapabilities', () => {
  test('states every power the session holds, and nothing for an anonymous caller', () => {
    expect(grantedCallerCapabilities(undefined, app)).toEqual([])
    expect(grantedCallerCapabilities(member, app)).toEqual([])
    expect(grantedCallerCapabilities({ userId: 'v', role: 'admin-viewer' }, app)).toEqual([
      'admin-console',
    ])
    expect(grantedCallerCapabilities({ userId: 'e', role: 'admin-editor' }, app)).toEqual([
      'admin-console',
      'edit-operations',
    ])
    expect(grantedCallerCapabilities(admin, app)).toEqual([
      'admin-console',
      'administer-accounts',
      'edit-operations',
    ])
  })
})

describe('isShownToSession', () => {
  test('a node with no visibility is shown', () => {
    expect(isShownToSession({ type: 'button' }, undefined, app)).toBe(true)
  })

  test('the capability and the session gates are AND-ed', () => {
    const node = { visibility: { capability: 'admin-console', roles: ['member'] } }
    expect(isShownToSession(node, member, app)).toBe(false)
    expect(isShownToSession(node, admin, app)).toBe(false)
  })

  test('unlessCapability shows a node to whoever lacks the capability', () => {
    const node = { visibility: { unlessCapability: 'admin-console' } }
    expect(isShownToSession(node, undefined, app)).toBe(true)
    expect(isShownToSession(node, member, app)).toBe(true)
    expect(isShownToSession(node, admin, app)).toBe(false)
  })

  test('request-context halves are not judged', () => {
    expect(
      isShownToSession({ visibility: { declares: 'ai', runtime: 'ai' } }, undefined, app)
    ).toBe(true)
  })
})

describe('viewerIdentityOf', () => {
  test('carries the id and the email of a session, and nothing else', () => {
    const identity = viewerIdentityOf({
      userId: 'u1',
      role: 'admin',
      email: 'ada@example.com',
      groups: ['ops'],
    })
    expect(identity).toEqual({ id: 'u1', email: 'ada@example.com' })
    expect(viewerIdentityOf(member)).toEqual({ id: 'u1' })
    expect(viewerIdentityOf(undefined)).toBeUndefined()
  })

  test('carries the two-step state when the session has one', () => {
    expect(viewerIdentityOf({ ...member, twoFactorEnabled: true })).toEqual({
      id: 'u1',
      twoFactorEnabled: true,
    })
    expect(viewerIdentityOf({ ...member, twoFactorEnabled: false })).toEqual({
      id: 'u1',
      twoFactorEnabled: false,
    })
  })
})

describe('viewerPresenceVerdict', () => {
  const signedIn = { visibility: { when: 'authenticated' } }

  test('answers a part for somebody signed in: a person is, a key in her place is not', () => {
    expect(viewerPresenceVerdict(signedIn, viewerIdentityOf(admin)!)).toBe(true)
    const byKey = viewerIdentityOf({ ...admin, byKey: true })!
    expect(byKey).toEqual({ id: 'u2', byKey: true })
    expect(viewerPresenceVerdict(signedIn, byKey)).toBe(false)
  })

  test('leaves a part for visitors, and a node without `when`, unanswered', () => {
    const identity = { id: 'u1', byKey: true } as const
    const visitors = { visibility: { when: 'unauthenticated' } }
    expect(viewerPresenceVerdict(visitors, identity)).toBeUndefined()
    expect(viewerPresenceVerdict({ visibility: { roles: ['admin'] } }, identity)).toBeUndefined()
    expect(viewerPresenceVerdict({ type: 'text' }, identity)).toBeUndefined()
  })

  test('with a session of its own, a page draws the part for its key too', () => {
    const byKey: SessionInfo = { ...member, byKey: true }
    expect(sessionGatesAdmit({ when: 'authenticated' }, byKey, app)).toBe(true)
  })
})

const gated = (field: string, operator: 'eq' | 'neq', value: string) => ({
  visibility: { condition: { field, operator, value } },
})

describe('viewerConditionVerdict', () => {
  const identity = { id: 'u1', email: 'ada@example.com' }

  test('answers a $user.email or $user.id comparison', () => {
    expect(viewerConditionVerdict(gated('$user.email', 'neq', 'ada@example.com'), identity)).toBe(
      false
    )
    expect(viewerConditionVerdict(gated('$user.email', 'neq', 'bo@example.com'), identity)).toBe(
      true
    )
    expect(viewerConditionVerdict(gated('$user.email', 'eq', 'ada@example.com'), identity)).toBe(
      true
    )
    expect(viewerConditionVerdict(gated('$user.id', 'eq', 'u1'), identity)).toBe(true)
  })

  test('answers a $user.twoFactorEnabled comparison with a boolean', () => {
    const isOn = {
      visibility: { condition: { field: '$user.twoFactorEnabled', operator: 'eq', value: true } },
    }
    const isOff = {
      visibility: { condition: { field: '$user.twoFactorEnabled', operator: 'eq', value: false } },
    }
    expect(viewerConditionVerdict(isOn, { id: 'u1', twoFactorEnabled: true })).toBe(true)
    expect(viewerConditionVerdict(isOff, { id: 'u1', twoFactorEnabled: true })).toBe(false)
    expect(viewerConditionVerdict(isOff, { id: 'u1', twoFactorEnabled: false })).toBe(true)
    expect(viewerConditionVerdict(isOn, identity)).toBe(false)
  })

  test('leaves every other condition, and a node with none, unanswered', () => {
    expect(viewerConditionVerdict(gated('$user.role', 'eq', 'admin'), identity)).toBeUndefined()
    expect(viewerConditionVerdict({ visibility: { roles: ['admin'] } }, identity)).toBeUndefined()
    expect(viewerConditionVerdict({ type: 'text' }, identity)).toBeUndefined()
  })
})
