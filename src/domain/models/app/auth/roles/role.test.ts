/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  BUILT_IN_ROLES,
  BUILT_IN_ROLE_LEVELS,
  BuiltInRoleSchema,
  RoleNameSchema,
  RoleDefinitionSchema,
  RolesConfigSchema,
  DefaultRoleSchema,
  resolveAdminRole,
  isAdminEquivalent,
  resolveDashboardTier,
  isAdminTier,
  canEditOperations,
  ADMIN_TIER_ROLE_NAMES,
  assignableRoleNames,
  isAssignableRole,
  canInviteRole,
  adminTierRoleNames,
} from './role'

describe('BUILT_IN_ROLES', () => {
  test('should contain exactly 3 roles', () => {
    expect(BUILT_IN_ROLES).toHaveLength(3)
  })

  test('should contain admin, member, viewer', () => {
    expect(BUILT_IN_ROLES).toEqual(['admin', 'member', 'viewer'])
  })

  test('should not contain owner', () => {
    expect(BUILT_IN_ROLES).not.toContain('owner')
  })
})

describe('BUILT_IN_ROLE_LEVELS', () => {
  test('should assign admin the highest level', () => {
    expect(BUILT_IN_ROLE_LEVELS['admin']).toBe(80)
  })

  test('should assign member a middle level', () => {
    expect(BUILT_IN_ROLE_LEVELS['member']).toBe(40)
  })

  test('should assign viewer the lowest level', () => {
    expect(BUILT_IN_ROLE_LEVELS['viewer']).toBe(10)
  })

  test('should have correct hierarchy ordering', () => {
    expect(BUILT_IN_ROLE_LEVELS['admin']).toBeGreaterThan(BUILT_IN_ROLE_LEVELS['member']!)
    expect(BUILT_IN_ROLE_LEVELS['member']).toBeGreaterThan(BUILT_IN_ROLE_LEVELS['viewer']!)
  })
})

describe('BuiltInRoleSchema', () => {
  test('should accept admin', () => {
    expect(Schema.decodeSync(BuiltInRoleSchema)('admin')).toBe('admin')
  })

  test('should accept member', () => {
    expect(Schema.decodeSync(BuiltInRoleSchema)('member')).toBe('member')
  })

  test('should accept viewer', () => {
    expect(Schema.decodeSync(BuiltInRoleSchema)('viewer')).toBe('viewer')
  })

  test('should reject owner', () => {
    expect(() => Schema.decodeUnknownSync(BuiltInRoleSchema)('owner')).toThrow()
  })

  test('should reject unknown role', () => {
    expect(() => Schema.decodeUnknownSync(BuiltInRoleSchema)('superadmin')).toThrow()
  })
})

describe('RoleNameSchema', () => {
  describe('valid names', () => {
    test('should accept simple lowercase name', () => {
      expect(Schema.decodeSync(RoleNameSchema)('editor')).toBe('editor')
    })

    test('should accept name with hyphens', () => {
      expect(Schema.decodeSync(RoleNameSchema)('content-manager')).toBe('content-manager')
    })

    test('should accept name with numbers', () => {
      expect(Schema.decodeSync(RoleNameSchema)('tier2-support')).toBe('tier2-support')
    })
  })

  describe('invalid names', () => {
    test('should reject uppercase', () => {
      expect(() => Schema.decodeSync(RoleNameSchema)('Editor')).toThrow()
    })

    test('should reject starting with number', () => {
      expect(() => Schema.decodeSync(RoleNameSchema)('123role')).toThrow()
    })

    test('should reject spaces', () => {
      expect(() => Schema.decodeSync(RoleNameSchema)('my role')).toThrow()
    })

    test('should reject underscores', () => {
      expect(() => Schema.decodeSync(RoleNameSchema)('my_role')).toThrow()
    })

    test('should reject empty string', () => {
      expect(() => Schema.decodeSync(RoleNameSchema)('')).toThrow()
    })
  })
})

