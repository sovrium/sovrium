/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  walletNonceRequestSchema,
  walletNonceResponseSchema,
  walletSignInRequestSchema,
  userSchema,
  userWithRoleSchema,
  sessionSchema,
  sessionWithUserSchema,
  signInResponseSchema,
  signUpResponseSchema,
  signOutResponseSchema,
  getSessionResponseSchema,
  listSessionsResponseSchema,
  revokeSessionResponseSchema,
  forgotPasswordResponseSchema,
  resetPasswordResponseSchema,
  changePasswordResponseSchema,
  verifyEmailResponseSchema,
  sendVerificationEmailResponseSchema,
  adminListUsersResponseSchema,
  adminGetUserResponseSchema,
  adminUpdateUserResponseSchema,
  adminDeleteUserResponseSchema,
  adminBanUserResponseSchema,
  adminUnbanUserResponseSchema,
  deviceApiKeyErrorSchema,
  deviceApiKeyRequestSchema,
  deviceApiKeyResponseSchema,
  deviceCodeRequestSchema,
  deviceCodeResponseSchema,
  deviceDecisionRequestSchema,
  deviceDecisionResponseSchema,
  deviceVerificationContextSchema,
  isLoopbackRedirectUri,
  twoFactorUnlockRequestSchema,
  twoFactorUnlockResponseSchema,
  adminUserRoleUpdatedResponseSchema,
  sessionRefreshResponseSchema,
  teamMembersResponseSchema,
  teamResponseSchema,
} from './auth'

const validTimestamps = {
  createdAt: '2025-01-15T10:30:00Z',
  updatedAt: '2025-01-15T11:00:00Z',
}

const validUser = {
  id: 'user_1',
  email: 'alice@example.com',
  name: 'Alice',
  emailVerified: true,
  ...validTimestamps,
}

const validSession = {
  id: 'sess_1',
  userId: 'user_1',
  token: 'tok_abc123',
  expiresAt: '2025-02-15T10:30:00Z',
  ...validTimestamps,
}

describe('userSchema', () => {
  test('validates complete user', () => {
    const result = decodeOrThrow(userSchema)(validUser)
    expect(result.email).toBe('alice@example.com')
    expect(result.name).toBe('Alice')
  })

  test('accepts nullable name', () => {
    const result = decodeOrThrow(userSchema)({ ...validUser, name: null })
    expect(result.name).toBeNull()
  })

  test('accepts optional nullable image', () => {
    const result = decodeOrThrow(userSchema)({
      ...validUser,
      image: 'https://example.com/avatar.png',
    })
    expect(result.image).toBe('https://example.com/avatar.png')
  })

  test('accepts null image', () => {
    const result = decodeOrThrow(userSchema)({ ...validUser, image: null })
    expect(result.image).toBeNull()
  })

  test('rejects invalid email', () => {
    expect(() => decodeOrThrow(userSchema)({ ...validUser, email: 'not-an-email' })).toThrow()
  })

  test('rejects missing required fields', () => {
    expect(() => decodeOrThrow(userSchema)({ id: 'user_1' })).toThrow()
  })
})

describe('userWithRoleSchema', () => {
  const validUserWithRole = { ...validUser, role: 'admin' as const }

  test('validates user with role', () => {
    const result = decodeOrThrow(userWithRoleSchema)(validUserWithRole)
    expect(result.role).toBe('admin')
  })

  test('accepts member role', () => {
    const result = decodeOrThrow(userWithRoleSchema)({ ...validUser, role: 'member' })
    expect(result.role).toBe('member')
  })

  test('rejects invalid role', () => {
    expect(() => decodeOrThrow(userWithRoleSchema)({ ...validUser, role: 'superadmin' })).toThrow()
  })

  test('accepts optional ban fields', () => {
    const result = decodeOrThrow(userWithRoleSchema)({
      ...validUserWithRole,
      banned: true,
      banReason: 'Violated TOS',
      banExpiresAt: '2025-06-01T00:00:00Z',
    })
    expect(result.banned).toBe(true)
    expect(result.banReason).toBe('Violated TOS')
  })

  test('accepts null ban fields', () => {
    const result = decodeOrThrow(userWithRoleSchema)({
      ...validUserWithRole,
      banReason: null,
      banExpiresAt: null,
    })
    expect(result.banReason).toBeNull()
    expect(result.banExpiresAt).toBeNull()
  })
})

