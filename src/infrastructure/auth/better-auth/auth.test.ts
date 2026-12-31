/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { getIP } from '@better-auth/core/utils/ip'
import { getCookies } from 'better-auth/cookies'
import { test, expect, describe, beforeEach, afterEach, mock } from 'bun:test'
import { CLIENT_ADDRESS_HEADER } from '@/domain/models/app/auth/network-access-service'
import { hasSessionCookie } from '@/domain/models/app/auth/session-cookie'
import {
  buildAdvancedConfig,
  buildSocialProviders,
  buildRateLimitConfig,
  buildAuthPlugins,
} from './auth'
import { buildAuthHooks } from './auth-request-hooks'
import { buildEmailAndPasswordConfig } from './email-and-password-config'
import type { AuthHookPolicies } from '@/application/ports/contracts/auth-hook-policies'
import type { Auth } from '@/domain/models/app/auth'

/** A policy a test did not stub: it refuses to run, so an unexpected read is loud. */
const refuse = (name: string) => (): Promise<never> =>
  Promise.reject(new Error(`${name} must not be called`))

/** Every policy a test does not stub refuses to run. */
const policiesWith = (stubs: Partial<AuthHookPolicies>): AuthHookPolicies => {
  return {
    countActiveAdmins: refuse('countActiveAdmins'),
    readUserRole: refuse('readUserRole'),
    writeUserRole: refuse('writeUserRole'),
    recordRoleChange: refuse('recordRoleChange'),
    recordImpersonation: refuse('recordImpersonation'),
    isUserBanned: refuse('isUserBanned'),
    recordBan: refuse('recordBan'),
    recordUnban: refuse('recordUnban'),
    recordPasswordSet: refuse('recordPasswordSet'),
    recordSessionsReplaced: refuse('recordSessionsReplaced'),
    refuseAccountRemoval: refuse('refuseAccountRemoval'),
    eraseRowsElsewhere: refuse('eraseRowsElsewhere'),
    recordAccountDeletionRequest: refuse('recordAccountDeletionRequest'),
    recordGuestAccountUpgrade: refuse('recordGuestAccountUpgrade'),
    recordPhoneNumberConfirmed: refuse('recordPhoneNumberConfirmed'),
    endOAuthConnections: refuse('endOAuthConnections'),
    recordOAuthConsentAnswer: refuse('recordOAuthConsentAnswer'),
    recordOAuthRefreshRefused: refuse('recordOAuthRefreshRefused'),
    judgeKeyLimits: refuse('judgeKeyLimits'),
    keyLimitsStand: refuse('keyLimitsStand'),
    approvableOrganizations: refuse('approvableOrganizations'),
    judgeProgramApproval: refuse('judgeProgramApproval'),
    dispatchAuthEvent: refuse('dispatchAuthEvent'),
    ...stubs,
  }
}