describe('RoleDefinitionSchema', () => {
  test('should accept minimal definition', () => {
    const input = { name: 'editor' }
    const result = Schema.decodeSync(RoleDefinitionSchema)(input)
    expect(result.name).toBe('editor')
  })

  test('should accept full definition', () => {
    const input = { name: 'editor', description: 'Can edit content', level: 30 }
    const result = Schema.decodeSync(RoleDefinitionSchema)(input)
    expect(result).toEqual(input)
  })

  test('should reject missing name', () => {
    expect(() =>
      Schema.decodeUnknownSync(RoleDefinitionSchema)({ description: 'No name' })
    ).toThrow()
  })

  test('should reject invalid name format', () => {
    expect(() => Schema.decodeSync(RoleDefinitionSchema)({ name: 'Invalid Name' })).toThrow()
  })
})

describe('RolesConfigSchema', () => {
  describe('valid configurations', () => {
    test('should accept empty array', () => {
      const result = Schema.decodeSync(RolesConfigSchema)([])
      expect(result).toEqual([])
    })

    test('should accept single custom role', () => {
      const input = [{ name: 'editor', level: 30 }]
      const result = Schema.decodeSync(RolesConfigSchema)(input)
      expect(result).toHaveLength(1)
    })

    test('should accept multiple custom roles', () => {
      const input = [
        { name: 'editor', level: 30 },
        { name: 'moderator', level: 20 },
      ]
      const result = Schema.decodeSync(RolesConfigSchema)(input)
      expect(result).toHaveLength(2)
    })
  })

  describe('invalid configurations', () => {
    test('should reject duplicate role names', () => {
      const input = [{ name: 'editor' }, { name: 'editor' }]
      expect(() => Schema.decodeSync(RolesConfigSchema)(input)).toThrow()
    })

    test('should reject role names conflicting with built-in roles', () => {
      const input = [{ name: 'admin', level: 90 }]
      expect(() => Schema.decodeSync(RolesConfigSchema)(input)).toThrow()
    })

    test('should reject member as custom role name', () => {
      const input = [{ name: 'member' }]
      expect(() => Schema.decodeSync(RolesConfigSchema)(input)).toThrow()
    })

    test('should reject viewer as custom role name', () => {
      const input = [{ name: 'viewer' }]
      expect(() => Schema.decodeSync(RolesConfigSchema)(input)).toThrow()
    })

    test('should reject a built-in role that redefines its level beside a landing', () => {
      const input = [{ name: 'member', defaultLanding: '/home', level: 50 }]
      expect(() => Schema.decodeSync(RolesConfigSchema)(input)).toThrow()
    })
  })

  describe('built-in role landings', () => {
    test('should accept a built-in role listed only to give it a landing', () => {
      const input = [
        { name: 'admin', defaultLanding: '/review' },
        { name: 'member', defaultLanding: '/' },
      ]
      expect(Schema.decodeSync(RolesConfigSchema)(input)).toHaveLength(2)
    })

    test('should accept a built-in role listed only to give it a label', () => {
      const input = [{ name: 'admin', label: 'Administrateur' }]
      expect(Schema.decodeSync(RolesConfigSchema)(input)).toEqual(input)
    })

    test('should still reject a built-in role whose label sits beside a redefined level', () => {
      const input = [{ name: 'viewer', label: 'Lecteur', level: 5 }]
      expect(() => Schema.decodeSync(RolesConfigSchema)(input)).toThrow()
    })
  })

  describe('role labels', () => {
    test('should accept a custom role with a label', () => {
      const input = { name: 'accounting-read', label: 'Accounting (read only)', level: 15 }
      expect(Schema.decodeSync(RoleDefinitionSchema)(input)).toEqual(input)
    })

    test('should reject an empty label', () => {
      expect(() =>
        Schema.decodeSync(RoleDefinitionSchema)({ name: 'accounting-read', label: '' })
      ).toThrow()
    })
  })
})

describe('DefaultRoleSchema', () => {
  test('should accept built-in role name', () => {
    expect(Schema.decodeSync(DefaultRoleSchema)('member')).toBe('member')
  })

  test('should accept custom role name', () => {
    expect(Schema.decodeSync(DefaultRoleSchema)('editor')).toBe('editor')
  })

  test('should accept any string value', () => {
    expect(Schema.decodeSync(DefaultRoleSchema)('viewer')).toBe('viewer')
  })
})

