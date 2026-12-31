/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  evaluateFieldPermissions,
  hasCreatePermission,
  hasDeletePermission,
  hasUpdatePermission,
  hasReadPermission,
} from '@/domain/models/app/auth/permission-evaluator-service'
import {
  hasPermission,
  isAdminRole,
  checkPermissionWithAdminOverride,
} from '@/domain/models/app/auth/permissions'
import {
  TablePermissionSchema,
  FieldPermissionSchema,
  TableFieldPermissionsSchema,
  ResourceNameSchema,
  ActionNameSchema,
  ActionWithWildcardSchema,
  ResourceActionPermissionsSchema,
  StandardRoleSchema,
  AdminLevelRoleSchema,
  UserLevelRoleSchema,
  FlexibleRolesSchema,
  StandardRolesArraySchema,
  TablePermissionsSchema,
  TableReadPasswordSchema,
  UserAccessRowSchema,
  RowLevelFilterOperatorSchema,
  RowLevelPredicateSchema,
  RowLevelPermissionsSchema,
} from './permissions'

// ---------------------------------------------------------------------------
// TablePermissionSchema
// ---------------------------------------------------------------------------

describe('TablePermissionSchema', () => {
  describe('valid permissions (union)', () => {
    test('should accept "all" permission', () => {
      const result = Schema.decodeSync(TablePermissionSchema)('all')
      expect(result).toBe('all')
    })

    test('should accept "authenticated" permission', () => {
      const result = Schema.decodeSync(TablePermissionSchema)('authenticated')
      expect(result).toBe('authenticated')
    })

    test('should accept roles array permission', () => {
      const result = Schema.decodeSync(TablePermissionSchema)(['admin'])
      expect(result).toEqual(['admin'])
    })

    test('should accept multiple roles array', () => {
      const result = Schema.decodeSync(TablePermissionSchema)(['admin', 'member'])
      expect(result).toEqual(['admin', 'member'])
    })
  })

  describe('invalid permissions', () => {
    test('should reject unknown string', () => {
      expect(() => Schema.decodeUnknownSync(TablePermissionSchema)('unknown')).toThrow()
    })

    test('should reject empty array', () => {
      expect(() => Schema.decodeSync(TablePermissionSchema)([])).toThrow()
    })

    test('should reject null', () => {
      expect(() => Schema.decodeUnknownSync(TablePermissionSchema)(null)).toThrow()
    })

    test('should reject object', () => {
      expect(() => Schema.decodeUnknownSync(TablePermissionSchema)({ type: 'public' })).toThrow()
    })
  })
})

// ---------------------------------------------------------------------------
// FieldPermissionSchema & TableFieldPermissionsSchema
// ---------------------------------------------------------------------------

describe('FieldPermissionSchema', () => {
  describe('valid configurations', () => {
    test('should accept field with read permission only', () => {
      const input = {
        field: 'salary',
        read: ['admin'] as string[],
      }
      const result = Schema.decodeSync(FieldPermissionSchema)(input)
      expect(result).toEqual({
        field: 'salary',
        read: ['admin'],
      })
    })

    test('should accept field with write permission only', () => {
      const input = {
        field: 'email',
        write: ['admin'] as string[],
      }
      const result = Schema.decodeSync(FieldPermissionSchema)(input)
      expect(result).toEqual({
        field: 'email',
        write: ['admin'],
      })
    })

    test('should accept field with both read and write permissions', () => {
      const input = {
        field: 'email',
        read: 'authenticated' as const,
        write: ['admin'] as string[],
      }
      const result = Schema.decodeSync(FieldPermissionSchema)(input)
      expect(result).toEqual({
        field: 'email',
        read: 'authenticated',
        write: ['admin'],
      })
    })

    test('should accept field name only (inherits table permissions)', () => {
      const input = { field: 'description' }
      const result = Schema.decodeSync(FieldPermissionSchema)(input)
      expect(result).toEqual({ field: 'description' })
    })

    test('should accept "all" read permission', () => {
      const input = {
        field: 'title',
        read: 'all' as const,
      }
      const result = Schema.decodeSync(FieldPermissionSchema)(input)
      expect(result).toEqual({
        field: 'title',
        read: 'all',
      })
    })
  })

  describe('invalid configurations', () => {
    test('should reject missing field name', () => {
      expect(() =>
        Schema.decodeUnknownSync(FieldPermissionSchema)({
          read: 'authenticated',
        })
      ).toThrow()
    })

    test('should reject invalid permission type', () => {
      expect(() =>
        Schema.decodeUnknownSync(FieldPermissionSchema)({
          field: 'salary',
          read: 'invalid',
        })
      ).toThrow()
    })
  })

  describe('schema metadata', () => {
    // Annotations are a plain string-keyed bag on the node.
    test('should have title annotation', () => {
      expect(FieldPermissionSchema.ast.annotations?.['title']).toBe('Field Permission')
    })

    test('should have description annotation', () => {
      expect(FieldPermissionSchema.ast.annotations?.['description']).toContain('permission')
    })
  })
})

