/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the access-control map handed to Better Auth's `roles` option.
 *
 * Supplying `roles` REPLACES the vendored `defaultRoles`, so the load-bearing
 * property is not "the top role works" but "nothing else gained anything". These
 * tests assert that by IDENTITY against the two vendored role objects — a
 * re-declared permission set would drift from upstream silently on a version
 * bump, so the map must never contain a third object.
 */

import { adminAc, defaultRoles, userAc } from 'better-auth/plugins/admin/access'
import { describe, expect, test } from 'bun:test'
import { assignableRoleNames } from '@/domain/models/app/auth/roles'
import { buildRolePermissions } from './admin'

const noCustomRolesApp = { auth: {} }

/** An `auth` with a custom TOP role at the admin level. */
const customTopRoleApp = {
  auth: {
    roles: [
      { name: 'coordinator', level: 80 },
      { name: 'guest-reader', level: 20 },
    ],
  },
}

/** A custom role that OUT-RANKS the built-in `admin` (level 80). */
const supremeCustomRoleApp = {
  auth: {
    roles: [
      { name: 'overlord', level: 90 },
      { name: 'coordinator', level: 80 },
    ],
  },
}

describe('buildRolePermissions', () => {
  test('reuses the vendored role objects rather than re-declaring permissions', () => {
    // The two values must be the SAME objects `defaultRoles` is composed of.
    // This is what makes "grants no more than the shipped defaults" a fact
    // about identity instead of a claim about a copied statement list.
    expect(adminAc).toBe(defaultRoles.admin)
    expect(userAc).toBe(defaultRoles.user)

    const permissions = buildRolePermissions(customTopRoleApp)
    for (const value of Object.values(permissions)) {
      expect(value === adminAc || value === userAc).toBe(true)
    }
  })

  test('is keyed on exactly assignableRoleNames — the set Sovrium already accepts', () => {
    // Supplying `roles` arms two vendored validity checks that are inert while
    // it is absent: `set-role` and `create-user` both 400 a role that is not a
    // key of the map. Keying on the same set `validateAssignableRole` accepts is
    // what stops those checks contradicting Sovrium's own 400.
    for (const app of [noCustomRolesApp, customTopRoleApp, supremeCustomRoleApp]) {
      expect(Object.keys(buildRolePermissions(app)).toSorted()).toEqual(
        [...assignableRoleNames(app)].toSorted()
      )
    }
  })

  test("always contains the pinned adminRoles entry 'admin', so construction cannot throw", () => {
    // Vendored `admin.ts` throws `Invalid admin roles` unless every name in
    // `adminRoles` is a key of `roles`. `adminRoles` is pinned to `['admin']`,
    // and `BUILT_IN_ROLES` always contributes it.
    for (const app of [noCustomRolesApp, customTopRoleApp, supremeCustomRoleApp]) {
      expect(buildRolePermissions(app)).toHaveProperty('admin')
    }
  })

  test('an app with no custom roles grants adminAc to the built-in admin and nothing else', () => {
    const permissions = buildRolePermissions(noCustomRolesApp)
    expect(permissions['admin']).toBe(adminAc)
    // Every other assignable name — including the admin-TIER operator roles,
    // whose whole point is a read-only console — gets the empty grant.
    for (const name of ['member', 'viewer', 'admin-editor', 'admin-viewer', 'operator']) {
      expect(permissions[name]).toBe(userAc)
    }
  })

  test('a custom TOP role gains adminAc while the built-in admin keeps it', () => {
    const permissions = buildRolePermissions(customTopRoleApp)
    // Without a key of its own `coordinator` would resolve to `undefined` in the
    // vendored map, and every handler would answer 403.
    expect(permissions['coordinator']).toBe(adminAc)
    // Additive, never subtractive: an `admin` user stays unrestricted, because
    // level 80 still ties the top custom role.
    expect(permissions['admin']).toBe(adminAc)
    expect(permissions['guest-reader']).toBe(userAc)
    expect(permissions['member']).toBe(userAc)
  })

  test('a custom role ABOVE level 80 keeps the built-in admin admin — matching the outer gate', () => {
    const permissions = buildRolePermissions(supremeCustomRoleApp)
    expect(permissions['overlord']).toBe(adminAc)
    // The built-in admin is always admin-equivalent, in addition to the app's
    // top role — the same `isAdminEquivalent` predicate the outer gate reads.
    expect(permissions['admin']).toBe(adminAc)
    expect(permissions['coordinator']).toBe(userAc)
  })
})
