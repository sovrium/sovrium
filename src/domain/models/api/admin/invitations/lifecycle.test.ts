/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  adminInvitationResendResponseSchema,
  adminInvitationRevokeResponseSchema,
  adminInvitationsListResponseSchema,
  pendingInvitationSchema,
} from './lifecycle'

const validRow = {
  id: '3f1c9c0e-9d2a-4f7b-9a1e-2c4d6e8f0a12',
  email: 'newcomer@example.com',
  role: 'member',
  roleLabel: 'Member',
  invitedBy: 'admin@example.com',
  status: 'pending' as const,
  expiresAt: '2026-08-17T09:00:00.000Z',
  createdAt: '2026-08-14T09:00:00.000Z',
}

describe('pendingInvitationSchema', () => {
  test('accepts a well-formed pending invitation row', () => {
    const parsed = decodeOrThrow(pendingInvitationSchema)(validRow)
    expect(parsed.id).toBe('3f1c9c0e-9d2a-4f7b-9a1e-2c4d6e8f0a12')
    expect(parsed.email).toBe('newcomer@example.com')
    expect(parsed.role).toBe('member')
    expect(parsed.invitedBy).toBe('admin@example.com')
    expect(parsed.status).toBe('pending')
  })

  test('accepts an expired invitation — expired rows are LISTED, not omitted', () => {
    // "It expired" and "it was never sent" are different operator problems with
    // different next actions. Dropping expired rows collapses them into one.
    const parsed = decodeOrThrow(pendingInvitationSchema)({ ...validRow, status: 'expired' })
    expect(parsed.status).toBe('expired')
  })

  test('rejects an `accepted` status — acceptance CONSUMES the row, it does not re-flag it', () => {
    expect(() =>
      decodeOrThrow(pendingInvitationSchema)({ ...validRow, status: 'accepted' })
    ).toThrow()
  })

  test('accepts a null invitedBy — a pre-envelope row has no recorded inviter', () => {
    // `verification.value` written before inviter capture holds a bare user id
    // rather than the JSON envelope, so the inviter is genuinely unknown for
    // those rows. Listing them without an inviter beats not listing them.
    const parsed = decodeOrThrow(pendingInvitationSchema)({ ...validRow, invitedBy: null })
    expect(parsed.invitedBy).toBeNull()
  })

  test('rejects an empty-string invitedBy — "not recorded" is null, never ""', () => {
    expect(() => decodeOrThrow(pendingInvitationSchema)({ ...validRow, invitedBy: '' })).toThrow()
  })

  test('rejects a row with no invitedBy key at all', () => {
    const { invitedBy: _invitedBy, ...rowWithoutInviter } = validRow
    expect(() => decodeOrThrow(pendingInvitationSchema)(rowWithoutInviter)).toThrow()
  })

  test('rejects a token key — the SECURITY INVARIANT this schema exists to hold', () => {
    // The token is a bearer credential: presenting it to the unauthenticated
    // accept endpoint claims the account. An operator list is a log line, a
    // screenshot and a browser-history entry, so `.strict()` must refuse it.
    expect(() => decodeOrThrow(pendingInvitationSchema)({ ...validRow, token: 'abc123' })).toThrow()
  })

  test('rejects the raw verification columns a naive projection would pass through', () => {
    expect(() =>
      decodeOrThrow(pendingInvitationSchema)({ ...validRow, identifier: 'invitation:abc123' })
    ).toThrow()
    expect(() => decodeOrThrow(pendingInvitationSchema)({ ...validRow, value: 'user-1' })).toThrow()
  })

  test('rejects a non-ISO expiresAt', () => {
    expect(() =>
      decodeOrThrow(pendingInvitationSchema)({ ...validRow, expiresAt: '2026-08-17' })
    ).toThrow()
  })

  test('rejects an empty id, email or role', () => {
    expect(() => decodeOrThrow(pendingInvitationSchema)({ ...validRow, id: '' })).toThrow()
    expect(() => decodeOrThrow(pendingInvitationSchema)({ ...validRow, email: '' })).toThrow()
    expect(() => decodeOrThrow(pendingInvitationSchema)({ ...validRow, role: '' })).toThrow()
  })

  test('rejects a row without the role label the console shows', () => {
    const { roleLabel: _omitted, ...withoutLabel } = validRow
    expect(() => decodeOrThrow(pendingInvitationSchema)(withoutLabel)).toThrow()
  })
})