describe('buildSocialProviders', () => {
  const originalEnv = process.env

  beforeEach(() => {
    // Reset environment before each test
    process.env = { ...originalEnv }
  })

  afterEach(() => {
    // Restore environment after each test
    process.env = originalEnv
  })

  test('returns empty object when authConfig is undefined', () => {
    const result = buildSocialProviders(undefined)
    expect(result).toEqual({})
  })

  test('returns empty object when oauth strategy is not configured', () => {
    const authConfig = { strategies: [{ type: 'emailAndPassword' as const }] } as Auth
    const result = buildSocialProviders(authConfig)
    expect(result).toEqual({})
  })

  test('returns empty object when oauth providers is empty', () => {
    const authConfig = {
      strategies: [{ type: 'oauth' as const, providers: [] as unknown as readonly ['google'] }],
    } as Auth
    const result = buildSocialProviders(authConfig)
    expect(result).toEqual({})
  })

  test('maps single provider from environment variables', () => {
    process.env.GOOGLE_CLIENT_ID = 'test-google-client-id'
    process.env.GOOGLE_CLIENT_SECRET = 'test-google-secret'

    const authConfig = {
      allowSignUp: true,
      strategies: [{ type: 'oauth' as const, providers: ['google'] as const }],
    } as Auth
    const result = buildSocialProviders(authConfig)

    expect(result).toEqual({
      google: {
        clientId: 'test-google-client-id',
        clientSecret: 'test-google-secret',
        disableSignUp: false,
      },
    })
  })

  test('maps multiple providers from environment variables', () => {
    process.env.GOOGLE_CLIENT_ID = 'google-id'
    process.env.GOOGLE_CLIENT_SECRET = 'google-secret'
    process.env.GITHUB_CLIENT_ID = 'github-id'
    process.env.GITHUB_CLIENT_SECRET = 'github-secret'

    const authConfig = {
      allowSignUp: true,
      strategies: [{ type: 'oauth' as const, providers: ['google', 'github'] as const }],
    } as Auth
    const result = buildSocialProviders(authConfig)

    expect(result).toEqual({
      google: {
        clientId: 'google-id',
        clientSecret: 'google-secret',
        disableSignUp: false,
      },
      github: {
        clientId: 'github-id',
        clientSecret: 'github-secret',
        disableSignUp: false,
      },
    })
  })

  test('leaves out a provider whose id or secret is unset, empty or only spaces', () => {
    const authConfig = {
      allowSignUp: true,
      strategies: [{ type: 'oauth' as const, providers: ['google', 'github'] as const }],
    } as Auth
    const env = { GOOGLE_CLIENT_ID: 'google-id', GOOGLE_CLIENT_SECRET: '   ' }

    expect(buildSocialProviders(authConfig, env)).toEqual({})
    expect(
      Object.keys(
        buildSocialProviders(authConfig, {
          ...env,
          GITHUB_CLIENT_ID: 'github-id',
          GITHUB_CLIENT_SECRET: 'github-secret',
        })
      )
    ).toEqual(['github'])
  })

  test('handles mixed case provider names correctly', () => {
    process.env.FACEBOOK_CLIENT_ID = 'fb-id'
    process.env.FACEBOOK_CLIENT_SECRET = 'fb-secret'

    const authConfig = {
      allowSignUp: true,
      strategies: [{ type: 'oauth' as const, providers: ['facebook' as 'google'] as const }],
    } as Auth
    const result = buildSocialProviders(authConfig)

    expect(result).toEqual({
      facebook: {
        clientId: 'fb-id',
        clientSecret: 'fb-secret',
        disableSignUp: false,
      },
    })
  })

  test('closes sign-up on every social provider when allowSignUp is false', () => {
    process.env.GOOGLE_CLIENT_ID = 'google-id'
    process.env.GOOGLE_CLIENT_SECRET = 'google-secret'
    process.env.GITHUB_CLIENT_ID = 'github-id'
    process.env.GITHUB_CLIENT_SECRET = 'github-secret'
    const authConfig = {
      allowSignUp: false,
      strategies: [{ type: 'oauth' as const, providers: ['google', 'github'] as const }],
    } as Auth
    const result = buildSocialProviders(authConfig)

    expect(result['google']?.disableSignUp).toBe(true)
    expect(result['github']?.disableSignUp).toBe(true)
  })

  test('closes sign-up on every social provider when allowSignUp is omitted', () => {
    process.env.GOOGLE_CLIENT_ID = 'google-id'
    process.env.GOOGLE_CLIENT_SECRET = 'google-secret'
    const authConfig = {
      strategies: [{ type: 'oauth' as const, providers: ['google'] as const }],
    } as Auth
    const result = buildSocialProviders(authConfig)

    expect(result['google']?.disableSignUp).toBe(true)
  })
})