describe('resolveAdminRole', () => {
  test('should fall back to built-in admin when no auth is configured', () => {
    expect(resolveAdminRole({})).toBe('admin')
  })

  test('should fall back to built-in admin when no custom roles are configured', () => {
    expect(resolveAdminRole({ auth: { roles: [] } })).toBe('admin')
  })

  test('should resolve the custom role with the highest level', () => {
    const app = {
      auth: {
        roles: [
          { name: 'operator', level: 80 },
          { name: 'tenant-owner', level: 40 },
        ],
      },
    }
    expect(resolveAdminRole(app)).toBe('operator')
  })

  test('should resolve the highest-level role regardless of declaration order', () => {
    const app = {
      auth: {
        roles: [
          { name: 'tenant-owner', level: 40 },
          { name: 'operator', level: 80 },
        ],
      },
    }
    expect(resolveAdminRole(app)).toBe('operator')
  })

  test('should resolve a top role of any name', () => {
    const app = {
      auth: {
        roles: [
          { name: 'engineer', level: 80 },
          { name: 'client', level: 20 },
        ],
      },
    }
    expect(resolveAdminRole(app)).toBe('engineer')
  })

  test('should keep declaration order on a tie for the highest level', () => {
    const app = {
      auth: {
        roles: [
          { name: 'lead', level: 80 },
          { name: 'principal', level: 80 },
        ],
      },
    }
    expect(resolveAdminRole(app)).toBe('lead')
  })

  test('should treat a level-less custom role as member level (40)', () => {
    const app = {
      auth: {
        roles: [
          { name: 'contributor' }, // no level → defaults to member (40)
          { name: 'supervisor', level: 85 },
        ],
      },
    }
    expect(resolveAdminRole(app)).toBe('supervisor')
  })

  test('should resolve a single custom role at the admin level as admin-equivalent', () => {
    const app = { auth: { roles: [{ name: 'owner', level: 80 }] } }
    expect(resolveAdminRole(app)).toBe('owner')
  })

  test('should keep the built-in admin when the top custom role sits below level 80', () => {
    const app = { auth: { roles: [{ name: 'editor', level: 40 }] } }
    expect(resolveAdminRole(app)).toBe('admin')
    expect(isAdminEquivalent('editor', app)).toBe(false)
    expect(isAdminEquivalent('admin', app)).toBe(true)
  })

  test('should not promote a level-less lone custom role (member level) to admin', () => {
    const app = { auth: { roles: [{ name: 'contributor' }] } }
    expect(resolveAdminRole(app)).toBe('admin')
  })
})

describe('isAdminEquivalent', () => {
  test('default app: built-in admin IS admin-equivalent', () => {
    expect(isAdminEquivalent('admin', {})).toBe(true)
  })

  test('default app: member is NOT admin-equivalent (row-level still applies)', () => {
    expect(isAdminEquivalent('member', {})).toBe(false)
  })

  test('default app: viewer is NOT admin-equivalent', () => {
    expect(isAdminEquivalent('viewer', {})).toBe(false)
  })

  const cloudApp = {
    auth: {
      roles: [
        { name: 'operator', level: 80 },
        { name: 'tenant-owner', level: 40 },
      ],
    },
  }

  test('custom-role app: highest-level custom role IS admin-equivalent', () => {
    expect(isAdminEquivalent('operator', cloudApp)).toBe(true)
  })

  test('custom-role app: mid-level role is NOT admin-equivalent (row-level still applies)', () => {
    expect(isAdminEquivalent('tenant-owner', cloudApp)).toBe(false)
  })

  test('custom-role app: built-in admin STAYS admin-equivalent at an equal top level (security conservatism)', () => {
    // operator level 80 == built-in admin level 80: the literal `admin` role
    // stays unrestricted when a custom role ties it.
    expect(isAdminEquivalent('admin', cloudApp)).toBe(true)
  })

  test('custom-role app: built-in admin STAYS admin-equivalent below a higher custom top level', () => {
    // A super-elevated custom role (level 90) out-ranks built-in admin (80):
    // both are admin-equivalent — the app's highest role, and the built-in admin.
    const superApp = {
      auth: {
        roles: [
          { name: 'superuser', level: 90 },
          { name: 'supervisor', level: 60 },
        ],
      },
    }
    expect(isAdminEquivalent('superuser', superApp)).toBe(true)
    expect(isAdminEquivalent('admin', superApp)).toBe(true)
    expect(isAdminEquivalent('supervisor', superApp)).toBe(false)
    expect(isAdminEquivalent('member', superApp)).toBe(false)
  })
})

