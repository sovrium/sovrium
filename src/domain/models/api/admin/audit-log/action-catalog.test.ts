/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { AUDIT_ACTIONS, resolveResourceType, type AuditAction } from './action-catalog'

describe('AUDIT_ACTIONS catalog', () => {
  test('exposes the bucket.list.queried code under the BUCKET_LIST_QUERIED key', () => {
    expect(AUDIT_ACTIONS.BUCKET_LIST_QUERIED).toBe('bucket.list.queried')
  })

  test('exposes the bucket.overview.queried code under the BUCKET_OVERVIEW_QUERIED key', () => {
    expect(AUDIT_ACTIONS.BUCKET_OVERVIEW_QUERIED).toBe('bucket.overview.queried')
  })

  test('exposes the bucket.files.queried code under the BUCKET_FILES_QUERIED key', () => {
    expect(AUDIT_ACTIONS.BUCKET_FILES_QUERIED).toBe('bucket.files.queried')
  })

  test('exposes the bucket.file.uploaded code under the BUCKET_FILE_UPLOADED key', () => {
    expect(AUDIT_ACTIONS.BUCKET_FILE_UPLOADED).toBe('bucket.file.uploaded')
  })

  test('bucket.file.uploaded resolves to the singular `bucket` resource type', () => {
    // The console upload is a MUTATION but keys on `bucket` like every other
    // `bucket.*` action (the upload writes INTO a bucket), so the resourceType
    // filter still returns it alongside list/overview/files.
    expect(resolveResourceType('bucket.file.uploaded')).toBe('bucket')
  })

  test('every action code is a dot-separated lowercase verb phrase (catalog convention)', () => {
    // Read / lifecycle actions use a past-tense final verb (`.queried`,
    // `.purged`, `.revealed`); every code is a dot-separated lowercase verb
    // phrase.
    // A segment may join words with `_` (`automation.auto_paused`): the dot
    // separates the resource from its verb, so a two-word verb cannot use one.
    // A sub-resource segment may join words with `-` when that is the name the
    // product already uses for it (`storage.owed-deletes.forgotten`), and a
    // resource segment with `_` when the resource type itself does
    // (`access_request.created`, on the resource type `access_request`).
    const codes = Object.values(AUDIT_ACTIONS)
    for (const code of codes) {
      expect(code).toMatch(/^[a-z]+(_[a-z]+)*(\.[a-z]+([_-][a-z]+)*)+$/)
    }
  })

  test('AuditAction type accepts every value in the catalog', () => {
    // Compile-time check: assigning each value to AuditAction must type-check.
    const list: AuditAction = AUDIT_ACTIONS.BUCKET_LIST_QUERIED
    const overview: AuditAction = AUDIT_ACTIONS.BUCKET_OVERVIEW_QUERIED
    expect(list).toBeDefined()
    expect(overview).toBeDefined()
  })

  test('exposes the agent-conversation actions under their named keys', () => {
    expect(AUDIT_ACTIONS.AGENT_CONVERSATION_LIST_QUERIED).toBe('agent.conversation.list.queried')
    expect(AUDIT_ACTIONS.AGENT_CONVERSATION_DETAIL_QUERIED).toBe(
      'agent.conversation.detail.queried'
    )
  })

  test('agent-conversation actions resolve to the singular `agent` resource type', () => {
    // Both the list and detail readbacks key on `agent` (NOT `agent.conversation`)
    // so `/api/admin/audit-log?resourceType=agent` returns every agent-domain
    // action with one filter — mirroring the `bucket.files.queried` precedent.
    expect(resolveResourceType('agent.conversation.list.queried')).toBe('agent')
    expect(resolveResourceType('agent.conversation.detail.queried')).toBe('agent')
    expect(resolveResourceType('agent.detail.queried')).toBe('agent')
  })

  test('exposes the connection actions under their named keys', () => {
    expect(AUDIT_ACTIONS.CONNECTION_LIST_QUERIED).toBe('connection.list.queried')
    expect(AUDIT_ACTIONS.CONNECTION_DETAIL_QUERIED).toBe('connection.detail.queried')
  })

  test('connection actions resolve to the singular `connection` resource type', () => {
    // Both the list and detail readbacks key on `connection` so
    // `/api/admin/audit-log?resourceType=connection` returns every
    // connection-domain action with one filter — mirroring the
    // `bucket.files.queried` → `bucket` precedent.
    expect(resolveResourceType('connection.list.queried')).toBe('connection')
    expect(resolveResourceType('connection.detail.queried')).toBe('connection')
  })

  test('role changes and impersonations key on the account acted upon', () => {
    // A missing catalog row makes `emitAuditEvent` drop the entry silently,
    // so these three privileged acts would go unrecorded and fail nothing.
    expect(AUDIT_ACTIONS.USER_ROLE_CHANGED).toBe('user.role.changed')
    expect(AUDIT_ACTIONS.USER_IMPERSONATION_STARTED).toBe('user.impersonation.started')
    expect(AUDIT_ACTIONS.USER_IMPERSONATION_STOPPED).toBe('user.impersonation.stopped')
    expect(resolveResourceType('user.role.changed')).toBe('user')
    expect(resolveResourceType('user.impersonation.started')).toBe('user')
    expect(resolveResourceType('user.impersonation.stopped')).toBe('user')
  })

  test('bans, lifted bans and admin-set passwords key on the account acted upon', () => {
    expect(AUDIT_ACTIONS.USER_BANNED).toBe('user.banned')
    expect(AUDIT_ACTIONS.USER_UNBANNED).toBe('user.unbanned')
    expect(AUDIT_ACTIONS.USER_PASSWORD_SET).toBe('user.password.set')
    expect(resolveResourceType('user.banned')).toBe('user')
    expect(resolveResourceType('user.unbanned')).toBe('user')
    expect(resolveResourceType('user.password.set')).toBe('user')
  })

  test('a change of group membership keys on the account acted upon', () => {
    expect(AUDIT_ACTIONS.USER_GROUPS_CHANGED).toBe('user.groups.changed')
    expect(resolveResourceType('user.groups.changed')).toBe('user')
  })
})