describe('TableFieldPermissionsSchema', () => {
  test('should accept array of field permissions', () => {
    const input = [
      { field: 'salary', read: ['admin'] as string[] },
      { field: 'email', read: 'authenticated' as const },
    ]
    const result = Schema.decodeSync(TableFieldPermissionsSchema)(input)
    expect(result).toHaveLength(2)
    expect(result[0]!.field).toBe('salary')
    expect(result[1]!.field).toBe('email')
  })

  test('should accept empty array', () => {
    const result = Schema.decodeSync(TableFieldPermissionsSchema)([])
    expect(result).toEqual([])
  })

  describe('schema metadata', () => {
    test('should have title annotation', () => {
      expect(TableFieldPermissionsSchema.ast.annotations?.['title']).toBe('Table Field Permissions')
    })
  })
})

// ---------------------------------------------------------------------------
// ResourceAction schemas
// ---------------------------------------------------------------------------

describe('ResourceNameSchema', () => {
  test('should accept simple resource names', () => {
    expect(Schema.decodeSync(ResourceNameSchema)('users')).toBe('users')
    expect(Schema.decodeSync(ResourceNameSchema)('posts')).toBe('posts')
  })

  test('should accept resource names with underscores', () => {
    expect(Schema.decodeSync(ResourceNameSchema)('api_keys')).toBe('api_keys')
    expect(Schema.decodeSync(ResourceNameSchema)('user_profiles')).toBe('user_profiles')
  })

  test('should accept resource names with hyphens', () => {
    expect(Schema.decodeSync(ResourceNameSchema)('user-profiles')).toBe('user-profiles')
  })

  test('should accept resource names with numbers', () => {
    expect(Schema.decodeSync(ResourceNameSchema)('api2')).toBe('api2')
    expect(Schema.decodeSync(ResourceNameSchema)('users123')).toBe('users123')
  })

  test('should reject names starting with numbers', () => {
    expect(() => Schema.decodeSync(ResourceNameSchema)('123users')).toThrow()
  })

  test('should reject names starting with underscore', () => {
    expect(() => Schema.decodeSync(ResourceNameSchema)('_users')).toThrow()
  })

  test('should reject names starting with hyphen', () => {
    expect(() => Schema.decodeSync(ResourceNameSchema)('-users')).toThrow()
  })

  test('should reject empty string', () => {
    expect(() => Schema.decodeSync(ResourceNameSchema)('')).toThrow()
  })

  test('should reject non-string values', () => {
    expect(() => Schema.decodeUnknownSync(ResourceNameSchema)(123)).toThrow()
    expect(() => Schema.decodeUnknownSync(ResourceNameSchema)(null)).toThrow()
  })
})

describe('ActionNameSchema', () => {
  test('should accept common action names', () => {
    expect(Schema.decodeSync(ActionNameSchema)('read')).toBe('read')
    expect(Schema.decodeSync(ActionNameSchema)('write')).toBe('write')
    expect(Schema.decodeSync(ActionNameSchema)('create')).toBe('create')
    expect(Schema.decodeSync(ActionNameSchema)('update')).toBe('update')
    expect(Schema.decodeSync(ActionNameSchema)('delete')).toBe('delete')
  })

  test('should accept action names with underscores', () => {
    expect(Schema.decodeSync(ActionNameSchema)('list_all')).toBe('list_all')
  })

  test('should accept action names with hyphens', () => {
    expect(Schema.decodeSync(ActionNameSchema)('soft-delete')).toBe('soft-delete')
  })

  test('should reject names starting with numbers', () => {
    expect(() => Schema.decodeSync(ActionNameSchema)('123read')).toThrow()
  })

  test('should reject names starting with underscore', () => {
    expect(() => Schema.decodeSync(ActionNameSchema)('_read')).toThrow()
  })
})

