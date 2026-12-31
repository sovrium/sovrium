/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  evaluateFieldPermissions,
  hasCreatePermission,
  hasDeletePermission,
  hasUpdatePermission,
  hasInlineEditDefault,
  hasInlineEditDefaultForRoles,
  hasReadPermission,
  hasCommentPermission,
  readOpensToEveryone,
  hasReadPermissionForRoles,
  hasReadPermissionForCaller,
  hasCreatePermissionForRoles,
  hasUpdatePermissionForRoles,
  hasDeletePermissionForRoles,
  hasCommentPermissionForRoles,
  resolveInheritedPermissions,
  hasOperationPermission,
  forRoles,
  OPERATION_RULES,
} from './permission-evaluator-service'

describe('evaluateFieldPermissions', () => {
  test('should return empty object for undefined field permissions', () => {
    const result = evaluateFieldPermissions(undefined, 'member', false)
    expect(result).toEqual({})
  })

  test('should evaluate field-level read/write for admin', () => {
    const fieldPerms = [
      { field: 'email', read: ['admin'] as string[], write: ['admin'] as string[] },
    ]
    const result = evaluateFieldPermissions(fieldPerms, 'admin', true)
    expect(result.email).toEqual({ read: true, write: true })
  })

  test('should deny field access for unauthorized role', () => {
    const fieldPerms = [
      { field: 'salary', read: ['admin'] as string[], write: ['admin'] as string[] },
    ]
    const result = evaluateFieldPermissions(fieldPerms, 'viewer', false)
    expect(result.salary).toEqual({ read: false, write: false })
  })
})

describe('hasCreatePermission', () => {
  test('should always grant create for admin role', () => {
    expect(hasCreatePermission(undefined, 'admin')).toBe(true)
  })

  test('should deny create for viewer by default', () => {
    expect(hasCreatePermission({ name: 'tasks' }, 'viewer')).toBe(false)
  })

  test('should grant create for member by default', () => {
    expect(hasCreatePermission({ name: 'tasks' }, 'member')).toBe(true)
  })

  test('should respect role array permissions', () => {
    const table = { name: 'tasks', permissions: { create: ['editor'] } }
    expect(hasCreatePermission(table, 'editor')).toBe(true)
    expect(hasCreatePermission(table, 'member')).toBe(false)
  })
})

describe('hasInlineEditDefault', () => {
  test('follows a declared update grant, in both directions', () => {
    const closed = { name: 'orders', permissions: { read: 'all', update: ['admin'] } }
    const open = { name: 'orders_open', permissions: { read: 'all', update: 'all' } }
    expect(hasInlineEditDefault(closed, 'member')).toBe(false)
    expect(hasInlineEditDefault(open, 'member')).toBe(true)
  })

  test('withholds the default when the table declares no update grant', () => {
    // The point of departure from `hasUpdatePermission`, which reads an omitted
    // operation as open to every non-viewer. An absent grant is not a permission
    // to follow, so there is no default to derive and the grid stays read-only.
    expect(hasUpdatePermission({ name: 'tasks' }, 'member')).toBe(true)
    expect(hasInlineEditDefault({ name: 'tasks' }, 'member')).toBe(false)
    expect(hasInlineEditDefault(undefined, 'member')).toBe(false)
  })

  test('admin outranks a role list, but not an absent grant', () => {
    const listed = { name: 'orders', permissions: { update: ['engineer'] } }
    expect(hasInlineEditDefault(listed, 'admin')).toBe(true)
    expect(hasInlineEditDefault(listed, 'engineer')).toBe(true)
    expect(hasInlineEditDefault(listed, 'member')).toBe(false)
    // No `update` key at all: the table opted out of role-based update gating,
    // so even an admin derives no affordance from it.
    expect(hasInlineEditDefault({ name: 'tasks' }, 'admin')).toBe(false)
  })

  test('is never broader than hasUpdatePermission', () => {
    const cases: readonly Parameters<typeof hasUpdatePermission>[0][] = [
      { name: 'a', permissions: { update: 'all' } },
      { name: 'b', permissions: { update: ['engineer'] } },
      { name: 'c', permissions: {} },
      { name: 'd' },
    ]
    const roles = ['admin', 'member', 'viewer', 'engineer', '']
    cases.forEach((table) => {
      roles.forEach((role) => {
        if (hasInlineEditDefault(table, role)) {
          expect(hasUpdatePermission(table, role)).toBe(true)
        }
      })
    })
  })

  test('honours inheritance when resolving the declared grant', () => {
    const allTables = [
      { name: 'base', permissions: { update: ['engineer'] } },
      { name: 'child', permissions: { inherit: 'base' } },
    ]
    expect(hasInlineEditDefault(allTables[1], 'engineer', allTables)).toBe(true)
    expect(hasInlineEditDefault(allTables[1], 'member', allTables)).toBe(false)
  })
})