describe('resolveDashboardTier (dashboard-tier model)', () => {
  // Two custom roles: `engineer`, level 80, is strictly the highest (resolved
  // top); `customer-member`, level 20, declares no tier.
  const customRoleApp = {
    auth: {
      roles: [
        { name: 'engineer', level: 80 },
        { name: 'customer-member', level: 20 },
      ],
    },
  }
  const noRolesApp = { auth: { roles: [] } }

  test('built-in admin → admin-editor (backward-compat carve-out)', () => {
    expect(resolveDashboardTier('admin', noRolesApp)).toBe('admin-editor')
    expect(resolveDashboardTier('admin', customRoleApp)).toBe('admin-editor')
  })

  test('per-user admin-editor/admin-viewer role names map to their own tier', () => {
    expect(resolveDashboardTier('admin-editor', noRolesApp)).toBe('admin-editor')
    expect(resolveDashboardTier('admin-viewer', noRolesApp)).toBe('admin-viewer')
  })

  test('legacy operator role maps to admin-viewer (read tier, backward-compat)', () => {
    expect(resolveDashboardTier('operator', noRolesApp)).toBe('admin-viewer')
  })

  test('the legacy operator alias survives an app that declares OTHER custom roles', () => {
    // The alias is scoped by whether the app claimed THE NAME, not by whether
    // it declares roles at all. This app declares `engineer`/`customer-member`
    // and has never heard of `operator`, so the alias still holds there.
    expect(resolveDashboardTier('operator', customRoleApp)).toBe('admin-viewer')
  })

  test('a DECLARED low-privilege operator role outranks the alias → undefined', () => {
    // The app's own declaration wins over the alias, so a low-level role that
    // happens to be called `operator` gets no tier. `engineer` at 80 holds the
    // top slot so the implicit top-role rule cannot rescue `operator` and mask
    // the precedence being tested.
    const app = {
      auth: {
        roles: [
          { name: 'engineer', level: 80 },
          { name: 'operator', level: 10 },
        ],
      },
    }
    expect(resolveDashboardTier('operator', app)).toBeUndefined()
    expect(isAdminTier('operator', app)).toBe(false)
  })

  test('a DECLARED operator role keeps its own explicit dashboardTier', () => {
    // Declaring the name does not forfeit the plane — it just means the app,
    // not the alias, decides. An explicit tier is honoured like any other role's.
    const app = {
      auth: {
        roles: [
          { name: 'engineer', level: 80 },
          { name: 'operator', level: 10, dashboardTier: 'admin-editor' as const },
        ],
      },
    }
    expect(resolveDashboardTier('operator', app)).toBe('admin-editor')
  })

  test('a DECLARED operator role that IS the top role still gets the implicit tier', () => {
    // An app with `operator` at the top resolves through rule 4 on its
    // own merits, so it reaches the plane without the alias existing at all.
    const app = { auth: { roles: [{ name: 'operator', level: 80 }] } }
    expect(resolveDashboardTier('operator', app)).toBe('admin-editor')
  })

  test('resolved top custom role (engineer) → admin-editor implicitly (zero config)', () => {
    expect(resolveDashboardTier('engineer', customRoleApp)).toBe('admin-editor')
  })

  test('a no-tier custom role (customer-member) → undefined (404 anti-enum)', () => {
    expect(resolveDashboardTier('customer-member', customRoleApp)).toBeUndefined()
  })

  test('a built-in non-admin role (member/viewer) → undefined', () => {
    expect(resolveDashboardTier('member', noRolesApp)).toBeUndefined()
    expect(resolveDashboardTier('viewer', customRoleApp)).toBeUndefined()
  })

  test('an explicit dashboardTier on a non-top role wins', () => {
    const app = {
      auth: {
        roles: [
          { name: 'engineer', level: 80 },
          { name: 'support', level: 30, dashboardTier: 'admin-viewer' as const },
        ],
      },
    }
    expect(resolveDashboardTier('support', app)).toBe('admin-viewer')
  })
})