describe('sessionSchema', () => {
  test('validates complete session', () => {
    const result = decodeOrThrow(sessionSchema)(validSession)
    expect(result.userId).toBe('user_1')
    expect(result.token).toBe('tok_abc123')
  })

  test('accepts optional nullable fields', () => {
    const result = decodeOrThrow(sessionSchema)({
      ...validSession,
      ipAddress: '192.168.1.1',
      userAgent: 'Mozilla/5.0',
    })
    expect(result.ipAddress).toBe('192.168.1.1')
  })

  test('accepts null for optional fields', () => {
    const result = decodeOrThrow(sessionSchema)({
      ...validSession,
      ipAddress: null,
      userAgent: null,
    })
    expect(result.ipAddress).toBeNull()
  })

  test('rejects missing token', () => {
    const { token: _, ...noToken } = validSession
    expect(() => decodeOrThrow(sessionSchema)(noToken)).toThrow()
  })
})

describe('sessionWithUserSchema', () => {
  test('validates session with user', () => {
    const result = decodeOrThrow(sessionWithUserSchema)({
      session: validSession,
      user: validUser,
    })
    expect(result.session.id).toBe('sess_1')
    expect(result.user.email).toBe('alice@example.com')
  })

  test('rejects missing session', () => {
    expect(() => decodeOrThrow(sessionWithUserSchema)({ user: validUser })).toThrow()
  })
})

describe('signInResponseSchema', () => {
  test('validates sign-in response', () => {
    const result = decodeOrThrow(signInResponseSchema)({
      user: validUser,
      session: validSession,
    })
    expect(result.user.id).toBe('user_1')
    expect(result.session.token).toBe('tok_abc123')
  })

  test('accepts optional token', () => {
    const result = decodeOrThrow(signInResponseSchema)({
      user: validUser,
      session: validSession,
      token: 'bearer_xyz',
    })
    expect(result.token).toBe('bearer_xyz')
  })
})

describe('signUpResponseSchema', () => {
  test('validates sign-up with session', () => {
    const result = decodeOrThrow(signUpResponseSchema)({
      user: validUser,
      session: validSession,
    })
    expect(result.user.email).toBe('alice@example.com')
  })

  test('validates sign-up without session (no auto-login)', () => {
    const result = decodeOrThrow(signUpResponseSchema)({ user: validUser })
    expect(result.session).toBeUndefined()
    expect(result.token).toBeUndefined()
  })
})

describe('signOutResponseSchema', () => {
  test('validates sign-out response', () => {
    const result = decodeOrThrow(signOutResponseSchema)({ success: true })
    expect(result.success).toBe(true)
  })

  test('rejects false success', () => {
    expect(() => decodeOrThrow(signOutResponseSchema)({ success: false })).toThrow()
  })
})

describe('getSessionResponseSchema', () => {
  test('validates get session response', () => {
    const result = decodeOrThrow(getSessionResponseSchema)({
      session: validSession,
      user: validUser,
    })
    expect(result.session.userId).toBe('user_1')
    expect(result.user.name).toBe('Alice')
  })
})

describe('listSessionsResponseSchema', () => {
  test('validates sessions list', () => {
    const result = decodeOrThrow(listSessionsResponseSchema)({
      sessions: [validSession],
    })
    expect(result.sessions).toHaveLength(1)
  })

  test('validates empty sessions list', () => {
    const result = decodeOrThrow(listSessionsResponseSchema)({ sessions: [] })
    expect(result.sessions).toEqual([])
  })
})

describe('revokeSessionResponseSchema', () => {
  test('validates revoke response', () => {
    const result = decodeOrThrow(revokeSessionResponseSchema)({ success: true })
    expect(result.success).toBe(true)
  })
})

describe('password response schemas', () => {
  test('forgotPasswordResponseSchema validates', () => {
    const result = decodeOrThrow(forgotPasswordResponseSchema)({ success: true })
    expect(result.success).toBe(true)
  })

  test('resetPasswordResponseSchema validates', () => {
    const result = decodeOrThrow(resetPasswordResponseSchema)({ success: true })
    expect(result.success).toBe(true)
  })

  test('changePasswordResponseSchema validates', () => {
    const result = decodeOrThrow(changePasswordResponseSchema)({ success: true })
    expect(result.success).toBe(true)
  })

  test('all reject false success', () => {
    expect(() => decodeOrThrow(forgotPasswordResponseSchema)({ success: false })).toThrow()
    expect(() => decodeOrThrow(resetPasswordResponseSchema)({ success: false })).toThrow()
    expect(() => decodeOrThrow(changePasswordResponseSchema)({ success: false })).toThrow()
  })
})