describe('hasDeletePermission', () => {
  test('should always grant delete for admin role', () => {
    expect(hasDeletePermission(undefined, 'admin')).toBe(true)
  })

  test('should deny delete for viewer by default', () => {
    expect(hasDeletePermission({ name: 'tasks' }, 'viewer')).toBe(false)
  })

  test('should grant delete for member by default', () => {
    expect(hasDeletePermission({ name: 'tasks' }, 'member')).toBe(true)
  })
})

describe('hasUpdatePermission', () => {
  test('should always grant update for admin role', () => {
    expect(hasUpdatePermission(undefined, 'admin')).toBe(true)
  })

  test('should deny update for viewer by default', () => {
    expect(hasUpdatePermission({ name: 'tasks' }, 'viewer')).toBe(false)
  })

  test('should grant update for member by default', () => {
    expect(hasUpdatePermission({ name: 'tasks' }, 'member')).toBe(true)
  })

  test('should respect role array permissions', () => {
    const table = { name: 'tasks', permissions: { update: ['editor'] } }
    expect(hasUpdatePermission(table, 'editor')).toBe(true)
    expect(hasUpdatePermission(table, 'member')).toBe(false)
  })
})

describe('hasReadPermission', () => {
  test('should always grant read for admin role', () => {
    expect(hasReadPermission(undefined, 'admin')).toBe(true)
  })

  test('should deny read for viewer by default', () => {
    expect(hasReadPermission({ name: 'tasks' }, 'viewer')).toBe(false)
  })

  test('should grant read for member by default', () => {
    expect(hasReadPermission({ name: 'tasks' }, 'member')).toBe(true)
  })

  test('should grant read when set to "all"', () => {
    const table = { name: 'public', permissions: { read: 'all' } }
    expect(hasReadPermission(table, 'viewer')).toBe(true)
  })

  test('should grant read when set to "authenticated"', () => {
    const table = { name: 'members', permissions: { read: 'authenticated' } }
    expect(hasReadPermission(table, 'viewer')).toBe(true)
  })
})

describe('readOpensToEveryone', () => {
  test("is true only for a resolved 'all' read", () => {
    expect(readOpensToEveryone({ name: 'posts', permissions: { read: 'all' } })).toBe(true)
    expect(readOpensToEveryone({ name: 'posts', permissions: { read: 'authenticated' } })).toBe(
      false
    )
    expect(readOpensToEveryone({ name: 'posts', permissions: { read: ['member'] } })).toBe(false)
    expect(readOpensToEveryone({ name: 'posts' })).toBe(false)
  })

  test("follows inheritance to the parent's 'all'", () => {
    const parent = { name: 'posts', permissions: { read: 'all' as const } }
    const child = { name: 'comments', permissions: { inherit: 'posts' } }
    expect(readOpensToEveryone(child, [parent, child])).toBe(true)
  })
})

