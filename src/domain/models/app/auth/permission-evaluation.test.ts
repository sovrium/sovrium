/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  ADMIN_ONLY_WHEN_UNDECLARED,
  ANY_NON_VIEWER_WHEN_UNDECLARED,
  classifyPermissionRung,
  DENY_WHEN_UNDECLARED,
  evaluatePermission,
  grantWhenUndeclared,
  holdsDefaultGrant,
  isAdminRole,
  isOpenToEveryone,
  matchesRoleList,
  MEMBER_ONLY_WHEN_UNDECLARED,
  NO_GRANT_ROLE,
  OPEN_WHEN_UNDECLARED,
  permits,
  requiresOnlyASession,
  SESSION_WITH_UNRESOLVED_ROLE,
  SIGNED_OUT_VISITOR_ROLE,
  toPermissionValue,
  type PermissionPolicy,
} from './permission-evaluation'

/**
 * Contract for THE permission evaluator.
 *
 * The cases below are not decoration: each of the six undeclared-permission
 * policies is a default that a live call site depends on, and several are
 * deliberately the INVERSE of a sibling's (a bucket's `sign` is admin-only
 * where the same bucket's `upload` is permissive). Silently converging any two
 * of them is precisely the drift this module exists to stop, so each is
 * pinned independently here as well as by its E2E spec.
 *
 * The 401-vs-404 split is pinned too. `unauthorized` and `denied` both collapse
 * to `false` under {@link permits}, so a bug that swapped them would be
 * invisible to every boolean-shaped assertion while quietly turning a
 * role-gated resource into an existence oracle.
 */

const policy = (p: PermissionPolicy): PermissionPolicy => p

const ANON = undefined
const ADMIN = { role: 'admin' }
const MEMBER = { role: 'member' }
const VIEWER = { role: 'viewer' }
const EDITOR = { role: 'editor' }

const OPEN = policy({
  whenUndeclared: OPEN_WHEN_UNDECLARED,
  adminOverride: 'admin-outranks-role-list',
})

/** Evaluate an UNDECLARED permission under `p` for `caller`. */
const under = (p: PermissionPolicy, caller: { role: string } | undefined): boolean =>
  permits(evaluatePermission(undefined, caller, p))

describe('evaluatePermission — the ladder rungs', () => {
  test("'all' admits an anonymous caller", () => {
    expect(evaluatePermission('all', ANON, OPEN)).toEqual({ kind: 'allow' })
  })

  test("'all' admits a viewer — the rung names no role, so it excludes none", () => {
    expect(evaluatePermission('all', VIEWER, OPEN)).toEqual({ kind: 'allow' })
  })

  test("'authenticated' + anonymous is UNAUTHORIZED, not denied (401, not 404)", () => {
    expect(evaluatePermission('authenticated', ANON, OPEN)).toEqual({ kind: 'unauthorized' })
  })

  test("'authenticated' admits any session regardless of role", () => {
    expect(evaluatePermission('authenticated', VIEWER, OPEN)).toEqual({ kind: 'allow' })
  })

  test('a role array + anonymous is DENIED, not unauthorized (404 anti-enumeration)', () => {
    expect(evaluatePermission(['editor'], ANON, OPEN)).toEqual({ kind: 'denied' })
  })

  test('a role array admits a listed role', () => {
    expect(evaluatePermission(['editor', 'member'], EDITOR, OPEN)).toEqual({ kind: 'allow' })
  })

  test('a role array refuses an unlisted role', () => {
    expect(evaluatePermission(['editor'], MEMBER, OPEN)).toEqual({ kind: 'denied' })
  })
})