describe('ActionWithWildcardSchema', () => {
  test('should accept wildcard', () => {
    expect(Schema.decodeSync(ActionWithWildcardSchema)('*')).toBe('*')
  })

  test('should accept regular action names', () => {
    expect(Schema.decodeSync(ActionWithWildcardSchema)('read')).toBe('read')
    expect(Schema.decodeSync(ActionWithWildcardSchema)('write')).toBe('write')
  })

  test('should reject invalid action names', () => {
    expect(() => Schema.decodeSync(ActionWithWildcardSchema)('123invalid')).toThrow()
  })

  test('should reject double wildcard', () => {
    expect(() => Schema.decodeSync(ActionWithWildcardSchema)('**')).toThrow()
  })
})

describe('ResourceActionPermissionsSchema', () => {
  test('should accept valid resource:action mapping', () => {
    const permissions = {
      users: ['read', 'list'],
      posts: ['create', 'read', 'update', 'delete'],
    }
    const result = Schema.decodeSync(ResourceActionPermissionsSchema)(permissions)
    expect(result).toEqual(permissions)
  })

  test('should accept wildcard actions', () => {
    const permissions = {
      analytics: ['*'],
      users: ['read'],
    }
    const result = Schema.decodeSync(ResourceActionPermissionsSchema)(permissions)
    expect(result).toEqual(permissions)
  })

  test('should accept single resource with single action', () => {
    const permissions = {
      posts: ['read'],
    }
    const result = Schema.decodeSync(ResourceActionPermissionsSchema)(permissions)
    expect(result).toEqual(permissions)
  })

  test('should accept empty object', () => {
    const result = Schema.decodeSync(ResourceActionPermissionsSchema)({})
    expect(result).toEqual({})
  })

  test('should reject resource with empty actions array', () => {
    const permissions = {
      users: [],
    }
    expect(() => Schema.decodeSync(ResourceActionPermissionsSchema)(permissions)).toThrow()
  })

  test('should strip invalid resource name and return empty object', () => {
    // GIVEN: Resource name starting with number (invalid pattern)
    const permissions = {
      '123invalid': ['read'],
    }

    // WHEN: The permissions are validated against the schema
    const result = Schema.decodeSync(ResourceActionPermissionsSchema)(permissions)

    // THEN: Effect Schema strips invalid keys, returning empty object
    expect(result).toEqual({})
  })

  test('should reject invalid action name', () => {
    const permissions = {
      users: ['123invalid'],
    }
    expect(() => Schema.decodeSync(ResourceActionPermissionsSchema)(permissions)).toThrow()
  })

  test('should reject non-array action values', () => {
    const permissions = {
      users: 'read',
    }
    expect(() => Schema.decodeUnknownSync(ResourceActionPermissionsSchema)(permissions)).toThrow()
  })

  test('should reject non-object values', () => {
    expect(() => Schema.decodeUnknownSync(ResourceActionPermissionsSchema)('invalid')).toThrow()
    expect(() => Schema.decodeUnknownSync(ResourceActionPermissionsSchema)(123)).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(ResourceActionPermissionsSchema)(['users', 'read'])
    ).toThrow()
  })
})

// ---------------------------------------------------------------------------
// Roles schemas
// ---------------------------------------------------------------------------

describe('StandardRoleSchema', () => {
  test('should accept admin role', () => {
    const result = Schema.decodeSync(StandardRoleSchema)('admin')
    expect(result).toBe('admin')
  })

  test('should accept member role', () => {
    const result = Schema.decodeSync(StandardRoleSchema)('member')
    expect(result).toBe('member')
  })

  test('should accept viewer role', () => {
    const result = Schema.decodeSync(StandardRoleSchema)('viewer')
    expect(result).toBe('viewer')
  })

  test('should reject unknown role', () => {
    expect(() => Schema.decodeUnknownSync(StandardRoleSchema)('superadmin')).toThrow()
  })

  test('should reject non-string values', () => {
    expect(() => Schema.decodeUnknownSync(StandardRoleSchema)(123)).toThrow()
    expect(() => Schema.decodeUnknownSync(StandardRoleSchema)(null)).toThrow()
    expect(() => Schema.decodeUnknownSync(StandardRoleSchema)(undefined)).toThrow()
  })
})