describe('hasCommentPermission (DEC-046)', () => {
  test('returns false for an undefined table', () => {
    expect(hasCommentPermission(undefined, 'member')).toBe(false)
  })

  test('a declared comment grant is enforced — a role in the grant is allowed', () => {
    const table = { name: 'discussions', permissions: { comment: ['admin', 'member'] as string[] } }
    expect(hasCommentPermission(table, 'member')).toBe(true)
  })

  test('a role NOT in the comment grant is denied even if it can read', () => {
    const table = {
      name: 'admin_notes',
      permissions: { read: ['admin', 'member'] as string[], comment: ['admin'] as string[] },
    }
    expect(hasCommentPermission(table, 'member')).toBe(false)
  })

  test('admin overrides a restrictive comment grant', () => {
    const table = { name: 'admin_notes', permissions: { comment: ['engineer'] as string[] } }
    expect(hasCommentPermission(table, 'admin')).toBe(true)
  })

  test('comment set to "all" grants everyone', () => {
    const table = { name: 'open', permissions: { comment: 'all' as const } }
    expect(hasCommentPermission(table, 'viewer')).toBe(true)
  })

  test('comment set to "authenticated" grants any signed-in role', () => {
    const table = { name: 'members', permissions: { comment: 'authenticated' as const } }
    expect(hasCommentPermission(table, 'viewer')).toBe(true)
  })

  test('a `comments` block with no comment grant marks a commentable surface', () => {
    const table = { name: 'discussions', comments: { threading: true } }
    expect(hasCommentPermission(table, 'member')).toBe(true)
  })

  test('an explicit permissions block with neither a comment grant nor a comments block is non-commentable (post-it)', () => {
    const table = {
      name: 'pains',
      permissions: { read: ['member'] as string[], create: ['member'] as string[] },
    }
    expect(hasCommentPermission(table, 'member')).toBe(false)
  })

  test('a table with no permissions block at all stays commentable (legacy fully-open default)', () => {
    expect(hasCommentPermission({ name: 'tasks' }, 'member')).toBe(true)
  })
})

describe('resolveInheritedPermissions', () => {
  test('should return undefined when table has no permissions', () => {
    const result = resolveInheritedPermissions({ name: 'tasks' }, [])
    expect(result).toBeUndefined()
  })

  test('should return own permissions when no inherit', () => {
    const table = { name: 'tasks', permissions: { read: ['member'] as string[] } }
    const result = resolveInheritedPermissions(table, [table])
    expect(result).toEqual({ read: ['member'] })
  })

  test('should merge parent permissions via inherit', () => {
    const parent = {
      name: 'projects',
      permissions: { read: ['member'] as string[], create: ['admin'] as string[] },
    }
    const child = {
      name: 'tasks',
      permissions: { inherit: 'projects', update: ['editor'] as string[] },
    }
    const result = resolveInheritedPermissions(child, [parent, child])
    expect(result?.read).toEqual(['member'])
    expect(result?.update).toEqual(['editor'])
    expect(result?.create).toEqual(['admin'])
  })

  test('should handle circular inheritance gracefully', () => {
    // When A inherits from B and B inherits from A, the circular detection
    // in the inner call returns undefined, causing the outer call to fall back
    // to merging with B's own permissions (which have all undefined fields)
    const a = { name: 'A', permissions: { inherit: 'B' } }
    const b = { name: 'B', permissions: { inherit: 'A' } }
    const result = resolveInheritedPermissions(a, [a, b])
    expect(result).toBeDefined()
  })

  test('should return undefined when parent table not found', () => {
    const table = { name: 'tasks', permissions: { inherit: 'nonexistent' } }
    const result = resolveInheritedPermissions(table, [table])
    expect(result).toBeUndefined()
  })
})