describe('verification response schemas', () => {
  test('verifyEmailResponseSchema validates', () => {
    const result = decodeOrThrow(verifyEmailResponseSchema)({ user: validUser })
    expect(result.user.emailVerified).toBe(true)
  })

  test('sendVerificationEmailResponseSchema validates', () => {
    const result = decodeOrThrow(sendVerificationEmailResponseSchema)({ success: true })
    expect(result.success).toBe(true)
  })
})

describe('admin response schemas', () => {
  const validAdminUser = { ...validUser, role: 'admin' as const }

  test('adminListUsersResponseSchema validates paginated list', () => {
    const result = decodeOrThrow(adminListUsersResponseSchema)({
      users: [validAdminUser],
      total: 1,
      page: 1,
      limit: 20,
    })
    expect(result.users).toHaveLength(1)
    expect(result.total).toBe(1)
  })

  test('adminListUsersResponseSchema validates empty list', () => {
    const result = decodeOrThrow(adminListUsersResponseSchema)({
      users: [],
      total: 0,
      page: 1,
      limit: 20,
    })
    expect(result.users).toEqual([])
  })

  test('adminListUsersResponseSchema validates list with banned user', () => {
    const bannedUser = {
      ...validAdminUser,
      banned: true,
      banReason: 'Spam activity',
      banExpiresAt: '2025-06-01T00:00:00Z',
    }
    const result = decodeOrThrow(adminListUsersResponseSchema)({
      users: [validAdminUser, bannedUser],
      total: 2,
      page: 1,
      limit: 20,
    })
    expect(result.users).toHaveLength(2)
    expect(result.users[1]?.banned).toBe(true)
    expect(result.users[1]?.banReason).toBe('Spam activity')
  })

  test('adminGetUserResponseSchema validates', () => {
    const result = decodeOrThrow(adminGetUserResponseSchema)({ user: validAdminUser })
    expect(result.user.role).toBe('admin')
  })

  test('adminUpdateUserResponseSchema validates', () => {
    const result = decodeOrThrow(adminUpdateUserResponseSchema)({ user: validAdminUser })
    expect(result.user.id).toBe('user_1')
  })

  test('adminDeleteUserResponseSchema validates', () => {
    const result = decodeOrThrow(adminDeleteUserResponseSchema)({ success: true })
    expect(result.success).toBe(true)
  })

  test('adminBanUserResponseSchema validates banned user', () => {
    const bannedUser = { ...validAdminUser, banned: true, banReason: 'Spam' }
    const result = decodeOrThrow(adminBanUserResponseSchema)({ user: bannedUser })
    expect(result.user.banned).toBe(true)
  })

  test('adminUnbanUserResponseSchema validates', () => {
    const result = decodeOrThrow(adminUnbanUserResponseSchema)({ user: validAdminUser })
    expect(result.user.role).toBe('admin')
  })
})

describe('deviceApiKeyRequestSchema', () => {
  test('accepts a device code from the sovrium CLI', () => {
    const decoded = Schema.decodeSync(deviceApiKeyRequestSchema)({
      device_code: 'Gm4ZpQx7rT2vL9wB',
      client_id: 'sovrium-cli',
    })
    expect(decoded.client_id).toBe('sovrium-cli')
  })

  test('refuses another client and an empty device code', () => {
    const decode = Schema.decodeUnknownSync(deviceApiKeyRequestSchema)
    expect(() => decode({ device_code: 'Gm4ZpQx7rT2vL9wB', client_id: 'other-tool' })).toThrow()
    expect(() => decode({ device_code: '', client_id: 'sovrium-cli' })).toThrow()
  })
})

describe('deviceApiKeyResponseSchema', () => {
  test('accepts a minted key', () => {
    const decoded = Schema.decodeSync(deviceApiKeyResponseSchema)({
      key: 'sovrium-cli-minted-key-0001',
      keyId: 'key_42',
      name: 'sovrium CLI',
    })
    expect(decoded.keyId).toBe('key_42')
  })
})

