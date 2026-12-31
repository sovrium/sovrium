/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  anonymousGrant,
  isNoAuthVisitor,
  roleWithNoSession,
  servesMountedOperator,
  servesNoAuthVisitor,
} from './anonymous-grant-service'
import {
  hasCommentPermission,
  hasCreatePermission,
  hasCreatePermissionForRoles,
  hasDeletePermission,
  hasReadPermission,
  hasUpdatePermission,
} from './permission-evaluator-service'

describe('an app with no auth block: only all opens an operation to its visitor', () => {
  const noticeboard = { name: 'announcements', permissions: { read: 'all' as const } }
  const rota = { name: 'volunteers' }
  const notes = {
    name: 'treasurer_notes',
    permissions: {
      read: 'authenticated' as const,
      create: 'authenticated' as const,
      update: 'authenticated' as const,
      delete: 'authenticated' as const,
    },
  }
  const staff = { name: 'staff', permissions: { read: ['member'], create: ['member'] } }
  const inventory = {
    name: 'hall_inventory',
    permissions: {
      read: 'all' as const,
      create: 'all' as const,
      update: 'all' as const,
      delete: 'all' as const,
      comment: 'all' as const,
    },
  }
  const pinned = { name: 'pinned', permissions: { inherit: 'announcements' } }
  const lockedDelete = {
    name: 'archive',
    permissions: { delete: 'all' as const, override: { admin: { delete: ['admin'] } } },
  }
  const tables = [noticeboard, rota, notes, staff, inventory, pinned, lockedDelete]
  const app = { tables } as unknown as Parameters<typeof hasReadPermission>[2]
  const withAuth = { auth: {}, tables } as unknown as Parameters<typeof hasReadPermission>[2]

  test('anonymousGrant answers true only for a resolved all', () => {
    expect(anonymousGrant(noticeboard, 'read', app)).toBe(true)
    expect(anonymousGrant(noticeboard, 'update', app)).toBe(false)
    expect(anonymousGrant(rota, 'read', app)).toBe(false)
    expect(anonymousGrant(notes, 'read', app)).toBe(false)
    expect(anonymousGrant(staff, 'create', app)).toBe(false)
    expect(anonymousGrant(inventory, 'delete', app)).toBe(true)
    expect(anonymousGrant(pinned, 'read', app)).toBe(true)
    expect(anonymousGrant(undefined, 'read', app)).toBe(false)
  })

  test('an inheritance that does not resolve and an admin-scoped delete keep the table shut', () => {
    const orphan = { name: 'orphan', permissions: { inherit: 'missing' } }
    expect(anonymousGrant(orphan, 'read', { tables: [...tables, orphan] } as never)).toBe(false)
    expect(anonymousGrant(lockedDelete, 'delete', app)).toBe(false)
  })

  test('the five evaluators answer the guest placeholder through anonymousGrant', () => {
    expect(hasReadPermission(rota, 'guest', app)).toBe(false)
    expect(hasReadPermission(noticeboard, 'guest', app)).toBe(true)
    expect(hasCreatePermission(notes, 'guest', app)).toBe(false)
    expect(hasUpdatePermission(noticeboard as never, 'guest', app)).toBe(false)
    expect(hasDeletePermission(inventory, 'guest', app)).toBe(true)
    expect(hasDeletePermission(lockedDelete, 'guest', app)).toBe(false)
    expect(hasCommentPermission(inventory, 'guest', app)).toBe(true)
    expect(hasCommentPermission(rota, 'guest', app)).toBe(false)
    expect(hasCreatePermissionForRoles(inventory, ['guest'], app)).toBe(true)
  })

  test('a bare table list is read as an app without sign-in, so the placeholder fails closed', () => {
    expect(hasReadPermission(rota, 'guest', tables)).toBe(false)
    expect(hasReadPermission(rota, 'guest')).toBe(false)
  })

  test('in an app with auth, a role the app calls guest is an ordinary role', () => {
    expect(isNoAuthVisitor('guest', withAuth)).toBe(false)
    expect(hasReadPermission(rota, 'guest', withAuth)).toBe(true)
    expect(hasReadPermission(notes, 'guest', withAuth)).toBe(true)
  })

  test('an admin still outranks every grant, and only the placeholder is the visitor', () => {
    expect(hasReadPermission(rota, 'admin', app)).toBe(true)
    expect(isNoAuthVisitor('member', app)).toBe(false)
    expect(isNoAuthVisitor('guest', app)).toBe(true)
  })

  test('servesNoAuthVisitor excludes an app with auth and a mounted console', () => {
    expect(servesNoAuthVisitor({})).toBe(true)
    expect(servesNoAuthVisitor({ auth: {} })).toBe(false)
    expect(servesNoAuthVisitor({ mountBasePath: '/_admin' } as never)).toBe(false)
  })

  test('servesMountedOperator is the mounted console with no auth block, never both audiences', () => {
    const mounted = { mountBasePath: '/_admin' } as never
    expect(servesMountedOperator(mounted)).toBe(true)
    expect(servesMountedOperator({})).toBe(false)
    expect(servesMountedOperator({ auth: {} })).toBe(false)
    expect(servesMountedOperator({ auth: {}, mountBasePath: '/_admin' } as never)).toBe(false)
    expect(servesMountedOperator(mounted) && servesNoAuthVisitor(mounted)).toBe(false)
  })

  test('roleWithNoSession is the guest with no auth, the visitor with it, no role on a mounted console', () => {
    expect(roleWithNoSession({})).toBe('guest')
    expect(roleWithNoSession({ auth: {} })).toBe('(visitor)')
    expect(roleWithNoSession({ mountBasePath: '/_admin' } as never)).toBe('')
  })
})