describe('canEditOperations (the admin-editor tier as a power)', () => {
  const customRoleApp = {
    auth: {
      roles: [
        { name: 'engineer', level: 80 },
        { name: 'support', level: 30, dashboardTier: 'admin-viewer' as const },
        { name: 'customer-member', level: 20 },
      ],
    },
  }
  const noRolesApp = { auth: { roles: [] } }

  test('the read-only tier and the legacy operator alias hold no operational write', () => {
    expect(canEditOperations('admin-viewer', noRolesApp)).toBe(false)
    expect(canEditOperations('operator', noRolesApp)).toBe(false)
    expect(canEditOperations('support', customRoleApp)).toBe(false)
  })

  test('the editor tier, the built-in admin and a custom top role hold it', () => {
    expect(canEditOperations('admin-editor', noRolesApp)).toBe(true)
    expect(canEditOperations('admin', noRolesApp)).toBe(true)
    expect(canEditOperations('engineer', customRoleApp)).toBe(true)
  })

  test('a role with no console tier holds it no more than the console itself', () => {
    expect(canEditOperations('member', noRolesApp)).toBe(false)
    expect(canEditOperations('customer-member', customRoleApp)).toBe(false)
  })
})

describe('isAdminTier (canonical operator-plane admit predicate)', () => {
  // Two custom roles: `engineer`, level 80, is strictly the highest (resolved
  // top → admin-editor via rule 4); `customer-member`, level 20, has no tier.
  const customRoleApp = {
    auth: {
      roles: [
        { name: 'engineer', level: 80 },
        { name: 'customer-member', level: 20 },
      ],
    },
  }
  const noRolesApp = { auth: { roles: [] } }

  test('built-in admin is admin-tier (backward-compat carve-out)', () => {
    expect(isAdminTier('admin', noRolesApp)).toBe(true)
    expect(isAdminTier('admin', customRoleApp)).toBe(true)
  })

  test('a custom TOP role (engineer) is admin-tier, whatever its name', () => {
    // isAdminTier reads the app's resolved top role, not the literal name
    // `admin`.
    expect(isAdminTier('engineer', customRoleApp)).toBe(true)
  })

  test('per-user admin-editor/admin-viewer role names are admin-tier', () => {
    expect(isAdminTier('admin-editor', noRolesApp)).toBe(true)
    expect(isAdminTier('admin-viewer', noRolesApp)).toBe(true)
  })

  test('legacy operator role is admin-tier', () => {
    expect(isAdminTier('operator', noRolesApp)).toBe(true)
  })

  test('a no-tier custom role (customer-member) is NOT admin-tier', () => {
    expect(isAdminTier('customer-member', customRoleApp)).toBe(false)
  })

  test('built-in non-admin roles (member/viewer) are NOT admin-tier', () => {
    expect(isAdminTier('member', noRolesApp)).toBe(false)
    expect(isAdminTier('viewer', customRoleApp)).toBe(false)
  })

  test('isAdminTier is the boolean projection of resolveDashboardTier', () => {
    // Every role that resolves to a tier is admin-tier; every role that
    // resolves to undefined is not. Pin the equivalence so the two helpers
    // can never silently diverge.
    for (const role of ['admin', 'engineer', 'operator', 'member', 'customer-member']) {
      expect(isAdminTier(role, customRoleApp)).toBe(
        resolveDashboardTier(role, customRoleApp) !== undefined
      )
    }
  })
})

describe('ADMIN_TIER_ROLE_NAMES', () => {
  test('every listed name actually resolves to a dashboard tier', () => {
    // DRIFT GUARD. `ADMIN_TIER_ROLE_NAMES` is the *assignability* vocabulary;
    // `resolveBuiltInTier` (private) is the *authorization* mapping. They are
    // two hand-maintained lists of the same strings. If a name is added here
    // but not to the resolver, the admin API would happily provision a role
    // that confers nothing — the exact "reads privileged, grants nothing"
    // failure this test holds off.
    for (const name of ADMIN_TIER_ROLE_NAMES) {
      expect(isAdminTier(name, { auth: { roles: [] } })).toBe(true)
    }
  })

  test('does not overlap the config-declarable built-in roles', () => {
    for (const name of ADMIN_TIER_ROLE_NAMES) {
      expect(BUILT_IN_ROLES).not.toContain(name)
    }
  })
})