describe('buildEmailAndPasswordConfig', () => {
  const mockHandlers = {
    passwordReset: mock(() => Promise.resolve()),
    choosePassword: mock(() => Promise.resolve()),
    verification: mock(() => Promise.resolve()),
    magicLink: mock(() => Promise.resolve()),
    welcome: mock(() => Promise.resolve()),
    emailOtp: mock(() => Promise.resolve()),
    twoFactorBackupCodes: mock(() => Promise.resolve()),
    accountDeletion: mock(() => Promise.resolve()),
    invitation: mock(() => Promise.resolve(true)),
    twoFactorLockout: mock(() => Promise.resolve()),
    inviteLinkReminder: mock(() => Promise.resolve()),
    organizationInvitation: mock(() => Promise.resolve(true)),
  }

  test('returns disabled defaults when authConfig is undefined', () => {
    const result = buildEmailAndPasswordConfig(undefined, mockHandlers)

    expect(result).toMatchObject({
      enabled: false,
      requireEmailVerification: false,
      sendResetPassword: mockHandlers.passwordReset,
      revokeSessionsOnPasswordReset: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      disableSignUp: true,
    })
  })

  test('returns disabled defaults when emailAndPassword strategy is absent', () => {
    const authConfig = { strategies: [{ type: 'magicLink' as const }] } as Auth
    const result = buildEmailAndPasswordConfig(authConfig, mockHandlers)

    expect(result).toMatchObject({
      enabled: false,
      requireEmailVerification: false,
      sendResetPassword: mockHandlers.passwordReset,
      revokeSessionsOnPasswordReset: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      disableSignUp: true,
    })
  })

  test('enables when emailAndPassword strategy is configured', () => {
    const authConfig = { strategies: [{ type: 'emailAndPassword' as const }] } as Auth
    const result = buildEmailAndPasswordConfig(authConfig, mockHandlers)

    expect(result).toMatchObject({
      enabled: true,
      requireEmailVerification: false,
      sendResetPassword: mockHandlers.passwordReset,
      revokeSessionsOnPasswordReset: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
      disableSignUp: true,
    })
  })

  test('opens sign-up only when allowSignUp is true', () => {
    const open = { allowSignUp: true, strategies: [{ type: 'emailAndPassword' as const }] } as Auth
    const closed = {
      allowSignUp: false,
      strategies: [{ type: 'emailAndPassword' as const }],
    } as Auth

    expect(buildEmailAndPasswordConfig(open, mockHandlers).disableSignUp).toBe(false)
    expect(buildEmailAndPasswordConfig(closed, mockHandlers).disableSignUp).toBe(true)
  })

  test('enables email verification when configured', () => {
    const authConfig = {
      strategies: [{ type: 'emailAndPassword' as const, requireEmailVerification: true }],
    } as Auth
    const result = buildEmailAndPasswordConfig(authConfig, mockHandlers)

    expect(result.requireEmailVerification).toBe(true)
  })

  test('disables email verification explicitly when configured', () => {
    const authConfig = {
      strategies: [{ type: 'emailAndPassword' as const, requireEmailVerification: false }],
    } as Auth
    const result = buildEmailAndPasswordConfig(authConfig, mockHandlers)

    expect(result.requireEmailVerification).toBe(false)
  })

  test('requires email verification by default beside an oauth strategy', () => {
    const authConfig = {
      strategies: [
        { type: 'emailAndPassword' as const },
        { type: 'oauth' as const, providers: ['google'] },
      ],
    } as Auth
    expect(buildEmailAndPasswordConfig(authConfig, mockHandlers).requireEmailVerification).toBe(
      true
    )
  })

  test('keeps a written false beside an oauth strategy', () => {
    const authConfig = {
      strategies: [
        { type: 'emailAndPassword' as const, requireEmailVerification: false },
        { type: 'oauth' as const, providers: ['google'] },
      ],
    } as Auth
    expect(buildEmailAndPasswordConfig(authConfig, mockHandlers).requireEmailVerification).toBe(
      false
    )
  })

  test('signs every session out when a password is reset', () => {
    const authConfig = { strategies: [{ type: 'emailAndPassword' as const }] } as Auth
    expect(
      buildEmailAndPasswordConfig(authConfig, mockHandlers).revokeSessionsOnPasswordReset
    ).toBe(true)
  })

  test('always includes password reset handler', () => {
    const authConfig = { strategies: [{ type: 'emailAndPassword' as const }] } as Auth
    const result = buildEmailAndPasswordConfig(authConfig, mockHandlers)

    expect(result.sendResetPassword).toBe(mockHandlers.passwordReset)
  })

  test('always sets standard password length constraints', () => {
    const authConfig = {
      strategies: [{ type: 'emailAndPassword' as const, requireEmailVerification: true }],
    } as Auth
    const result = buildEmailAndPasswordConfig(authConfig, mockHandlers)

    expect(result.minPasswordLength).toBe(8)
    expect(result.maxPasswordLength).toBe(128)
  })
})

describe('buildRateLimitConfig', () => {
  test('returns disabled configuration', () => {
    const result = buildRateLimitConfig()

    expect(result).toEqual({
      enabled: false,
      window: 60,
      max: 100,
    })
  })
})