describe('evaluatePermission — group references', () => {
  const inFinance = { role: 'member', groups: ['finance'] }

  test('a group: entry admits a member of that group', () => {
    expect(permits(evaluatePermission(['group:finance'], inFinance, OPEN))).toBe(true)
  })

  test('a group: entry refuses a non-member', () => {
    expect(permits(evaluatePermission(['group:finance'], MEMBER, OPEN))).toBe(false)
  })

  test('most-permissive-wins: either the role OR the group suffices', () => {
    const byRole = evaluatePermission(['admin', 'group:finance'], EDITOR, {
      whenUndeclared: DENY_WHEN_UNDECLARED,
      adminOverride: 'no-admin-override',
    })
    expect(permits(byRole)).toBe(false)
    expect(permits(evaluatePermission(['editor', 'group:finance'], inFinance, OPEN))).toBe(true)
  })

  test('a group: entry never matches a plain role of the same name', () => {
    expect(permits(evaluatePermission(['group:finance'], { role: 'finance' }, OPEN))).toBe(false)
  })
})

describe('the six undeclared-permission policies', () => {
  test('DENY: secure-by-default, nobody passes (API-TABLES-LIST-006)', () => {
    const p = policy({
      whenUndeclared: DENY_WHEN_UNDECLARED,
      adminOverride: 'admin-outranks-role-list',
    })
    expect(under(p, ADMIN)).toBe(false)
    expect(under(p, MEMBER)).toBe(false)
    expect(under(p, ANON)).toBe(false)
  })

  test('OPEN: everybody passes, anonymous included (APP-AI-CHAT-TRIGGER-013/-014)', () => {
    expect(under(OPEN, ANON)).toBe(true)
    expect(under(OPEN, VIEWER)).toBe(true)
  })

  test('ADMIN_ONLY: only admin passes (APP-BUCKETS-SIGNED-URLS-045)', () => {
    const p = policy({
      whenUndeclared: ADMIN_ONLY_WHEN_UNDECLARED,
      adminOverride: 'admin-outranks-role-list',
    })
    expect(under(p, ADMIN)).toBe(true)
    expect(under(p, MEMBER)).toBe(false)
    expect(under(p, ANON)).toBe(false)
  })

  test('MEMBER_ONLY: exactly `member`; a custom role does NOT pass (APP-AI-RAG-TABLE-013)', () => {
    const p = policy({
      whenUndeclared: MEMBER_ONLY_WHEN_UNDECLARED,
      adminOverride: 'no-admin-override',
    })
    expect(under(p, MEMBER)).toBe(true)
    expect(under(p, VIEWER)).toBe(false)
    expect(under(p, EDITOR)).toBe(false)
  })

  test('ANY_NON_VIEWER: the legacy table default', () => {
    const p = policy({
      whenUndeclared: ANY_NON_VIEWER_WHEN_UNDECLARED,
      adminOverride: 'no-admin-override',
    })
    expect(under(p, MEMBER)).toBe(true)
    expect(under(p, EDITOR)).toBe(true)
    expect(under(p, VIEWER)).toBe(false)
    expect(under(p, ANON)).toBe(false)
  })

  test('grantWhenUndeclared defers to the caller-computed grant (APP-BUCKETS-PERM-013/-014)', () => {
    const granted = policy({
      whenUndeclared: grantWhenUndeclared(true),
      adminOverride: 'admin-outranks-role-list',
    })
    const refused = policy({
      whenUndeclared: grantWhenUndeclared(false),
      adminOverride: 'admin-outranks-role-list',
    })
    expect(under(granted, ANON)).toBe(true)
    expect(under(refused, ADMIN)).toBe(false)
  })

  test('ADMIN_ONLY and grantWhenUndeclared(true) disagree — the inversion is real', () => {
    const sign = policy({
      whenUndeclared: ADMIN_ONLY_WHEN_UNDECLARED,
      adminOverride: 'admin-outranks-role-list',
    })
    const upload = policy({
      whenUndeclared: grantWhenUndeclared(true),
      adminOverride: 'admin-outranks-role-list',
    })
    expect(under(sign, MEMBER)).toBe(false)
    expect(under(upload, MEMBER)).toBe(true)
  })
})