describe('assignableRoleNames / isAssignableRole', () => {
  const noRolesApp = { auth: { roles: [] } }
  const customRoleApp = {
    auth: {
      roles: [
        { name: 'engineer', level: 80 },
        { name: 'customer-member', level: 20 },
      ],
    },
  }

  test('includes every built-in role', () => {
    for (const role of BUILT_IN_ROLES) {
      expect(isAssignableRole(role, noRolesApp)).toBe(true)
    }
  })

  test('includes every admin-tier role name even with no config roles', () => {
    // These are provisioned per-user at runtime and never declared in config,
    // so they MUST be assignable or the operator plane becomes unreachable.
    for (const role of ADMIN_TIER_ROLE_NAMES) {
      expect(isAssignableRole(role, noRolesApp)).toBe(true)
    }
  })

  test('includes app-declared custom role names', () => {
    expect(isAssignableRole('engineer', customRoleApp)).toBe(true)
    expect(isAssignableRole('customer-member', customRoleApp)).toBe(true)
  })

  test('rejects a name that is neither built-in, admin-tier, nor declared', () => {
    expect(isAssignableRole('superadmin', customRoleApp)).toBe(false)
    expect(isAssignableRole('admim', customRoleApp)).toBe(false)
    expect(isAssignableRole('', customRoleApp)).toBe(false)
  })

  test('a custom role declared by ANOTHER app is not assignable here', () => {
    expect(isAssignableRole('engineer', noRolesApp)).toBe(false)
  })

  test('assignableRoleNames is the exact union of the three sources', () => {
    expect([...assignableRoleNames(customRoleApp)].sort()).toEqual(
      [
        'admin',
        'admin-editor',
        'admin-viewer',
        'customer-member',
        'engineer',
        'member',
        'operator',
        'viewer',
      ].sort()
    )
  })
})