describe('buildAuthHooks', () => {
  test('returns hooks object with before middleware', () => {
    const result = buildAuthHooks(undefined, undefined, policiesWith({}))

    expect(result).toHaveProperty('before')
    expect(typeof result.before).toBe('function')
  })

  test('password validation rejects passwords shorter than 8 characters', async () => {
    const hooks = buildAuthHooks(undefined, undefined, policiesWith({}))
    const mockCtx = {
      path: '/admin/create-user',
      body: { password: '1234567' }, // 7 characters
    }

    await expect(hooks.before(mockCtx as any)).rejects.toThrow(
      'Password must be at least 8 characters'
    )
  })

  test('password validation rejects passwords longer than 128 characters', async () => {
    const hooks = buildAuthHooks(undefined, undefined, policiesWith({}))
    const longPassword = 'a'.repeat(129)
    const mockCtx = {
      path: '/admin/create-user',
      body: { password: longPassword },
    }

    await expect(hooks.before(mockCtx as any)).rejects.toThrow(
      'Password must not exceed 128 characters'
    )
  })

  test('password validation accepts valid 8-character password', async () => {
    const hooks = buildAuthHooks(undefined, undefined, policiesWith({}))
    const mockCtx = {
      path: '/admin/create-user',
      body: { password: '12345678' }, // Exactly 8 characters
    }

    await expect(hooks.before(mockCtx as any)).resolves.toBeUndefined()
  })

  test('password validation accepts valid 128-character password', async () => {
    const hooks = buildAuthHooks(undefined, undefined, policiesWith({}))
    const validPassword = 'a'.repeat(128)
    const mockCtx = {
      path: '/admin/create-user',
      body: { password: validPassword },
    }

    await expect(hooks.before(mockCtx as any)).resolves.toBeUndefined()
  })

  test("password validation enforces the app's higher minimum", async () => {
    const authConfig = {
      strategies: [{ type: 'emailAndPassword' as const, minPasswordLength: 12 }],
    } as Auth
    const hooks = buildAuthHooks(undefined, authConfig, policiesWith({}))
    const tooShort = { path: '/admin/create-user', body: { password: 'a'.repeat(11) } }
    const enough = { path: '/admin/create-user', body: { password: 'a'.repeat(12) } }

    await expect(hooks.before(tooShort as any)).rejects.toThrow(
      'Password must be at least 12 characters'
    )
    await expect(hooks.before(enough as any)).resolves.toBeUndefined()
  })

  test('password validation keeps the 8 floor under a lower undecoded minimum', async () => {
    const authConfig = {
      strategies: [{ type: 'emailAndPassword', minPasswordLength: 4 }],
    } as unknown as Auth
    const hooks = buildAuthHooks(undefined, authConfig, policiesWith({}))
    const mockCtx = { path: '/admin/create-user', body: { password: 'a'.repeat(7) } }

    await expect(hooks.before(mockCtx as any)).rejects.toThrow(
      'Password must be at least 8 characters'
    )
  })

  test('password validation does not run for other endpoints', async () => {
    const hooks = buildAuthHooks(undefined, undefined, policiesWith({}))
    const mockCtx = {
      path: '/auth/signin',
      body: { password: '123' }, // Invalid password, but should not be validated
    }

    await expect(hooks.before(mockCtx as any)).resolves.toBeUndefined()
  })

  test('password validation allows missing password field', async () => {
    const hooks = buildAuthHooks(undefined, undefined, policiesWith({}))
    const mockCtx = {
      path: '/admin/create-user',
      body: { email: 'user@example.com' }, // No password field
    }

    await expect(hooks.before(mockCtx as any)).resolves.toBeUndefined()
  })

  test('password validation allows undefined password', async () => {
    const hooks = buildAuthHooks(undefined, undefined, policiesWith({}))
    const mockCtx = {
      path: '/admin/create-user',
      body: { password: undefined },
    }

    await expect(hooks.before(mockCtx as any)).resolves.toBeUndefined()
  })
})

describe('buildAuthPlugins', () => {
  const mockHandlers = {
    passwordReset: mock(() => Promise.resolve()),
    choosePassword: mock(() => Promise.resolve()),
    verification: mock(() => Promise.resolve()),
    magicLink: mock(() => Promise.resolve()),
    welcome: mock(() => Promise.resolve()),
    emailOtp: mock(() => Promise.resolve()),
    twoFactorBackupCodes: mock(() => Promise.resolve()),
    accountDeletion: mock(() => Promise.resolve()),
    invitation: mock(() => Promise.resolve(true)),
    twoFactorLockout: mock(() => Promise.resolve()),
    inviteLinkReminder: mock(() => Promise.resolve()),
    organizationInvitation: mock(() => Promise.resolve(true)),
  }

  test('includes only openAPI plugin when authConfig is undefined', () => {
    const result = buildAuthPlugins(mockHandlers, undefined)

    expect(result.length).toBe(1) // Only openAPI
    expect(result[0]).toBeDefined()
  })

  test('includes openAPI and admin when auth is configured', () => {
    const authConfig = { strategies: [{ type: 'emailAndPassword' as const }] } as Auth
    const result = buildAuthPlugins(mockHandlers, authConfig)

    // openAPI + admin + jwt (peer of oauth-provider) + oauthProvider + its grant
    // standing check and client metadata bounds + organization
    // + the mailed sign-in's authorize request + the console scope check + the MCP resource refusal (MCP off) + the loopback sign-in client guard
    expect(result.length).toBe(11)
  })

  test('includes two-factor plugin when enabled', () => {
    const authConfig = {
      strategies: [{ type: 'emailAndPassword' as const }],
      twoFactor: true,
    } as Auth
    const result = buildAuthPlugins(mockHandlers, authConfig)

    // openAPI + admin + jwt + oauthProvider + its grant standing check and client metadata bounds +
    // organization + twoFactor + its passwordless second step + its destination
    // keeper + its lockout notice and unlock route
    // + the mailed sign-in's authorize request + the console scope check + the MCP resource refusal (MCP off)
    expect(result.length).toBe(15)
    const ids = result.map((plugin) => (plugin as { readonly id?: string }).id)
    expect(ids.indexOf('sovrium-mailed-authorize-request')).toBe(ids.indexOf('two-factor') + 4)
    expect(ids.indexOf('sovrium-passwordless-two-factor')).toBe(ids.indexOf('two-factor') + 1)
    expect(ids.indexOf('sovrium-two-factor-destination')).toBe(ids.indexOf('two-factor') + 2)
    expect(ids.indexOf('sovrium-two-factor-lockout')).toBe(ids.indexOf('two-factor') + 3)
  })

  test('includes magic link plugin when strategy is configured', () => {
    const authConfig = {
      strategies: [{ type: 'magicLink' as const }],
    } as Auth
    const result = buildAuthPlugins(mockHandlers, authConfig)

    // openAPI + admin + magicLink + jwt + oauthProvider + its grant standing check and client metadata bounds
    // + organization
    // + the mailed sign-in's authorize request + the console scope check + the MCP resource refusal (MCP off)
    expect(result.length).toBe(12)
  })

  test('includes all plugins when all enabled', () => {
    const authConfig = {
      strategies: [{ type: 'emailAndPassword' as const }, { type: 'magicLink' as const }],
      twoFactor: true,
    } as Auth
    const result = buildAuthPlugins(mockHandlers, authConfig)

    // openAPI + admin + magicLink + jwt + oauthProvider + its grant standing check and client metadata bounds
    // + organization + twoFactor + passwordless second step + destination + lockout
    // + the mailed sign-in's authorize request + the console scope check + the MCP resource refusal (MCP off)
    expect(result.length).toBe(16)
  })

  test('mounts the device-authorization plugin only beside apiKeys, with its redemption endpoint', () => {
    const ids = (config: Partial<Auth>) =>
      buildAuthPlugins(mockHandlers, {
        strategies: [{ type: 'emailAndPassword' as const }],
        ...config,
      } as Auth).map((plugin) => (plugin as { readonly id?: string }).id)

    expect(ids({ apiKeys: true })).not.toContain('device-authorization')
    expect(ids({ deviceAuthorization: true })).not.toContain('device-authorization')
    expect(ids({ apiKeys: true, deviceAuthorization: true })).toContain('device-authorization')

    const device = buildAuthPlugins(mockHandlers, {
      strategies: [{ type: 'emailAndPassword' as const }],
      apiKeys: true,
      deviceAuthorization: true,
    } as Auth).find((plugin) => (plugin as { readonly id?: string }).id === 'device-authorization')
    const endpoints = (device as { readonly endpoints: Record<string, { readonly path: string }> })
      .endpoints
    expect(Object.values(endpoints).map((endpoint) => endpoint.path)).toContain('/device/api-key')
  })

  test('includes only enabled plugins in combination', () => {
    const authConfig = {
      strategies: [{ type: 'emailAndPassword' as const }, { type: 'magicLink' as const }],
      // twoFactor not enabled
    } as Auth
    const result = buildAuthPlugins(mockHandlers, authConfig)

    // openAPI + admin + magicLink + jwt + oauthProvider + its grant standing check and client metadata bounds
    // + organization (no twoFactor)
    // + the mailed sign-in's authorize request + the console scope check + the MCP resource refusal (MCP off)
    expect(result.length).toBe(12)
  })
})