describe('group-aware permission evaluators (most-permissive-wins)', () => {
  describe('hasCreatePermissionForRoles', () => {
    test('grants access when the role matches', () => {
      const table = { name: 'campaigns', permissions: { create: ['admin'] as string[] } }
      expect(hasCreatePermissionForRoles(table, ['admin'])).toBe(true)
    })

    test('grants access when a group matches even if the role does not', () => {
      const table = {
        name: 'campaigns',
        permissions: { create: ['admin', 'group:marketing'] as string[] },
      }
      expect(hasCreatePermissionForRoles(table, ['member', 'group:marketing'])).toBe(true)
    })

    test('denies access when neither the role nor any group matches', () => {
      const table = {
        name: 'campaigns',
        permissions: { create: ['group:marketing'] as string[] },
      }
      expect(hasCreatePermissionForRoles(table, ['member', 'group:finance'])).toBe(false)
    })

    test('grants access to admin regardless of declared groups', () => {
      const table = {
        name: 'campaigns',
        permissions: { create: ['group:marketing'] as string[] },
      }
      expect(hasCreatePermissionForRoles(table, ['admin'])).toBe(true)
    })
  })

  describe('hasReadPermissionForRoles', () => {
    test('grants access when a group matches', () => {
      const table = {
        name: 'invoices',
        permissions: { read: ['admin', 'group:finance'] as string[] },
      }
      expect(hasReadPermissionForRoles(table, ['member', 'group:finance'])).toBe(true)
    })

    test('denies access when no group matches and role lacks read', () => {
      const table = {
        name: 'invoices',
        permissions: { read: ['admin', 'group:finance'] as string[] },
      }
      expect(hasReadPermissionForRoles(table, ['member'])).toBe(false)
    })

    test('grants access via the role alone (most-permissive-wins)', () => {
      const table = { name: 'articles', permissions: { read: ['member'] as string[] } }
      expect(hasReadPermissionForRoles(table, ['member', 'group:editors'])).toBe(true)
    })

    test("honours 'all' permission for any role set", () => {
      const table = { name: 'public', permissions: { read: 'all' as const } }
      expect(hasReadPermissionForRoles(table, ['viewer'])).toBe(true)
    })
  })

  describe('hasUpdatePermissionForRoles', () => {
    test('grants access when a group matches', () => {
      const table = { name: 'articles', permissions: { update: ['group:editors'] as string[] } }
      expect(hasUpdatePermissionForRoles(table, ['member', 'group:editors'])).toBe(true)
    })

    test('denies access when no role nor group matches', () => {
      const table = { name: 'articles', permissions: { update: ['group:editors'] as string[] } }
      expect(hasUpdatePermissionForRoles(table, ['member'])).toBe(false)
    })
  })

  describe('hasDeletePermissionForRoles', () => {
    test('grants access when a group matches', () => {
      const table = { name: 'articles', permissions: { delete: ['group:admins'] as string[] } }
      expect(hasDeletePermissionForRoles(table, ['member', 'group:admins'])).toBe(true)
    })

    test('denies access when no role nor group matches', () => {
      const table = { name: 'articles', permissions: { delete: ['group:admins'] as string[] } }
      expect(hasDeletePermissionForRoles(table, ['member'])).toBe(false)
    })
  })

  describe('a member admitted by her group beside an admin-only role list', () => {
    const quotes = {
      name: 'quotes',
      permissions: {
        update: ['admin', 'group:closers'] as string[],
        delete: ['admin', 'group:closers'] as string[],
      },
    }

    test('lets a member of the group update and delete, judged on her role and memberships', () => {
      expect(hasUpdatePermissionForRoles(quotes, ['member', 'group:closers'])).toBe(true)
      expect(hasDeletePermissionForRoles(quotes, ['member', 'group:closers'])).toBe(true)
    })

    test('reads memberships handed to the bare-name evaluator as bare names only', () => {
      expect(hasDeletePermission(quotes, 'member', undefined, ['closers'])).toBe(true)
      expect(hasDeletePermission(quotes, 'member', undefined, ['group:closers'])).toBe(false)
    })

    test('refuses a member outside the group', () => {
      expect(hasUpdatePermissionForRoles(quotes, ['member', 'group:support'])).toBe(false)
      expect(hasDeletePermissionForRoles(quotes, ['member'])).toBe(false)
    })
  })

  describe('a viewer never writes through a group or an assignment role', () => {
    const grant = ['customer-admin', 'group:ops'] as string[]
    const table = {
      name: 'cases',
      permissions: { read: grant, create: grant, update: grant, delete: grant },
    }

    test('a group or assignment grant still opens the table to her read', () => {
      expect(hasReadPermissionForRoles(table, ['viewer', 'group:ops'])).toBe(true)
      expect(hasReadPermissionForRoles(table, ['viewer', 'customer-admin'])).toBe(true)
    })

    test('the same grant lets her neither create, update nor delete', () => {
      for (const roles of [
        ['viewer', 'group:ops'],
        ['viewer', 'customer-admin'],
      ]) {
        expect(hasCreatePermissionForRoles(table, roles)).toBe(false)
        expect(hasUpdatePermissionForRoles(table, roles)).toBe(false)
        expect(hasDeletePermissionForRoles(table, roles)).toBe(false)
        expect(hasInlineEditDefaultForRoles(table, roles)).toBe(false)
      }
    })

    test('a member holding the same grants writes', () => {
      expect(hasDeletePermissionForRoles(table, ['member', 'group:ops'])).toBe(true)
      expect(hasCreatePermissionForRoles(table, ['member', 'customer-admin'])).toBe(true)
    })

    test('a grant naming viewer itself still admits her', () => {
      const named = { name: 'tasks', permissions: { read: ['viewer'], delete: ['viewer'] } }
      expect(hasDeletePermissionForRoles(named, ['viewer', 'group:ops'])).toBe(true)
    })
  })

  describe('hasCommentPermissionForRoles', () => {
    /**
     * The comment branch matches a `group:<name>` grant entry against the
     * caller's memberships, as read, create, update and delete do: one config
     * key, one answer.
     *
     * Dialect-independent by construction: this is pure domain code, so the
     * proof lives here as well as in the Postgres-only E2E spec.
     */
    test('grants comment access when only a group grant names the caller', () => {
      const table = {
        name: 'discussions',
        comments: { threading: true },
        permissions: { comment: ['admin', 'group:ops'] as string[] },
      }
      expect(hasCommentPermissionForRoles(table, ['member', 'group:ops'])).toBe(true)
    })

    test('agrees with its four siblings on the same grant list', () => {
      const grant = ['admin', 'group:ops'] as string[]
      const effectiveRoles = ['member', 'group:ops']
      const table = {
        name: 'discussions',
        comments: { threading: true },
        permissions: {
          read: grant,
          create: grant,
          update: grant,
          delete: grant,
          comment: grant,
        },
      }
      expect([
        hasReadPermissionForRoles(table, effectiveRoles),
        hasCreatePermissionForRoles(table, effectiveRoles),
        hasUpdatePermissionForRoles(table, effectiveRoles),
        hasDeletePermissionForRoles(table, effectiveRoles),
        hasCommentPermissionForRoles(table, effectiveRoles),
      ]).toEqual([true, true, true, true, true])
    })

    test('denies comment access when the caller belongs to a different group', () => {
      const table = {
        name: 'discussions',
        comments: { threading: true },
        permissions: { comment: ['group:ops'] as string[] },
      }
      expect(hasCommentPermissionForRoles(table, ['member', 'group:finance'])).toBe(false)
    })

    test('grants comment access to admin regardless of declared groups', () => {
      const table = {
        name: 'discussions',
        comments: { threading: true },
        permissions: { comment: ['group:ops'] as string[] },
      }
      expect(hasCommentPermissionForRoles(table, ['admin'])).toBe(true)
    })
  })

  describe('role vs membership are not interchangeable', () => {
    /**
     * A `group:` entry names a MEMBERSHIP, so holding the literal string
     * `'group:ops'` as a ROLE does not satisfy a grant of `['group:ops']`.
     */
    test('a bare role spelled like a group reference does not satisfy a group grant', () => {
      const table = { name: 'articles', permissions: { read: ['group:ops'] as string[] } }
      expect(hasReadPermission(table, 'group:ops')).toBe(false)
    })

    /**
     * Membership alone must not promote a caller past the viewer default. A
     * table with no `permissions` block at all grants nothing to any group, so
     * a viewer who happens to belong to one stays denied — a fold that put the
     * pseudo-role `'group:ops'` in the role slot would answer `true` here,
     * because it is not the string `'viewer'` and falls through to the
     * omitted-operation default.
     */
    test('group membership does not lift the viewer default on an ungated table', () => {
      const table = { name: 'articles' }
      expect(hasReadPermissionForRoles(table, ['viewer', 'group:ops'])).toBe(false)
      expect(hasReadPermissionForRoles(table, ['viewer'])).toBe(false)
      expect(hasReadPermissionForRoles(table, ['member', 'group:ops'])).toBe(true)
    })

    test('an empty effective-roles list denies', () => {
      const table = { name: 'articles', permissions: { read: 'all' as const } }
      expect(hasReadPermissionForRoles(table, [])).toBe(false)
    })

    test('a memberships-only list is still evaluated against the group half', () => {
      const table = { name: 'articles', permissions: { read: ['group:ops'] as string[] } }
      expect(hasReadPermissionForRoles(table, ['group:ops'])).toBe(true)
      expect(hasReadPermissionForRoles(table, ['group:finance'])).toBe(false)
    })
  })

  describe('hasInlineEditDefaultForRoles', () => {
    test('offers the affordance when only a group grant names the caller', () => {
      const table = { name: 'articles', permissions: { update: ['group:editors'] as string[] } }
      expect(hasInlineEditDefaultForRoles(table, ['member', 'group:editors'])).toBe(true)
      expect(hasInlineEditDefaultForRoles(table, ['member', 'group:ops'])).toBe(false)
    })

    test('withholds the affordance when the table declares no update grant', () => {
      const table = { name: 'articles', permissions: { update: undefined } }
      expect(hasInlineEditDefaultForRoles(table, ['member', 'group:editors'])).toBe(false)
    })
  })
})