describe('canInviteRole (invite admit predicate)', () => {
  /**
   * The shape the scoped-invitation specs boot: a top role, a granted
   * mid-level role, and an ungranted end-user role.
   */
  const scopedApp = {
    auth: {
      roles: [
        { name: 'engineer', level: 80 },
        { name: 'customer-admin', level: 40, canInvite: true },
        { name: 'customer-member', level: 20 },
      ],
    },
  }

  describe('clause 1 — the admin-equivalent path is unchanged', () => {
    test('the resolved top role may invite anything, grant or no grant', () => {
      expect(canInviteRole('engineer', 'customer-member', scopedApp)).toBe(true)
      expect(canInviteRole('engineer', 'engineer', scopedApp)).toBe(true)
      expect(canInviteRole('engineer', 'admin-editor', scopedApp)).toBe(true)
    })

    test('an app declaring no roles at all admits built-in admin and nobody else', () => {
      const plainApp = { auth: { roles: [] } }
      expect(canInviteRole('admin', 'member', plainApp)).toBe(true)
      expect(canInviteRole('member', 'viewer', plainApp)).toBe(false)
    })

    test('an admin-equivalent caller with NO role in the body still passes', () => {
      // Clause 1 short-circuits before the ceiling, so a missing role reaches
      // validation and answers 400.
      expect(canInviteRole('engineer', undefined, scopedApp)).toBe(true)
    })
  })

  describe('clause 2 — the grant is opt-in and must be declared', () => {
    test('a granted role may invite below its own level', () => {
      expect(canInviteRole('customer-admin', 'customer-member', scopedApp)).toBe(true)
    })

    test('an UNGRANTED role may invite nobody, not even below itself', () => {
      expect(canInviteRole('customer-member', 'customer-member', scopedApp)).toBe(false)
    })

    test('canInvite:false is identical to omitting it', () => {
      const explicitFalse = {
        auth: {
          roles: [
            { name: 'engineer', level: 80 },
            { name: 'customer-admin', level: 40, canInvite: false },
            { name: 'customer-member', level: 20 },
          ],
        },
      }
      expect(canInviteRole('customer-admin', 'customer-member', explicitFalse)).toBe(false)
    })

    test('an undeclared caller role holds no grant', () => {
      expect(canInviteRole('drive-by', 'customer-member', scopedApp)).toBe(false)
    })

    test('a granted caller sending NO role is denied — the ceiling is uncheckable', () => {
      expect(canInviteRole('customer-admin', undefined, scopedApp)).toBe(false)
    })
  })

  describe('clause 3 — the operator plane is closed to granted roles', () => {
    /**
     * The reason clause 3 is not redundant with the level ceiling: these names
     * are absent from `auth.roles[]` AND from BUILT_IN_ROLE_LEVELS, so
     * `resolveRoleLevel` scores them at the `member` fallback of 40 — which a
     * level-40 granted role clears. Clause 3 refuses them by name.
     */
    test('a granted role cannot mint a runtime operator account', () => {
      expect(BUILT_IN_ROLE_LEVELS['admin-editor']).toBeUndefined()
      for (const name of ADMIN_TIER_ROLE_NAMES) {
        expect(isAdminTier(name, scopedApp)).toBe(true)
        expect(canInviteRole('customer-admin', name, scopedApp)).toBe(false)
      }
    })

    test('a granted role cannot mint a built-in admin', () => {
      expect(canInviteRole('customer-admin', 'admin', scopedApp)).toBe(false)
    })

    test('a granted role cannot mint a role the app mapped onto a dashboard tier', () => {
      const tieredApp = {
        auth: {
          roles: [
            { name: 'engineer', level: 80 },
            { name: 'supervisor', level: 30, dashboardTier: 'admin-viewer' as const },
            { name: 'customer-admin', level: 40, canInvite: true },
          ],
        },
      }
      // Level 30 <= 40, so the ceiling ALONE would admit it. Clause 3 refuses.
      expect(canInviteRole('customer-admin', 'supervisor', tieredApp)).toBe(false)
    })
  })

  describe('clause 4 — the hierarchy ceiling', () => {
    test('inviting ABOVE its own level is refused', () => {
      expect(canInviteRole('customer-admin', 'engineer', scopedApp)).toBe(false)
    })

    test('refuses a HIGHER role that is not admin-tier — the ceiling acting alone', () => {
      // `engineer` above is refused by clause 3 as well as clause 4, so it does
      // not isolate the ceiling. `supervisor` is above the caller yet is neither
      // the top role nor tier-mapped, so ONLY the level comparison can refuse it.
      // Deleting clause 4 makes this test, and no other, go red.
      const midTier = {
        auth: {
          roles: [
            { name: 'engineer', level: 80 },
            { name: 'supervisor', level: 60 },
            { name: 'customer-admin', level: 40, canInvite: true },
          ],
        },
      }
      expect(isAdminTier('supervisor', midTier)).toBe(false)
      expect(canInviteRole('customer-admin', 'supervisor', midTier)).toBe(false)
    })

    test('inviting a peer AT its own level is allowed — that is not an escalation', () => {
      const twoGranted = {
        auth: {
          roles: [
            { name: 'engineer', level: 80 },
            { name: 'customer-admin', level: 40, canInvite: true },
            { name: 'billing-admin', level: 40 },
          ],
        },
      }
      expect(canInviteRole('customer-admin', 'billing-admin', twoGranted)).toBe(true)
    })

    test('an undeclared invited role is scored through the SAME level table', () => {
      // `viewer` (10) is below customer-admin (40); `member` (40) ties it.
      expect(canInviteRole('customer-admin', 'viewer', scopedApp)).toBe(true)
      expect(canInviteRole('customer-admin', 'member', scopedApp)).toBe(true)
    })

    test('a level-less granted role falls back to the member baseline of 40', () => {
      const levelless = {
        auth: {
          roles: [
            { name: 'engineer', level: 80 },
            { name: 'coordinator', canInvite: true },
            { name: 'helper', level: 41 },
            { name: 'assistant', level: 39 },
          ],
        },
      }
      expect(BUILT_IN_ROLE_LEVELS['member']).toBe(40)
      expect(canInviteRole('coordinator', 'helper', levelless)).toBe(false)
      expect(canInviteRole('coordinator', 'assistant', levelless)).toBe(true)
    })
  })

  test('the grant is inseparable from the ceiling — neither alone admits', () => {
    // The whole security argument in one assertion: the SAME caller that is
    // admitted below its level is refused above it, and the SAME invited role
    // that is refused for an ungranted caller is admitted for a granted one.
    expect(canInviteRole('customer-admin', 'customer-member', scopedApp)).toBe(true)
    expect(canInviteRole('customer-admin', 'engineer', scopedApp)).toBe(false)
    expect(canInviteRole('customer-member', 'customer-member', scopedApp)).toBe(false)
  })
})