describe('buildAuthHooks — admin role write-boundary guards', () => {
  const emailPasswordAuth = {
    strategies: [{ type: 'emailAndPassword' as const }],
  } as unknown as Auth

  const customRoleAuth = {
    strategies: [{ type: 'emailAndPassword' as const }],
    roles: [
      { name: 'engineer', level: 80 },
      { name: 'customer-member', level: 20 },
    ],
  } as unknown as Auth

  /** Deps that would fail loudly if a guard consulted the DB unexpectedly. */
  const noDbDeps = policiesWith({})

  describe('unassignable role → 400', () => {
    test('rejects an invented role on /admin/set-role', async () => {
      const hooks = buildAuthHooks(undefined, emailPasswordAuth, noDbDeps)
      const ctx = { path: '/admin/set-role', body: { userId: 'u1', role: 'superadmin' } }

      await expect(hooks.before(ctx as any)).rejects.toThrow("Role 'superadmin' is not assignable")
    })

    test('the message enumerates the valid roles', async () => {
      const hooks = buildAuthHooks(undefined, customRoleAuth, noDbDeps)
      const ctx = { path: '/admin/set-role', body: { userId: 'u1', role: 'superadmin' } }

      await expect(hooks.before(ctx as any)).rejects.toThrow(
        /Valid roles: admin, admin-editor, admin-viewer, customer-member, engineer, member, operator, viewer\./
      )
    })

    test('reads the nested role on /admin/update-user (body.data.role)', async () => {
      // Reading `body.role` here would silently skip validation on this endpoint.
      const hooks = buildAuthHooks(undefined, emailPasswordAuth, noDbDeps)
      const ctx = { path: '/admin/update-user', body: { userId: 'u1', data: { role: 'nope' } } }

      await expect(hooks.before(ctx as any)).rejects.toThrow("Role 'nope' is not assignable")
    })

    test('rejects a bad segment smuggled behind a good one in a comma list', async () => {
      const hooks = buildAuthHooks(undefined, emailPasswordAuth, noDbDeps)
      const ctx = { path: '/admin/set-role', body: { userId: 'u1', role: 'member,superadmin' } }

      await expect(hooks.before(ctx as any)).rejects.toThrow("Role 'superadmin' is not assignable")
    })

    test('rejects a bad element in an array payload', async () => {
      const hooks = buildAuthHooks(undefined, emailPasswordAuth, noDbDeps)
      const ctx = {
        path: '/admin/set-role',
        body: { userId: 'u1', role: ['member', 'superadmin'] },
      }

      await expect(hooks.before(ctx as any)).rejects.toThrow("Role 'superadmin' is not assignable")
    })

    test('accepts an app-declared custom role', async () => {
      const hooks = buildAuthHooks(
        undefined,
        customRoleAuth,
        policiesWith({
          readUserRole: () => Promise.resolve('member'),
          countActiveAdmins: () => Promise.resolve(5),
        })
      )
      const ctx = { path: '/admin/set-role', body: { userId: 'u1', role: 'engineer' } }

      await expect(hooks.before(ctx as any)).resolves.toBeUndefined()
    })

    test('accepts the admin-tier role names', async () => {
      for (const role of ['operator', 'admin-editor', 'admin-viewer']) {
        const hooks = buildAuthHooks(
          undefined,
          emailPasswordAuth,
          policiesWith({
            readUserRole: () => Promise.resolve('member'),
            countActiveAdmins: () => Promise.resolve(5),
          })
        )
        const ctx = { path: '/admin/set-role', body: { userId: 'u1', role } }

        await expect(hooks.before(ctx as any)).resolves.toBeUndefined()
      }
    })

    test('a body with no role at all is left to Better Auth', async () => {
      const hooks = buildAuthHooks(undefined, emailPasswordAuth, noDbDeps)
      const ctx = { path: '/admin/set-role', body: {} }

      await expect(hooks.before(ctx as any)).resolves.toBeUndefined()
    })

    test('does not run on an unrelated admin path', async () => {
      const hooks = buildAuthHooks(undefined, emailPasswordAuth, noDbDeps)
      const ctx = { path: '/admin/list-users', body: { role: 'superadmin' } }

      await expect(hooks.before(ctx as any)).resolves.toBeUndefined()
    })
  })

  describe('last-admin lockout → 409', () => {
    test('refuses to demote the only remaining admin', async () => {
      const hooks = buildAuthHooks(
        undefined,
        emailPasswordAuth,
        policiesWith({
          readUserRole: () => Promise.resolve('admin'),
          countActiveAdmins: () => Promise.resolve(1),
        })
      )
      const ctx = { path: '/admin/set-role', body: { userId: 'u1', role: 'member' } }

      await expect(hooks.before(ctx as any)).rejects.toThrow(
        'Cannot remove the last remaining admin'
      )
    })

    test('allows the demotion when a second active admin exists', async () => {
      // Positive control: without this, a hardcoded always-409 would pass.
      const hooks = buildAuthHooks(
        undefined,
        emailPasswordAuth,
        policiesWith({
          readUserRole: () => Promise.resolve('admin'),
          countActiveAdmins: () => Promise.resolve(2),
        })
      )
      const ctx = { path: '/admin/set-role', body: { userId: 'u1', role: 'member' } }

      await expect(hooks.before(ctx as any)).resolves.toBeUndefined()
    })

    test('does not fire when the target is not currently an admin', async () => {
      // A one-admin app must still be able to demote a member to viewer.
      const hooks = buildAuthHooks(
        undefined,
        emailPasswordAuth,
        policiesWith({
          readUserRole: () => Promise.resolve('member'),
          countActiveAdmins: () => Promise.resolve(1),
        })
      )
      const ctx = { path: '/admin/set-role', body: { userId: 'u1', role: 'viewer' } }

      await expect(hooks.before(ctx as any)).resolves.toBeUndefined()
    })

    test('does not fire when the new role is itself admin', async () => {
      const hooks = buildAuthHooks(
        undefined,
        emailPasswordAuth,
        policiesWith({
          readUserRole: () => Promise.resolve('admin'),
          countActiveAdmins: () => Promise.reject(new Error('must not count')),
        })
      )
      const ctx = { path: '/admin/set-role', body: { userId: 'u1', role: 'admin' } }

      await expect(hooks.before(ctx as any)).resolves.toBeUndefined()
    })

    test('does not fire on /admin/create-user (it cannot demote anyone)', async () => {
      const hooks = buildAuthHooks(undefined, emailPasswordAuth, noDbDeps)
      const ctx = { path: '/admin/create-user', body: { role: 'member' } }

      await expect(hooks.before(ctx as any)).resolves.toBeUndefined()
    })

    test('a failed count skips the guard rather than blocking', async () => {
      const hooks = buildAuthHooks(
        undefined,
        emailPasswordAuth,
        policiesWith({
          readUserRole: () => Promise.resolve('admin'),
          countActiveAdmins: () => Promise.resolve(undefined),
        })
      )
      const ctx = { path: '/admin/set-role', body: { userId: 'u1', role: 'member' } }

      await expect(hooks.before(ctx as any)).resolves.toBeUndefined()
    })

    test('counts the app-resolved admin role, not the literal admin, for custom-role apps', async () => {
      const seen: string[][] = []
      const hooks = buildAuthHooks(
        undefined,
        customRoleAuth,
        policiesWith({
          readUserRole: () => Promise.resolve('engineer'),
          countActiveAdmins: (roles) => {
            seen.push([...roles])
            return Promise.resolve(1)
          },
        })
      )
      const ctx = { path: '/admin/set-role', body: { userId: 'u1', role: 'customer-member' } }

      await expect(hooks.before(ctx as any)).rejects.toThrow(
        "Promote another user to 'engineer' first."
      )
      // The resolved top role AND the literal admin — mirroring isAdminEquivalent.
      expect(seen[0]?.sort()).toEqual(['admin', 'engineer'])
    })
  })

  describe('impersonation target → 403', () => {
    test('refuses to impersonate an admin-tier target', async () => {
      const hooks = buildAuthHooks(
        undefined,
        emailPasswordAuth,
        policiesWith({
          readUserRole: () => Promise.resolve('operator'),
          countActiveAdmins: () => Promise.reject(new Error('must not count')),
        })
      )
      const ctx = { path: '/admin/impersonate-user', body: { userId: 'u1' } }

      await expect(hooks.before(ctx as any)).rejects.toThrow('You cannot impersonate admins')
    })

    test('allows impersonating a plain member', async () => {
      // Positive control: without this, a blanket always-403 would pass.
      const hooks = buildAuthHooks(
        undefined,
        emailPasswordAuth,
        policiesWith({
          readUserRole: () => Promise.resolve('member'),
          countActiveAdmins: () => Promise.reject(new Error('must not count')),
        })
      )
      const ctx = { path: '/admin/impersonate-user', body: { userId: 'u1' } }

      await expect(hooks.before(ctx as any)).resolves.toBeUndefined()
    })

    test('refuses a resolved-top-custom-role target (implicit admin tier)', async () => {
      const hooks = buildAuthHooks(
        undefined,
        customRoleAuth,
        policiesWith({
          readUserRole: () => Promise.resolve('engineer'),
          countActiveAdmins: () => Promise.reject(new Error('must not count')),
        })
      )
      const ctx = { path: '/admin/impersonate-user', body: { userId: 'u1' } }

      await expect(hooks.before(ctx as any)).rejects.toThrow('You cannot impersonate admins')
    })

    test('an unknown target user id falls through to Better Auth', async () => {
      const hooks = buildAuthHooks(
        undefined,
        emailPasswordAuth,
        policiesWith({
          readUserRole: () => Promise.resolve(undefined),
          countActiveAdmins: () => Promise.reject(new Error('must not count')),
        })
      )
      const ctx = { path: '/admin/impersonate-user', body: { userId: 'ghost' } }

      await expect(hooks.before(ctx as any)).resolves.toBeUndefined()
    })
  })
})