describe('adminInvitationsListResponseSchema', () => {
  test('accepts a list of outstanding invitations', () => {
    const parsed = decodeOrThrow(adminInvitationsListResponseSchema)({
      items: [validRow, { ...validRow, id: 'other-id', status: 'expired' }],
    })
    expect(parsed.items).toHaveLength(2)
  })

  test('accepts an empty list — nothing outstanding is a real answer, not a 404', () => {
    expect(decodeOrThrow(adminInvitationsListResponseSchema)({ items: [] }).items).toEqual([])
  })

  test('rejects a stray top-level key smuggling credential material alongside items', () => {
    expect(() =>
      decodeOrThrow(adminInvitationsListResponseSchema)({ items: [validRow], tokens: ['abc123'] })
    ).toThrow()
  })

  test('rejects the sibling envelope key — this surface is `items`, not `invitations`', () => {
    expect(() =>
      decodeOrThrow(adminInvitationsListResponseSchema)({ invitations: [validRow] })
    ).toThrow()
  })
})

describe('adminInvitationResendResponseSchema', () => {
  test('accepts the refreshed invitation row', () => {
    const parsed = decodeOrThrow(adminInvitationResendResponseSchema)({
      invitation: { ...validRow, expiresAt: '2026-08-20T09:00:00.000Z' },
      mailed: true,
    })
    expect(parsed.invitation.id).toBe(validRow.id)
    expect(parsed.invitation.expiresAt).toBe('2026-08-20T09:00:00.000Z')
  })

  test('carries the link to pass on when no email left', () => {
    const link = 'https://studio.example/accept-invitation?token=abc123'
    const parsed = decodeOrThrow(adminInvitationResendResponseSchema)({
      invitation: validRow,
      mailed: false,
      link,
      notice: `Pass this link on: ${link}`,
    })
    expect(parsed.link).toBe(link)
  })

  test('rejects an answer that does not say whether an email left', () => {
    expect(() =>
      decodeOrThrow(adminInvitationResendResponseSchema)({ invitation: validRow })
    ).toThrow()
  })

  test('rejects a bare token, and a link inside the invitation row', () => {
    const answer = { invitation: validRow, mailed: true }
    expect(() =>
      decodeOrThrow(adminInvitationResendResponseSchema)({ ...answer, token: 'abc123' })
    ).toThrow()
    expect(() =>
      decodeOrThrow(adminInvitationResendResponseSchema)({
        ...answer,
        invitation: { ...validRow, link: 'https://studio.example' },
      })
    ).toThrow()
  })
})

describe('adminInvitationRevokeResponseSchema', () => {
  test('accepts the echoed id', () => {
    const parsed = decodeOrThrow(adminInvitationRevokeResponseSchema)({
      id: validRow.id,
      revoked: true,
    })
    expect(parsed.id).toBe(validRow.id)
    expect(parsed.revoked).toBe(true)
  })

  test('rejects revoked:false — a failed revoke is an HTTP status, never a 200 body', () => {
    expect(() =>
      decodeOrThrow(adminInvitationRevokeResponseSchema)({ id: validRow.id, revoked: false })
    ).toThrow()
  })

  test('rejects returning the deleted row — the row is gone, and echoing it invites the "cosmetic revoke" misreading', () => {
    expect(() =>
      decodeOrThrow(adminInvitationRevokeResponseSchema)({ ...validRow, revoked: true })
    ).toThrow()
  })
})