describe('AdminLevelRoleSchema', () => {
  test('should accept admin role', () => {
    const result = Schema.decodeSync(AdminLevelRoleSchema)('admin')
    expect(result).toBe('admin')
  })

  test('should reject member role', () => {
    expect(() => Schema.decodeUnknownSync(AdminLevelRoleSchema)('member')).toThrow()
  })

  test('should reject viewer role', () => {
    expect(() => Schema.decodeUnknownSync(AdminLevelRoleSchema)('viewer')).toThrow()
  })
})

describe('UserLevelRoleSchema', () => {
  test('should accept admin role', () => {
    const result = Schema.decodeSync(UserLevelRoleSchema)('admin')
    expect(result).toBe('admin')
  })

  test('should accept member role', () => {
    const result = Schema.decodeSync(UserLevelRoleSchema)('member')
    expect(result).toBe('member')
  })

  test('should accept viewer role', () => {
    const result = Schema.decodeSync(UserLevelRoleSchema)('viewer')
    expect(result).toBe('viewer')
  })

  test('should reject owner role', () => {
    expect(() => Schema.decodeSync(UserLevelRoleSchema)('owner')).toThrow()
  })

  test('should reject unknown role', () => {
    expect(() => Schema.decodeSync(UserLevelRoleSchema)('superadmin')).toThrow()
  })
})

describe('FlexibleRolesSchema', () => {
  test('should accept array with single role', () => {
    const result = Schema.decodeSync(FlexibleRolesSchema)(['admin'])
    expect(result).toEqual(['admin'])
  })

  test('should accept array with multiple roles', () => {
    const result = Schema.decodeSync(FlexibleRolesSchema)(['admin', 'member', 'viewer'])
    expect(result).toEqual(['admin', 'member', 'viewer'])
  })

  test('should accept custom role names', () => {
    const result = Schema.decodeSync(FlexibleRolesSchema)(['custom-role', 'editor'])
    expect(result).toEqual(['custom-role', 'editor'])
  })

  test('should reject empty array', () => {
    expect(() => Schema.decodeSync(FlexibleRolesSchema)([])).toThrow()
  })

  test('should reject non-array values', () => {
    expect(() => Schema.decodeUnknownSync(FlexibleRolesSchema)('admin')).toThrow()
    expect(() => Schema.decodeUnknownSync(FlexibleRolesSchema)(123)).toThrow()
  })

  test('should reject array with non-string elements', () => {
    expect(() => Schema.decodeUnknownSync(FlexibleRolesSchema)([1, 2, 3])).toThrow()
    expect(() => Schema.decodeUnknownSync(FlexibleRolesSchema)([null])).toThrow()
  })
})

describe('StandardRolesArraySchema', () => {
  test('should accept array with single standard role', () => {
    const result = Schema.decodeSync(StandardRolesArraySchema)(['admin'])
    expect(result).toEqual(['admin'])
  })

  test('should accept array with all standard roles', () => {
    const result = Schema.decodeSync(StandardRolesArraySchema)(['admin', 'member', 'viewer'])
    expect(result).toEqual(['admin', 'member', 'viewer'])
  })

  test('should reject empty array', () => {
    expect(() => Schema.decodeSync(StandardRolesArraySchema)([])).toThrow()
  })

  test('should reject array with custom roles', () => {
    expect(() =>
      Schema.decodeUnknownSync(StandardRolesArraySchema)(['admin', 'custom-role'])
    ).toThrow()
  })

  test('should reject array with invalid roles', () => {
    expect(() => Schema.decodeUnknownSync(StandardRolesArraySchema)(['superadmin'])).toThrow()
  })
})

// ---------------------------------------------------------------------------
// TablePermissionsSchema
// ---------------------------------------------------------------------------