/**
 * A stand-in for the slice of the endpoint context the set-user-password branch
 * reads, plus a recorder for the one call it is supposed to make.
 *
 * `deleteUserSessions` is the framework-native teardown the admin plugin's own
 * `ban-user` / `revoke-user-sessions` / `remove-user` routes call, so recording
 * it is recording the real contract rather than a Sovrium invention.
 */
const ctxFor = (
  returned: unknown,
  body: unknown,
  path = '/admin/set-user-password'
): { readonly ctx: unknown; readonly revoked: string[] } => {
  const revoked: string[] = []
  return {
    revoked,
    ctx: {
      path,
      body,
      context: {
        returned,
        internalAdapter: {
          deleteUserSessions: (userId: string) => {
            revoked.push(userId)
            return Promise.resolve()
          },
        },
      },
    },
  }
}

/** The policies with the connection ending recorded, as a password set that stood runs it. */
const endingConnections = () => {
  const ended: string[] = []
  const policies = policiesWith({
    endOAuthConnections: ({ userId }) => {
      ended.push(userId)
      return Promise.resolve()
    },
  })
  return { ended, policies }
}

describe('buildAuthHooks — admin set-user-password session revocation', () => {
  test('revokes the target user sessions and connections after a successful set', async () => {
    const { ended, policies } = endingConnections()
    const hooks = buildAuthHooks(undefined, undefined, policies)
    const { ctx, revoked } = ctxFor({ status: true }, { userId: 'u1', newPassword: 'x' })

    await hooks.after(ctx as any)

    expect(revoked).toEqual(['u1'])
    expect(ended).toEqual(['u1'])
  })

  test('revokes when the endpoint returned an HTTP 200 Response', async () => {
    const { ended, policies } = endingConnections()
    const hooks = buildAuthHooks(undefined, undefined, policies)
    const { ctx, revoked } = ctxFor(new Response('{}', { status: 200 }), { userId: 'u1' })

    await hooks.after(ctx as any)

    expect(revoked).toEqual(['u1'])
    expect(ended).toEqual(['u1'])
  })

  test('does NOT revoke when the set was rejected', async () => {
    // A 400 (short password) or 404 (unknown user) rotated nothing. Revoking
    // anyway would turn a REJECTED request into a forced logout — a rejected
    // call must leave the account exactly as it found it.
    const hooks = buildAuthHooks(undefined, undefined, policiesWith({}))
    const { ctx, revoked } = ctxFor(new Response('{}', { status: 400 }), { userId: 'u1' })

    await hooks.after(ctx as any)

    expect(revoked).toEqual([])
  })

  test('does NOT revoke when the endpoint returned nothing at all', async () => {
    const hooks = buildAuthHooks(undefined, undefined, policiesWith({}))
    const { ctx, revoked } = ctxFor(undefined, { userId: 'u1' })

    await hooks.after(ctx as any)

    expect(revoked).toEqual([])
  })

  test('does NOT revoke when the body carries no usable user id', async () => {
    // Better Auth coerces `userId` to a non-empty string before the handler
    // runs, so this is unreachable through the endpoint. It is asserted anyway
    // because the alternative on a malformed body is `deleteUserSessions('')`,
    // and what that matches is an adapter-level question this layer should not
    // be betting on.
    const hooks = buildAuthHooks(undefined, undefined, policiesWith({}))
    const { ctx, revoked } = ctxFor({ status: true }, { newPassword: 'x' })

    await hooks.after(ctx as any)

    expect(revoked).toEqual([])
  })

  test('does not revoke for any other endpoint', async () => {
    const hooks = buildAuthHooks(undefined, undefined, policiesWith({}))
    const { ctx, revoked } = ctxFor({ status: true }, { userId: 'u1' }, '/admin/update-user')

    await hooks.after(ctx as any)

    expect(revoked).toEqual([])
  })
})