describe('the admin override reads the app role ladder', () => {
  const invoices = {
    name: 'invoices',
    permissions: {
      read: ['staff'],
      create: ['staff'],
      update: ['staff'],
      delete: ['staff'],
      comment: ['staff'],
    },
  }
  const app = {
    auth: {
      roles: [
        { name: 'engineer', level: 80 },
        { name: 'staff', level: 20 },
      ],
    },
    tables: [invoices],
  }

  test('the top role outranks every grant when the scope is the app', () => {
    expect(hasReadPermission(invoices, 'engineer', app)).toBe(true)
    expect(hasCreatePermission(invoices, 'engineer', app)).toBe(true)
    expect(hasUpdatePermission(invoices, 'engineer', app)).toBe(true)
    expect(hasDeletePermission(invoices, 'engineer', app)).toBe(true)
    expect(hasCommentPermission(invoices, 'engineer', app)).toBe(true)
    expect(hasReadPermissionForRoles(invoices, ['engineer'], app)).toBe(true)
    expect(hasDeletePermissionForRoles(invoices, ['engineer'], app)).toBe(true)
  })

  test('a bare table list keeps the built-in admin as the only override', () => {
    expect(hasReadPermission(invoices, 'engineer', [invoices])).toBe(false)
    expect(hasReadPermission(invoices, 'admin', [invoices])).toBe(true)
  })

  test('a lower custom role and a member are still judged on the grant', () => {
    expect(hasReadPermission(invoices, 'staff', app)).toBe(true)
    expect(hasReadPermission(invoices, 'member', app)).toBe(false)
    expect(hasCreatePermissionForRoles(invoices, ['member'], app)).toBe(false)
  })

  test('the built-in admin still outranks every grant in an app with a top custom role', () => {
    expect(hasUpdatePermission(invoices, 'admin', app)).toBe(true)
  })
})