describe('TablePermissionsSchema', () => {
  describe('valid table permissions', () => {
    test('should accept empty permissions object', () => {
      const permissions = {}
      const result = Schema.decodeSync(TablePermissionsSchema)(permissions)
      expect(result).toEqual(permissions)
    })

    test('should accept read-only permission', () => {
      const permissions = { read: 'all' as const }
      const result = Schema.decodeSync(TablePermissionsSchema)(permissions)
      expect(result).toEqual(permissions)
    })

    test('should accept all CRUD permissions', () => {
      const permissions = {
        read: ['member'] as string[],
        create: ['admin'] as string[],
        update: 'authenticated' as const,
        delete: ['admin'] as string[],
      }
      const result = Schema.decodeSync(TablePermissionsSchema)(permissions)
      expect(result).toEqual(permissions)
    })

    test('should accept mixed permission types', () => {
      const permissions = {
        read: 'all' as const,
        create: ['admin', 'editor'] as string[],
        update: 'authenticated' as const,
      }
      const result = Schema.decodeSync(TablePermissionsSchema)(permissions)
      expect(result).toEqual(permissions)
    })
  })

  describe('invalid table permissions', () => {
    test('should reject invalid permission type', () => {
      const permissions = { read: 'invalid' }
      expect(() => Schema.decodeUnknownSync(TablePermissionsSchema)(permissions)).toThrow()
    })

    test('should reject null', () => {
      expect(() => Schema.decodeUnknownSync(TablePermissionsSchema)(null)).toThrow()
    })
  })

  describe('real-world use cases', () => {
    test('should accept public read, admin-only write pattern', () => {
      const permissions = {
        read: 'all' as const,
        create: ['admin'] as string[],
        update: ['admin'] as string[],
        delete: ['admin'] as string[],
      }
      const result = Schema.decodeSync(TablePermissionsSchema)(permissions)
      expect(result.read).toBe('all')
      expect(result.create).toEqual(['admin'])
    })

    test('should accept member read, admin create/delete pattern', () => {
      const permissions = {
        read: ['member'] as string[],
        create: ['admin'] as string[],
        update: 'authenticated' as const,
        delete: ['admin'] as string[],
      }
      const result = Schema.decodeSync(TablePermissionsSchema)(permissions)
      expect(Array.isArray(result.read)).toBe(true)
      if (Array.isArray(result.read)) {
        expect(result.read).toContain('member')
      }
    })

    test('should accept authenticated-only access pattern', () => {
      const permissions = {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        delete: 'authenticated' as const,
      }
      const result = Schema.decodeSync(TablePermissionsSchema)(permissions)
      expect(result.read).toBe('authenticated')
      expect(result.create).toBe('authenticated')
    })
  })
})

// ---------------------------------------------------------------------------
// Permission Evaluator
// ---------------------------------------------------------------------------