describe('buildAdvancedConfig session cookie', () => {
  // The request-credential predicate decides whether the API looks a session
  // up at all. It must recognise the cookie Better Auth actually sets under
  // THIS config, in both transport postures, or a signed-in request is
  // answered as anonymous.
  test.each([true, false])(
    'the session cookie Better Auth sets (secure=%p) is the one the predicate recognises',
    (useSecureCookies) => {
      const { sessionToken } = getCookies({
        advanced: { ...buildAdvancedConfig(), useSecureCookies },
      })

      expect(sessionToken.name).toBe(
        `${useSecureCookies ? '__Secure-' : ''}better-auth.session_token`
      )
      expect(hasSessionCookie(`lang=fr; ${sessionToken.name}=abc.sig`)).toBe(true)
    }
  )
})

describe('buildAdvancedConfig origin check', () => {
  // On a developer's loopback the auth library's origin check is off; under the
  // desktop app it stays on, so a page on another 127.0.0.1 port cannot sign in
  // or sign out through the engine.
  test('stays on under the desktop app, on the same loopback posture', () => {
    const saved = process.env.SOVRIUM_INSTALL_METHOD
    try {
      process.env.SOVRIUM_INSTALL_METHOD = 'desktop'
      expect(buildAdvancedConfig().disableCSRFCheck).toBe(false)
      delete process.env.SOVRIUM_INSTALL_METHOD
      expect(buildAdvancedConfig().disableCSRFCheck).toBe(
        buildAdvancedConfig().useSecureCookies === false
      )
    } finally {
      if (saved === undefined) delete process.env.SOVRIUM_INSTALL_METHOD
      else process.env.SOVRIUM_INSTALL_METHOD = saved
    }
  })
})

describe('buildAdvancedConfig client address', () => {
  // Better Auth records a session's address with `getIP`. Under this config it
  // reads only the header the engine writes, so a forwarding header the
  // request carried never becomes a session's recorded address.
  const advanced = buildAdvancedConfig()

  test('reads the address the engine wrote', () => {
    const headers = new Headers({ [CLIENT_ADDRESS_HEADER]: '198.51.100.7' })
    expect(getIP(headers, { advanced })).toBe('198.51.100.7')
  })

  test('never reads X-Forwarded-For, X-Real-IP or CF-Connecting-IP', () => {
    const headers = new Headers({
      'x-forwarded-for': '203.0.113.50',
      'x-real-ip': '203.0.113.51',
      'cf-connecting-ip': '203.0.113.52',
    })
    expect(getIP(headers, { advanced })).not.toMatch(/^203\.0\.113\./)
  })

  test('the engine header wins over a forwarding header beside it', () => {
    const headers = new Headers({
      'x-forwarded-for': '203.0.113.50',
      [CLIENT_ADDRESS_HEADER]: '198.51.100.7',
    })
    expect(getIP(headers, { advanced })).toBe('198.51.100.7')
  })
})