describe('deviceApiKeyErrorSchema', () => {
  test('accepts the RFC 8628 codes and refuses others', () => {
    const decode = Schema.decodeUnknownSync(deviceApiKeyErrorSchema)
    expect(decode({ error: 'slow_down', error_description: 'Polling too frequently' }).error).toBe(
      'slow_down'
    )
    expect(() => decode({ error: 'server_error', error_description: 'x' })).toThrow()
  })
})

describe('device code request', () => {
  test('only sovrium-cli asks for a code', () => {
    expect(decodeOrThrow(deviceCodeRequestSchema)({ client_id: 'sovrium-cli' }).client_id).toBe(
      'sovrium-cli'
    )
    expect(() =>
      decodeOrThrow(deviceCodeRequestSchema)({ client_id: 'acme-deploy-tool' })
    ).toThrow()
  })

  test('the grant carries both codes, the pages and the timings', () => {
    const grant = decodeOrThrow(deviceCodeResponseSchema)({
      device_code: 'PTD5C8k4nteLMUJBsxL4X6jHzsaCCWfsHV8EtIiZ',
      user_code: 'HSFURW3B',
      verification_uri: 'https://cloud.sovrium.com/device',
      verification_uri_complete: 'https://cloud.sovrium.com/device?user_code=HSFURW3B',
      expires_in: 1800,
      interval: 5,
    })
    expect(grant.interval).toBe(5)
    expect(() => decodeOrThrow(deviceCodeResponseSchema)({ ...grant, interval: 0 })).toThrow()
  })
})

describe('loopback return', () => {
  test('a code request may name a loopback redirect and the machine asking', () => {
    const request = decodeOrThrow(deviceCodeRequestSchema)({
      client_id: 'sovrium-cli',
      redirect_uri: 'http://127.0.0.1:53682/callback',
      device_name: "Noor's MacBook Pro",
    })
    expect(request.redirect_uri).toBe('http://127.0.0.1:53682/callback')
    expect(
      decodeOrThrow(deviceCodeRequestSchema)({
        client_id: 'sovrium-cli',
        redirect_uri: 'http://[::1]:61000/callback',
      }).redirect_uri
    ).toBe('http://[::1]:61000/callback')
  })

  test('only an IP-literal loopback callback on an unprivileged port is accepted', () => {
    expect(isLoopbackRedirectUri('http://127.0.0.1:1024/callback')).toBe(true)
    expect(isLoopbackRedirectUri('http://127.0.0.1:65535/callback')).toBe(true)
    for (const refused of [
      'http://localhost:53682/callback',
      'https://127.0.0.1:53682/callback',
      'http://127.0.0.1:80/callback',
      'http://127.0.0.1:1023/callback',
      'http://127.0.0.1:65536/callback',
      'http://127.0.0.1/callback',
      'http://127.0.0.1:53682/cb',
      'http://127.0.0.1:53682/callback?next=/admin',
      'http://192.168.1.10:53682/callback',
    ]) {
      expect(isLoopbackRedirectUri(refused)).toBe(false)
      expect(() =>
        decodeOrThrow(deviceCodeRequestSchema)({ client_id: 'sovrium-cli', redirect_uri: refused })
      ).toThrow()
    }
  })

  test('a device name is capped at 40 characters', () => {
    expect(() =>
      decodeOrThrow(deviceCodeRequestSchema)({
        client_id: 'sovrium-cli',
        device_name: 'x'.repeat(41),
      })
    ).toThrow()
  })

  test('a redemption may carry the returned code, and still decodes without it', () => {
    const base = { device_code: 'Gm4ZpQx7rT2vL9wB', client_id: 'sovrium-cli' }
    expect(decodeOrThrow(deviceApiKeyRequestSchema)(base).code).toBeUndefined()
    expect(
      decodeOrThrow(deviceApiKeyRequestSchema)({
        ...base,
        code: 'q3V8cM1xYb0TzR7nK2wJ5pL9sD4fH6gA8eU1iO3yXcQ',
      }).code
    ).toBe('q3V8cM1xYb0TzR7nK2wJ5pL9sD4fH6gA8eU1iO3yXcQ')
  })

  test('a decision is approve or deny, and answers where the browser goes next', () => {
    expect(
      decodeOrThrow(deviceDecisionRequestSchema)({ userCode: 'HSFURW3B', decision: 'deny' })
        .decision
    ).toBe('deny')
    expect(() =>
      decodeOrThrow(deviceDecisionRequestSchema)({ userCode: 'HSFURW3B', decision: 'maybe' })
    ).toThrow()
    expect(
      decodeOrThrow(deviceDecisionResponseSchema)({
        redirectTo: 'http://127.0.0.1:53682/callback?error=access_denied',
      }).redirectTo
    ).toContain('access_denied')
  })

  test('the approval page reads the mode, the time and the machine', () => {
    const context = decodeOrThrow(deviceVerificationContextSchema)({
      mode: 'loopback',
      requested_at: '2026-10-10T08:42:17.000Z',
      device_name: "Noor's MacBook Pro",
    })
    expect(context.mode).toBe('loopback')
    expect(() =>
      decodeOrThrow(deviceVerificationContextSchema)({ mode: 'magic', requested_at: '2026-10-10' })
    ).toThrow()
  })
})