describe('permission-evaluator', () => {
  describe('hasPermission', () => {
    test('should return true for "all" permission', () => {
      const result = hasPermission('all', 'member')
      expect(result).toBe(true)
    })

    test('should return true for "authenticated" permission', () => {
      const result = hasPermission('authenticated', 'viewer')
      expect(result).toBe(true)
    })

    test('should return true for roles array when role matches', () => {
      const result = hasPermission(['admin', 'member'], 'admin')
      expect(result).toBe(true)
    })

    test('should return false for roles array when role does not match', () => {
      const result = hasPermission(['admin'], 'viewer')
      expect(result).toBe(false)
    })

    test('should return false for undefined permission', () => {
      const result = hasPermission(undefined, 'member')
      expect(result).toBe(false)
    })

    test('should return false for null permission', () => {
      const result = hasPermission(null, 'member')
      expect(result).toBe(false)
    })
  })

  describe('isAdminRole', () => {
    test('should return true for admin role', () => {
      expect(isAdminRole('admin')).toBe(true)
    })

    test('should return false for member role', () => {
      expect(isAdminRole('member')).toBe(false)
    })

    test('should return false for viewer role', () => {
      expect(isAdminRole('viewer')).toBe(false)
    })
  })

  describe('checkPermissionWithAdminOverride', () => {
    test('should return true when isAdmin is true regardless of permission', () => {
      const result = checkPermissionWithAdminOverride(true, ['viewer'], 'admin')
      expect(result).toBe(true)
    })

    test('should check permission when isAdmin is false', () => {
      const result = checkPermissionWithAdminOverride(false, ['member'], 'member')
      expect(result).toBe(true)
    })

    test('should return false when not admin and permission denied', () => {
      const result = checkPermissionWithAdminOverride(false, ['admin'], 'member')
      expect(result).toBe(false)
    })
  })

  describe('evaluateFieldPermissions', () => {
    test('should grant all permissions for admin', () => {
      const fieldPerms = [{ field: 'email', read: ['admin'] as string[], write: undefined }]

      const permissions = evaluateFieldPermissions(fieldPerms, 'admin', true)

      expect(permissions.email?.read).toBe(true)
      expect(permissions.email?.write).toBe(true)
    })

    test('should evaluate field-level permissions for non-admin', () => {
      const fieldPerms = [
        {
          field: 'email',
          read: 'authenticated' as const,
          write: ['admin'] as string[],
        },
        {
          field: 'password',
          read: ['admin'] as string[],
          write: ['admin'] as string[],
        },
      ]

      const permissions = evaluateFieldPermissions(fieldPerms, 'member', false)

      expect(permissions.email?.read).toBe(true)
      expect(permissions.email?.write).toBe(false)
      expect(permissions.password?.read).toBe(false)
      expect(permissions.password?.write).toBe(false)
    })

    test('should return empty object when no field permissions defined', () => {
      const permissions = evaluateFieldPermissions(undefined, 'member', false)

      expect(permissions).toEqual({})
    })
  })

  describe('hasCreatePermission', () => {
    test('should return true when no create permission defined', () => {
      expect(hasCreatePermission(undefined, 'member')).toBe(true)
    })

    test('should return true when role is in allowed roles', () => {
      const table = { name: 'test_table', permissions: { create: ['admin', 'member'] } }
      expect(hasCreatePermission(table, 'member')).toBe(true)
    })

    test('should return false when role is not in allowed roles', () => {
      const table = { name: 'test_table', permissions: { create: ['admin'] } }
      expect(hasCreatePermission(table, 'member')).toBe(false)
    })

    test('should deny viewers by default', () => {
      expect(hasCreatePermission(undefined, 'viewer')).toBe(false)
    })

    test('should always grant admin access even when not in allowed roles', () => {
      const table = { name: 'test_table', permissions: { create: ['member'] } }
      expect(hasCreatePermission(table, 'admin')).toBe(true)
    })
  })

  describe('hasDeletePermission', () => {
    test('should return true when no delete permission defined for non-viewer', () => {
      expect(hasDeletePermission(undefined, 'member')).toBe(true)
    })

    test('should return true when role is in allowed roles', () => {
      const table = { name: 'test_table', permissions: { delete: ['admin', 'member'] } }
      expect(hasDeletePermission(table, 'admin')).toBe(true)
    })

    test('should return false when role is not in allowed roles', () => {
      const table = { name: 'test_table', permissions: { delete: ['admin'] } }
      expect(hasDeletePermission(table, 'member')).toBe(false)
    })

    test('should deny viewers by default', () => {
      expect(hasDeletePermission(undefined, 'viewer')).toBe(false)
    })

    test('should always grant admin access even when not in allowed roles', () => {
      const table = { name: 'test_table', permissions: { delete: ['member'] } }
      expect(hasDeletePermission(table, 'admin')).toBe(true)
    })
  })

  describe('hasUpdatePermission', () => {
    test('should return true when no update permission defined for non-viewer', () => {
      expect(hasUpdatePermission(undefined, 'member')).toBe(true)
    })

    test('should return true when role is in allowed roles', () => {
      const table = { name: 'test_table', permissions: { update: ['admin', 'member'] } }
      expect(hasUpdatePermission(table, 'member')).toBe(true)
    })

    test('should return false when role is not in allowed roles', () => {
      const table = { name: 'test_table', permissions: { update: ['admin'] } }
      expect(hasUpdatePermission(table, 'member')).toBe(false)
    })

    test('should deny viewers by default', () => {
      expect(hasUpdatePermission(undefined, 'viewer')).toBe(false)
    })

    test('should always grant admin access even when not in allowed roles', () => {
      const table = { name: 'test_table', permissions: { update: ['member'] } }
      expect(hasUpdatePermission(table, 'admin')).toBe(true)
    })
  })

  describe('hasReadPermission', () => {
    test('should return true when no read permission defined for non-viewer', () => {
      expect(hasReadPermission(undefined, 'member')).toBe(true)
    })

    test('should return true when role is in allowed roles', () => {
      const table = { name: 'test_table', permissions: { read: ['admin', 'member'] } }
      expect(hasReadPermission(table, 'member')).toBe(true)
    })

    test('should return false when role is not in allowed roles', () => {
      const table = { name: 'test_table', permissions: { read: ['admin'] } }
      expect(hasReadPermission(table, 'member')).toBe(false)
    })

    test('should deny viewers by default', () => {
      expect(hasReadPermission(undefined, 'viewer')).toBe(false)
    })

    test('should always grant admin access even when not in allowed roles', () => {
      const table = { name: 'test_table', permissions: { read: ['member'] } }
      expect(hasReadPermission(table, 'admin')).toBe(true)
    })
  })
})