const withAuth = (tables: readonly { name: string; permissions?: unknown }[]) =>
  ({ auth: {}, tables }) as unknown as Parameters<typeof hasReadPermissionForCaller>[2]

describe('hasReadPermissionForCaller', () => {
  const signedIn = { name: 'venues', permissions: { read: 'authenticated' as const } }
  const open = { name: 'boards', permissions: { read: 'all' as const } }
  const undeclared = { name: 'notes', permissions: {} }
  const visitor = { effectiveRoles: ['guest'], signedOut: true }

  test('a signed-out visitor reads a table open to everyone', () => {
    expect(hasReadPermissionForCaller(open, visitor, withAuth([open]))).toBe(true)
  })

  test('a signed-out visitor does not read a table only signed-in people read', () => {
    expect(hasReadPermissionForRoles(signedIn, ['guest'], withAuth([signedIn]))).toBe(true)
    expect(hasReadPermissionForCaller(signedIn, visitor, withAuth([signedIn]))).toBe(false)
  })

  test('a signed-out visitor does not read a table whose read is undeclared', () => {
    expect(hasReadPermissionForCaller(undeclared, visitor, withAuth([undeclared]))).toBe(false)
  })

  test('the read is judged as resolved through `inherit`', () => {
    const child = { name: 'pins', permissions: { inherit: 'boards' } }
    const shut = { name: 'memos', permissions: { inherit: 'venues' } }
    const scope = withAuth([open, signedIn, child, shut])
    expect(hasReadPermissionForCaller(child, visitor, scope)).toBe(true)
    expect(hasReadPermissionForCaller(shut, visitor, scope)).toBe(false)
  })

  test('a signed-in caller is judged by the ordinary evaluator', () => {
    const member = { effectiveRoles: ['member'], signedOut: false }
    expect(hasReadPermissionForCaller(signedIn, member, withAuth([signedIn]))).toBe(true)
  })

  test('a member signed in under a role the app calls guest is a signed-in caller', () => {
    const guestNamedMember = { effectiveRoles: ['guest'], signedOut: false }
    expect(hasReadPermissionForCaller(signedIn, guestNamedMember, withAuth([signedIn]))).toBe(true)
    expect(hasReadPermissionForCaller(undeclared, guestNamedMember, withAuth([undeclared]))).toBe(
      true
    )
  })

  test('an app without sign-in admits its visitor only where read is all', () => {
    const scope = { tables: [signedIn, open] } as unknown as Parameters<
      typeof hasReadPermissionForCaller
    >[2]
    expect(hasReadPermissionForCaller(signedIn, visitor, scope)).toBe(false)
    expect(hasReadPermissionForCaller(open, visitor, scope)).toBe(true)
  })
})

