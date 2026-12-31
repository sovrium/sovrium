/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { writeContractRouteOf } from './write-receipt-headers'

describe('the routes that accept a mutation id', () => {
  test('the tables, the form submissions and the automation entry points, as before', () => {
    expect(writeContractRouteOf('POST', '/api/tables/orders/records')).toBe('write')
    expect(writeContractRouteOf('GET', '/api/tables/orders/records')).toBeUndefined()
    expect(writeContractRouteOf('POST', '/api/tables/orders/records/import/check')).toBeUndefined()
    expect(
      writeContractRouteOf('POST', '/api/tables/orders/records/import/columns')
    ).toBeUndefined()
    expect(writeContractRouteOf('POST', '/api/forms/contact/submissions')).toBe('write')
    expect(writeContractRouteOf('GET', '/api/automations/intake/webhook')).toBe('entry-point')
    expect(writeContractRouteOf('GET', '/fn/quote')).toBe('entry-point')
    expect(writeContractRouteOf('OPTIONS', '/fn/quote')).toBeUndefined()
  })

  test('a decision on an approval request is an entry point; the other run controls are none', () => {
    const decision = '/api/automations/runs/r1/approvals/a1'
    expect(writeContractRouteOf('POST', `${decision}/approve`)).toBe('entry-point')
    expect(writeContractRouteOf('POST', `${decision}/reject`)).toBe('entry-point')
    expect(writeContractRouteOf('POST', '/api/automations/runs/r1/cancel')).toBeUndefined()
  })

  test('a write about a person: the user directory and her own account', () => {
    for (const path of [
      '/api/auth/admin/ban-user',
      '/api/auth/admin/unban-user',
      '/api/auth/admin/set-role',
      '/api/auth/admin/users/u1',
      '/api/auth/organization/add-team-member',
      '/api/auth/update-user',
      '/api/auth/revoke-session',
      '/api/auth/revoke-other-sessions',
      '/api/admin/users/u1/groups',
      '/api/admin/invitations/i1/resend',
      '/api/account/avatar',
      '/api/account/delete',
    ]) {
      expect(writeContractRouteOf('POST', path), path).toBe('directory')
    }
    expect(writeContractRouteOf('GET', '/api/admin/users')).toBeUndefined()
  })

  test('never a sign-in, a sign-up or a sign-out, nor an operator timer', () => {
    for (const path of [
      '/api/auth/sign-in/email',
      '/api/auth/sign-up/email',
      '/api/auth/sign-out',
      '/api/account/purge-due',
      '/api/internal/auth/prune-expired',
    ]) {
      expect(writeContractRouteOf('POST', path), path).toBeUndefined()
    }
  })

  test('the engine’s other writes: buckets, signatures, links, pause and resume, shares', () => {
    for (const path of [
      '/api/buckets/system/files',
      '/api/admin/buckets/system/files',
      '/api/signatures/sign',
      '/api/admin/links',
      '/api/admin/links/welcome/disable',
      '/api/admin/automations/intake/pause',
      '/api/admin/automations/intake/resume',
      '/api/admin/design-system/shares',
    ]) {
      expect(writeContractRouteOf('POST', path), path).toBe('write')
    }
    expect(writeContractRouteOf('GET', '/api/buckets/system/files')).toBeUndefined()
    expect(writeContractRouteOf('POST', '/api/admin/automations/runs/r1/retry')).toBeUndefined()
  })
})