// ============================================================================
// User Access Junction
// ============================================================================

describe('UserAccessRowSchema', () => {
  const decode = Schema.decodeUnknownSync(UserAccessRowSchema)

  const validRow = {
    id: '00000000-0000-0000-0000-000000000001',
    user_id: '00000000-0000-0000-0000-000000000002',
    table_slug: 'clients',
    record_ids: ['00000000-0000-0000-0000-000000000003'],
    role: 'customer-admin',
    created_at: '2026-05-01T00:00:00.000Z',
    created_by: '00000000-0000-0000-0000-000000000004',
  }

  test('should accept a minimal valid row', () => {
    const result = decode(validRow)
    expect(result.table_slug).toBe('clients')
    expect(result.role).toBe('customer-admin')
    expect(result.record_ids).toHaveLength(1)
  })

  test('should accept multiple records in record_ids', () => {
    const result = decode({
      ...validRow,
      record_ids: [
        '00000000-0000-0000-0000-000000000003',
        '00000000-0000-0000-0000-000000000005',
        '00000000-0000-0000-0000-000000000006',
      ],
    })
    expect(result.record_ids).toHaveLength(3)
  })

  test('should accept any role string (engine validates against auth.roles at insert)', () => {
    for (const role of ['customer-admin', 'customer-member', 'engineer', 'viewer', 'editor']) {
      const result = decode({ ...validRow, role })
      expect(result.role).toBe(role)
    }
  })

  test('should accept any table_slug string (engine validates against auth.scopeTables at insert)', () => {
    for (const slug of ['clients', 'projects', 'orgs', 'workspaces', 'teams']) {
      const result = decode({ ...validRow, table_slug: slug })
      expect(result.table_slug).toBe(slug)
    }
  })

  test('should reject empty record_ids array', () => {
    expect(() => decode({ ...validRow, record_ids: [] })).toThrow(
      'record_ids must contain at least one UUID'
    )
  })

  test('should reject empty table_slug', () => {
    expect(() => decode({ ...validRow, table_slug: '' })).toThrow()
  })

  test('should reject empty role', () => {
    expect(() => decode({ ...validRow, role: '' })).toThrow()
  })

  test('should reject table_slug with invalid pattern (starts with digit)', () => {
    expect(() => decode({ ...validRow, table_slug: '1clients' })).toThrow()
  })

  test('should reject non-UUID record_ids entry', () => {
    expect(() => decode({ ...validRow, record_ids: ['not-a-uuid'] })).toThrow()
  })

  test('should reject non-UUID user_id', () => {
    expect(() => decode({ ...validRow, user_id: 'not-a-uuid' })).toThrow()
  })

  test('should reject non-UUID id', () => {
    expect(() => decode({ ...validRow, id: 'not-a-uuid' })).toThrow()
  })

  test('should require created_at and created_by audit columns', () => {
    const { created_at, ...withoutTimestamp } = validRow
    expect(() => decode(withoutTimestamp)).toThrow()
    void created_at

    const { created_by, ...withoutCreatedBy } = validRow
    expect(() => decode(withoutCreatedBy)).toThrow()
    void created_by
  })
})

// ============================================================================
// Row-Level Permission Predicates
// ============================================================================

describe('RowLevelFilterOperatorSchema', () => {
  const decode = Schema.decodeUnknownSync(RowLevelFilterOperatorSchema)

  test('should accept eq, neq, in, contains operators', () => {
    expect(decode('eq')).toBe('eq')
    expect(decode('neq')).toBe('neq')
    expect(decode('in')).toBe('in')
    expect(decode('contains')).toBe('contains')
  })

  test('should reject unknown operators', () => {
    expect(() => decode('gt')).toThrow()
    expect(() => decode('like')).toThrow()
  })
})