describe('the three admin-override policies', () => {
  test('no-admin-override: a role array excludes an admin too', () => {
    const p = policy({
      whenUndeclared: OPEN_WHEN_UNDECLARED,
      adminOverride: 'no-admin-override',
    })
    expect(permits(evaluatePermission(['editor'], ADMIN, p))).toBe(false)
  })

  test('admin-outranks-role-list: admin passes a role array', () => {
    expect(permits(evaluatePermission(['editor'], ADMIN, OPEN))).toBe(true)
  })

  test('admin-outranks-role-list does NOT reach the undeclared policy', () => {
    const p = policy({
      whenUndeclared: DENY_WHEN_UNDECLARED,
      adminOverride: 'admin-outranks-role-list',
    })
    expect(permits(evaluatePermission(undefined, ADMIN, p))).toBe(false)
  })

  test('admin-outranks-everything DOES reach the undeclared policy', () => {
    const p = policy({
      whenUndeclared: DENY_WHEN_UNDECLARED,
      adminOverride: 'admin-outranks-everything',
    })
    expect(permits(evaluatePermission(undefined, ADMIN, p))).toBe(true)
  })
})

describe('an unresolved role fails closed', () => {
  test('a session with no resolved role still satisfies the `authenticated` rung', () => {
    expect(permits(evaluatePermission('authenticated', SESSION_WITH_UNRESOLVED_ROLE, OPEN))).toBe(
      true
    )
  })

  test('a session with no resolved role matches no role array', () => {
    expect(permits(evaluatePermission(['member'], SESSION_WITH_UNRESOLVED_ROLE, OPEN))).toBe(false)
  })

  test('a session with no resolved role satisfies no role-shaped undeclared policy', () => {
    const p = policy({
      whenUndeclared: ANY_NON_VIEWER_WHEN_UNDECLARED,
      adminOverride: 'admin-outranks-everything',
    })
    expect(permits(evaluatePermission(undefined, SESSION_WITH_UNRESOLVED_ROLE, p))).toBe(false)
  })
})

describe('toPermissionValue', () => {
  test('passes the two rung literals through', () => {
    expect(toPermissionValue('all')).toBe('all')
    expect(toPermissionValue('authenticated')).toBe('authenticated')
  })

  test('passes a string array through', () => {
    expect(toPermissionValue(['admin'])).toEqual(['admin'])
  })

  test('normalises every non-permission shape to undeclared', () => {
    for (const bad of [undefined, null, '', 'yes', 0, {}, [1, 2], [{ role: 'x' }]]) {
      expect(toPermissionValue(bad)).toBeUndefined()
    }
  })
})

describe('the one-rung predicates', () => {
  test('isOpenToEveryone is TRUE only for `all`', () => {
    expect(isOpenToEveryone('all')).toBe(true)
    expect(isOpenToEveryone('authenticated')).toBe(false)
    expect(isOpenToEveryone(['admin'])).toBe(false)
    expect(isOpenToEveryone(undefined)).toBe(false)
  })

  test('requiresOnlyASession is TRUE only for `authenticated`', () => {
    expect(requiresOnlyASession('authenticated')).toBe(true)
    expect(requiresOnlyASession('all')).toBe(false)
    expect(requiresOnlyASession(undefined)).toBe(false)
  })

  test('classifyPermissionRung labels all four shapes', () => {
    expect(classifyPermissionRung(undefined)).toBe('undeclared')
    expect(classifyPermissionRung('all')).toBe('everyone')
    expect(classifyPermissionRung('authenticated')).toBe('any-session')
    expect(classifyPermissionRung(['admin'])).toBe('roles')
  })

  test('isAdminRole accepts undefined and answers false', () => {
    expect(isAdminRole('admin')).toBe(true)
    expect(isAdminRole('member')).toBe(false)
    expect(isAdminRole(undefined)).toBe(false)
  })
})