describe('hasOperationPermission', () => {
  const tables = [
    { name: 'open', permissions: { read: 'all', create: 'authenticated' } },
    { name: 'listed', permissions: { update: ['editor', 'group:ops'], delete: ['viewer'] } },
    { name: 'bare' },
    { name: 'post_it', permissions: { read: ['member'] } },
    { name: 'commented', comments: {}, permissions: { read: ['member'] } },
    { name: 'locked', permissions: { delete: ['member'], override: { admin: { delete: true } } } },
    { name: 'orphan', permissions: { inherit: 'missing' } },
  ] as const
  test('declares one rule per table operation', () => {
    expect(Object.keys(OPERATION_RULES).toSorted()).toEqual(
      ['comment', 'create', 'delete', 'export', 'read', 'update'].toSorted()
    )
  })

  test('export follows read when omitted, and never admits anyone read refuses', () => {
    const narrowed = {
      name: 'invoices',
      permissions: { read: ['member', 'billing'], export: ['billing'] },
    }
    const wider = { name: 'wide', permissions: { read: ['member'], export: 'all' } }
    const followsRead = { name: 'plain', permissions: { read: ['member'] } }
    expect(hasOperationPermission('export', narrowed, { role: 'billing' })).toBe(true)
    expect(hasOperationPermission('export', narrowed, { role: 'member' })).toBe(false)
    expect(hasOperationPermission('export', narrowed, { role: 'admin' })).toBe(true)
    expect(hasOperationPermission('export', wider, { role: 'editor' })).toBe(false)
    expect(hasOperationPermission('export', followsRead, { role: 'member' })).toBe(true)
    expect(hasOperationPermission('export', followsRead, { role: 'viewer' })).toBe(false)
  })

  test('an open literal, an allowlist and the default each decide in their turn', () => {
    expect(hasOperationPermission('read', tables[0], { role: 'viewer' })).toBe(true)
    expect(hasOperationPermission('update', tables[1], { role: 'editor' })).toBe(true)
    expect(hasOperationPermission('update', tables[1], { role: 'member', groups: ['ops'] })).toBe(
      true
    )
    expect(hasOperationPermission('update', tables[1], { role: 'member' })).toBe(false)
    expect(hasOperationPermission('delete', tables[1], { role: 'viewer' })).toBe(true)
    expect(hasOperationPermission('create', tables[2], { role: 'member' })).toBe(true)
    expect(hasOperationPermission('create', tables[2], { role: 'viewer' })).toBe(false)
  })

  test('an inheritance that does not resolve denies every non-admin', () => {
    const scope = tables as unknown as Parameters<typeof hasOperationPermission>[3]
    expect(hasOperationPermission('read', tables[6], { role: 'member' }, scope)).toBe(false)
    expect(hasOperationPermission('read', tables[6], { role: 'admin' }, scope)).toBe(true)
  })

  test('comment is open on a bare table, closed on a gated one without a comments block', () => {
    expect(hasOperationPermission('comment', tables[2], { role: 'viewer' })).toBe(true)
    expect(hasOperationPermission('comment', tables[3], { role: 'member' })).toBe(false)
    expect(hasOperationPermission('comment', tables[4], { role: 'member' })).toBe(true)
  })

  test('the admin-scoped delete override refuses every non-admin, not the admin', () => {
    const locked = tables[5]
    expect(hasOperationPermission('delete', locked, { role: 'member' })).toBe(false)
    expect(hasOperationPermission('delete', locked, { role: 'admin' })).toBe(true)
  })

  test('comment has no admin early answer: a missing table refuses even the admin', () => {
    expect(hasOperationPermission('comment', undefined, { role: 'admin' })).toBe(false)
    expect(hasOperationPermission('read', undefined, { role: 'admin' })).toBe(true)
  })

  test('forRoles folds a write over the viewer account role alone, a read over every role', () => {
    const editable = tables[1]
    expect(forRoles('update')(editable, ['viewer', 'group:ops'])).toBe(false)
    expect(forRoles('update')(editable, ['member', 'group:ops'])).toBe(true)
    expect(forRoles('read')(tables[3], ['viewer', 'member'])).toBe(true)
  })
})