describe('RowLevelPredicateSchema', () => {
  const decode = Schema.decodeUnknownSync(RowLevelPredicateSchema)

  test('should accept literal value with eq', () => {
    const result = decode({ field: 'status', operator: 'eq', value: 'published' })
    expect(result.value).toBe('published')
  })

  test('should accept array value with in', () => {
    const result = decode({ field: 'id', operator: 'in', value: ['a', 'b'] })
    expect(Array.isArray(result.value)).toBe(true)
  })

  test('should accept $currentUser scalar reference value', () => {
    const result = decode({
      field: 'author_id',
      operator: 'eq',
      value: { kind: 'currentUser', path: { kind: 'scalar', name: 'id' } },
    })
    expect(result.field).toBe('author_id')
  })

  test('should accept $currentUser assignment reference value', () => {
    const result = decode({
      field: 'client_id',
      operator: 'in',
      value: { kind: 'currentUser', path: { kind: 'assignment', tableSlug: 'clients' } },
    })
    expect(result.operator).toBe('in')
  })

  test('should accept $currentUser activeAssignment reference value', () => {
    const result = decode({
      field: 'project_id',
      operator: 'eq',
      value: { kind: 'currentUser', path: { kind: 'activeAssignment' } },
    })
    expect(result.field).toBe('project_id')
  })

  test('should reject empty field', () => {
    expect(() => decode({ field: '', operator: 'eq', value: 'x' })).toThrow()
  })

  test('should reject unknown operator', () => {
    expect(() => decode({ field: 'x', operator: 'gte', value: 1 })).toThrow()
  })
})

describe('RowLevelPermissionsSchema', () => {
  const decode = Schema.decodeUnknownSync(RowLevelPermissionsSchema)

  test('should accept empty struct (all ops omitted)', () => {
    const result = decode({})
    expect(result.read).toBeUndefined()
  })

  test('should accept read.when predicate', () => {
    const result = decode({
      read: {
        when: {
          field: 'client_id',
          operator: 'in',
          value: { kind: 'currentUser', path: { kind: 'assignment', tableSlug: 'clients' } },
        },
      },
    })
    const when = result.read?.when
    expect(when && 'operator' in when ? when.operator : undefined).toBe('in')
  })

  test('should accept all four CRUD predicates simultaneously', () => {
    const predicate = {
      field: 'author_id',
      operator: 'eq' as const,
      value: {
        kind: 'currentUser' as const,
        path: { kind: 'scalar' as const, name: 'id' as const },
      },
    }
    const result = decode({
      read: { when: predicate },
      write: { when: predicate },
      create: { when: predicate },
      delete: { when: predicate },
    })
    expect(result.read).toBeDefined()
    expect(result.write).toBeDefined()
    expect(result.create).toBeDefined()
    expect(result.delete).toBeDefined()
  })
})

// ---------------------------------------------------------------------------
// TablePermissionsSchema — readPassword
// ---------------------------------------------------------------------------

describe('TablePermissionsSchema readPassword', () => {
  const decode = Schema.decodeSync(TablePermissionsSchema)

  test('accepts a password read from a declared variable beside a role read', () => {
    const result = decode({ read: ['admin'], readPassword: '$env.MEMBERS_PASSWORD' })
    expect(result.readPassword).toBe('$env.MEMBERS_PASSWORD')
    expect(result.read).toEqual(['admin'])
  })

  test('accepts a password with no role read at all', () => {
    expect(decode({ readPassword: '$env.MEMBERS_PASSWORD' }).readPassword).toBe(
      '$env.MEMBERS_PASSWORD'
    )
  })

  test('refuses a literal password, asking for $env.NAME', () => {
    expect(() => decode({ read: ['admin'], readPassword: 'tulip-harbour-42' })).toThrow(
      /\$env\.NAME/
    )
  })

  test('refuses a reference whose variable name is not upper snake case', () => {
    expect(() => decode({ readPassword: '$env.members_password' })).toThrow(/\$env\.NAME/)
  })

  test('the reference schema alone decodes a valid reference and refuses an empty one', () => {
    expect(Schema.decodeSync(TableReadPasswordSchema)('$env.CLUB_PASSWORD')).toBe(
      '$env.CLUB_PASSWORD'
    )
    expect(() => Schema.decodeSync(TableReadPasswordSchema)('')).toThrow()
  })
})