describe('adminTierRoleNames', () => {
  test('an app with no declared roles lists admin and the three operator names', () => {
    expect([...adminTierRoleNames({})].sort()).toEqual(
      ['admin', 'admin-editor', 'admin-viewer', 'operator'].sort()
    )
  })

  test('never lists member or viewer', () => {
    const names = adminTierRoleNames({})
    expect(names).not.toContain('member')
    expect(names).not.toContain('viewer')
  })

  test('includes the top custom role and a declared dashboardTier, not a plain custom role', () => {
    const app = {
      auth: {
        roles: [
          { name: 'engineer', level: 80 },
          { name: 'auditor', level: 30, dashboardTier: 'admin-viewer' as const },
          { name: 'client', level: 20 },
        ],
      },
    }
    const names = adminTierRoleNames(app)
    expect(names).toContain('engineer')
    expect(names).toContain('auditor')
    expect(names).not.toContain('client')
  })

  test('agrees with isAdminTier on every listed name', () => {
    // A DECLARED low-level `operator` is not the legacy alias, and not the top role
    const app = {
      auth: {
        roles: [
          { name: 'lead', level: 90 },
          { name: 'operator', level: 10 },
        ],
      },
    }
    for (const name of adminTierRoleNames(app)) expect(isAdminTier(name, app)).toBe(true)
    expect(adminTierRoleNames(app)).not.toContain('operator')
  })
})

describe('a built-in role listed only for its landing (DEC-199)', () => {
  const memberLandingOnly = { auth: { roles: [{ name: 'member' }] } }
  const viewerLandingOnly = { auth: { roles: [{ name: 'viewer' }] } }

  test('does not make the app declare a hierarchy: admin stays the top role', () => {
    expect(resolveAdminRole(memberLandingOnly)).toBe('admin')
    expect(resolveAdminRole(viewerLandingOnly)).toBe('admin')
  })

  test('never lifts the listed role to admin-equivalent or admin-tier', () => {
    expect(isAdminEquivalent('member', memberLandingOnly)).toBe(false)
    expect(isAdminTier('member', memberLandingOnly)).toBe(false)
    expect(isAdminEquivalent('viewer', viewerLandingOnly)).toBe(false)
    expect(isAdminTier('viewer', viewerLandingOnly)).toBe(false)
  })

  test('leaves admin admin-equivalent and admin-tier', () => {
    expect(isAdminEquivalent('admin', memberLandingOnly)).toBe(true)
    expect(isAdminTier('admin', memberLandingOnly)).toBe(true)
  })

  test('keeps a custom top role the top role beside a built-in landing', () => {
    const app = { auth: { roles: [{ name: 'member' }, { name: 'finance', level: 90 }] } }
    expect(resolveAdminRole(app)).toBe('finance')
    expect(isAdminEquivalent('member', app)).toBe(false)
  })
})

/** An app whose ONLY custom role is `editor`, at `level`. */
const loneEditorAt = (level: number) => ({ auth: { roles: [{ name: 'editor', level }] } })

describe('DEC-208: a lone custom role is admin-equivalent only from level 80', () => {
  test('at 79 it keeps its restrictions on every admin predicate', () => {
    const app = loneEditorAt(79)
    expect(resolveAdminRole(app)).toBe('admin')
    expect(isAdminEquivalent('editor', app)).toBe(false)
    expect(isAdminTier('editor', app)).toBe(false)
    expect(resolveDashboardTier('editor', app)).toBeUndefined()
    expect(isAdminEquivalent('admin', app)).toBe(true)
  })

  test('at 80 it is the unrestricted role and reaches the console', () => {
    const app = loneEditorAt(80)
    expect(resolveAdminRole(app)).toBe('editor')
    expect(isAdminEquivalent('editor', app)).toBe(true)
    expect(isAdminTier('editor', app)).toBe(true)
    expect(isAdminEquivalent('admin', app)).toBe(true)
  })

  test('a level-less custom role ranks as member and stays restricted', () => {
    const app = { auth: { roles: [{ name: 'finance' }] } }
    expect(isAdminEquivalent('finance', app)).toBe(false)
    expect(isAdminTier('finance', app)).toBe(false)
  })
})