describe('twoFactorUnlockRequestSchema / twoFactorUnlockResponseSchema', () => {
  test('a request names the account whose two-step sign-in lock is cleared', () => {
    expect(decodeOrThrow(twoFactorUnlockRequestSchema)({ userId: 'usr_8f2c1d' }).userId).toBe(
      'usr_8f2c1d'
    )
  })

  test('refuses a missing or empty account id', () => {
    expect(() => decodeOrThrow(twoFactorUnlockRequestSchema)({})).toThrow()
    expect(() => decodeOrThrow(twoFactorUnlockRequestSchema)({ userId: '' })).toThrow()
  })

  test('the answer is success: true and nothing else', () => {
    expect(decodeOrThrow(twoFactorUnlockResponseSchema)({ success: true }).success).toBe(true)
    expect(() => decodeOrThrow(twoFactorUnlockResponseSchema)({ success: false })).toThrow()
  })
})

/** The route's literal body must leave the decode byte for byte. */
const expectUnchanged = (schema: Parameters<typeof decodeOrThrow>[0], body: unknown) =>
  expect(JSON.stringify(decodeOrThrow(schema)(body))).toBe(JSON.stringify(body))

describe('the hand-written auth answers', () => {
  test('a refreshed session answers a message', () => {
    expectUnchanged(sessionRefreshResponseSchema, { message: 'Session refreshed successfully' })
  })

  test('a role update answers that it took, and no account', () => {
    expectUnchanged(adminUserRoleUpdatedResponseSchema, {
      success: true,
      message: 'User role updated successfully',
    })
  })

  test('a team keeps its member count and its two timestamps', () => {
    expectUnchanged(teamResponseSchema, {
      id: 'team-1',
      name: 'Support',
      organizationId: 'org-1',
      memberCount: 3,
      createdAt: '2026-10-30T09:15:00.000Z',
      updatedAt: '2026-10-30T09:15:00.000Z',
    })
  })

  test('a roster keeps a membership whose start was not recorded', () => {
    expectUnchanged(teamMembersResponseSchema, {
      members: [{ id: 'm-1', teamId: 'team-1', userId: 'u-1', createdAt: null }],
    })
  })
})

describe('wallet sign-in wire contracts', () => {
  test('a nonce is asked for one of the two chains', () => {
    const decode = Schema.decodeUnknownSync(walletNonceRequestSchema)
    expect(decode({ chain: 'ethereum' })).toEqual({ chain: 'ethereum' })
    expect(decode({ chain: 'solana' })).toEqual({ chain: 'solana' })
    expect(() => decode({ chain: 'bitcoin' })).toThrow()
  })

  test('the nonce answer carries the nonce', () => {
    expect(Schema.decodeSync(walletNonceResponseSchema)({ nonce: 'k3Tq9WmZ2xLp7RbA' })).toEqual({
      nonce: 'k3Tq9WmZ2xLp7RbA',
    })
  })

  test('a sign-in carries the chain, the message as signed and its signature', () => {
    const decode = Schema.decodeUnknownSync(walletSignInRequestSchema)
    const body = {
      chain: 'ethereum' as const,
      message: 'shop.example wants you to sign in with your Ethereum account:\n0xAbC',
      signature: `0x${'ab'.repeat(65)}`,
    }
    expect(decode(body)).toEqual(body)
    expect(() => decode({ ...body, message: '' })).toThrow()
    expect(() => decode({ ...body, message: 'x'.repeat(4097) })).toThrow()
    expect(() => decode({ ...body, signature: '' })).toThrow()
  })
})