describe('an admin-equivalent caller (the app top role)', () => {
  const TOP = { role: 'engineer', adminEquivalent: true }
  const NOT_TOP = { role: 'engineer', adminEquivalent: false }

  test('passes the admin-only undeclared policy, as admin does', () => {
    const adminOnly = policy({
      whenUndeclared: ADMIN_ONLY_WHEN_UNDECLARED,
      adminOverride: 'admin-outranks-role-list',
    })
    expect(permits(evaluatePermission(undefined, TOP, adminOnly))).toBe(true)
    expect(permits(evaluatePermission(undefined, NOT_TOP, adminOnly))).toBe(false)
  })

  test('outranks a role list the admin override covers', () => {
    expect(permits(evaluatePermission(['member'], TOP, OPEN))).toBe(true)
    expect(permits(evaluatePermission(['member'], NOT_TOP, OPEN))).toBe(false)
  })

  test('is not admitted where the site declares no admin override', () => {
    const noOverride = policy({
      whenUndeclared: DENY_WHEN_UNDECLARED,
      adminOverride: 'no-admin-override',
    })
    expect(permits(evaluatePermission(['member'], TOP, noOverride))).toBe(false)
  })
})

describe('roles nobody vouched for fail closed', () => {
  const NON_VIEWER = policy({
    whenUndeclared: ANY_NON_VIEWER_WHEN_UNDECLARED,
    adminOverride: 'admin-outranks-role-list',
  })

  test('the bare-table default holds for declared roles other than viewer', () => {
    expect(holdsDefaultGrant('member')).toBe(true)
    expect(holdsDefaultGrant('editor')).toBe(true)
    expect(holdsDefaultGrant('viewer')).toBe(false)
  })

  test('an empty, unresolved, ungranted or signed-out role takes no default', () => {
    expect(holdsDefaultGrant('')).toBe(false)
    expect(holdsDefaultGrant(undefined)).toBe(false)
    expect(holdsDefaultGrant(NO_GRANT_ROLE)).toBe(false)
    expect(holdsDefaultGrant(SIGNED_OUT_VISITOR_ROLE)).toBe(false)
    expect(under(NON_VIEWER, { role: NO_GRANT_ROLE })).toBe(false)
    expect(under(NON_VIEWER, { role: '' })).toBe(false)
  })

  test('a caller with no granting role still holds the session-wide rungs', () => {
    const caller = { role: NO_GRANT_ROLE }
    expect(permits(evaluatePermission('authenticated', caller, OPEN))).toBe(true)
    expect(permits(evaluatePermission(['member'], caller, OPEN))).toBe(false)
  })

  test('a signed-out visitor is anonymous on a declared grant', () => {
    const visitor = { role: SIGNED_OUT_VISITOR_ROLE }
    expect(evaluatePermission('all', visitor, OPEN)).toEqual({ kind: 'allow' })
    expect(evaluatePermission('authenticated', visitor, OPEN)).toEqual({ kind: 'unauthorized' })
    expect(evaluatePermission(['guest'], visitor, OPEN)).toEqual({ kind: 'denied' })
  })
})

describe('matchesRoleList — an admin entry and the admin-equivalent caller', () => {
  test('an admin entry admits a caller marked admin-equivalent', () => {
    expect(matchesRoleList(['admin'], { role: 'engineer', adminEquivalent: true })).toBe(true)
  })

  test('an admin entry denies the same role when it is not admin-equivalent', () => {
    expect(matchesRoleList(['admin'], { role: 'engineer' })).toBe(false)
  })

  test('a list that does not name admin still denies an admin-equivalent caller', () => {
    expect(matchesRoleList(['editor'], { role: 'engineer', adminEquivalent: true })).toBe(false)
    expect(matchesRoleList(['editor'], { role: 'admin' })).toBe(false)
  })

  test('an unresolved role matches nothing, even marked admin-equivalent', () => {
    expect(matchesRoleList(['admin'], { adminEquivalent: true })).toBe(false)
  })
})
