/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  AuthSchema,
  ImmediateAccountDeletionSchema,
  InvitationTokenExpirySchema,
  getEnabledStrategies,
  hasStrategy,
  type Auth,
} from '.'

describe('AuthSchema', () => {
  describe('valid configurations', () => {
    test('should accept minimal configuration with single strategy', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
      }
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.strategies!).toHaveLength(1)
      expect(result.strategies![0]!.type).toBe('emailAndPassword')
    })

    test('should accept multiple strategies', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }, { type: 'magicLink' as const }],
      }
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.strategies!).toHaveLength(2)
    })

    test('should accept strategy with config options', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const, minPasswordLength: 12 }],
      }
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.strategies![0]!.type).toBe('emailAndPassword')
    })

    test('should accept emailAndPassword with requireEmailVerification', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const, requireEmailVerification: true }],
      }
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.strategies![0]!.type).toBe('emailAndPassword')
    })

    test('should accept OAuth strategy with providers', () => {
      const input = {
        strategies: [
          { type: 'emailAndPassword' as const },
          { type: 'oauth' as const, providers: ['google', 'github'] },
        ],
      }
      const result = Schema.decodeUnknownSync(AuthSchema)(input)
      expect(result.strategies!).toHaveLength(2)
      const oauth = result.strategies!.find((s) => s.type === 'oauth')
      expect(oauth).toBeDefined()
      if (oauth?.type === 'oauth') {
        expect(oauth.providers).toEqual(['google', 'github'])
      }
    })

    test('should accept OAuth as the only strategy', () => {
      const input = {
        strategies: [{ type: 'oauth' as const, providers: ['google', 'github'] }],
      }
      const result = Schema.decodeUnknownSync(AuthSchema)(input)
      expect(result.strategies!).toHaveLength(1)
      expect(result.strategies![0]!.type).toBe('oauth')
    })

    test('should accept magicLink strategy with allowSignUp', () => {
      const input = {
        strategies: [{ type: 'magicLink' as const, allowSignUp: false }],
      }
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.strategies![0]!.type).toBe('magicLink')
    })

    test('should accept configuration with defaultRole', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
        defaultRole: 'viewer',
      }
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.defaultRole).toBe('viewer')
    })

    test('should reject an undeclared defaultRole even with no auth.roles', () => {
      const decode = Schema.decodeUnknownSync(AuthSchema)
      const strategies = [{ type: 'emailAndPassword' as const }]
      expect(() => decode({ strategies, defaultRole: 'superadmin' })).toThrow(
        "Default role 'superadmin' is not a built-in role or defined in auth.roles"
      )
      expect(() => decode({ strategies, defaultRole: 'operator' })).toThrow(
        "Default role 'operator' is not a built-in role or defined in auth.roles"
      )
    })

    test('should accept configuration with custom roles', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
        roles: [{ name: 'editor', description: 'Can edit content', level: 30 }],
      }
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.roles).toHaveLength(1)
    })

    test('should accept enterprise configuration with all strategies', () => {
      const input = {
        strategies: [
          { type: 'emailAndPassword' as const },
          { type: 'magicLink' as const },
          { type: 'oauth' as const, providers: ['google', 'github'] },
        ],
        twoFactor: true,
        roles: [{ name: 'editor', level: 30 }],
        defaultRole: 'member',
      }
      const result = Schema.decodeUnknownSync(AuthSchema)(input)
      expect(result.strategies!).toHaveLength(3)
      expect(result.twoFactor).toBe(true)
    })

    test('should accept email templates configuration', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
        emailTemplates: {
          verification: {
            subject: 'Verify your email',
            text: 'Click to verify: $url',
          },
          resetPassword: {
            subject: 'Reset your password',
            text: 'Click the link to reset your password: $url',
          },
          magicLink: {
            subject: 'Sign in to MyApp',
            text: 'Click to sign in: $url',
            html: '<p>Click <a href="$url">here</a> to sign in.</p>',
          },
        },
      }
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.emailTemplates?.verification?.subject).toBe('Verify your email')
      expect(result.emailTemplates?.resetPassword?.text).toBe(
        'Click the link to reset your password: $url'
      )
      expect(result.emailTemplates?.magicLink?.html).toContain('$url')
    })
  })

  describe('invalid configurations', () => {
    test('should reject empty object (missing strategies)', () => {
      const input = {}
      expect(() => Schema.decodeSync(AuthSchema)(input)).toThrow()
    })

    test('should reject config with empty strategies array', () => {
      const input = {
        strategies: [],
      }
      expect(() => Schema.decodeSync(AuthSchema)(input)).toThrow()
    })

    test('should reject duplicate strategy types', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }, { type: 'emailAndPassword' as const }],
      }
      expect(() => Schema.decodeSync(AuthSchema)(input)).toThrow()
    })

    test('should strip unknown top-level fields (Effect Schema default behavior)', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
        unknownField: 'value',
      }
      // Effect Schema strips unknown fields by default (lenient mode)
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.strategies!).toHaveLength(1)
      expect(result).not.toHaveProperty('unknownField')
    })
  })

  describe('validation rules', () => {
    test('should reject two-factor without emailAndPassword', () => {
      const input = {
        strategies: [{ type: 'magicLink' as const }],
        twoFactor: true,
      }
      expect(() => Schema.decodeSync(AuthSchema)(input)).toThrow(
        'Two-factor authentication requires emailAndPassword strategy'
      )
    })

    test('should reject two-factor with only oauth', () => {
      const input = {
        strategies: [{ type: 'oauth' as const, providers: ['google'] }],
        twoFactor: true,
      }
      expect(() => Schema.decodeUnknownSync(AuthSchema)(input)).toThrow(
        'Two-factor authentication requires emailAndPassword strategy'
      )
    })

    test('should accept two-factor with emailAndPassword', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
        twoFactor: true,
      }
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.twoFactor).toBe(true)
    })
  })

  describe('scopeTables', () => {
    test('should accept configuration with scopeTables array', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
        scopeTables: ['clients', 'projects'],
      }
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.scopeTables).toEqual(['clients', 'projects'])
    })

    test('should accept single-entry scopeTables array', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
        scopeTables: ['workspaces'],
      }
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.scopeTables).toEqual(['workspaces'])
    })

    test('should accept config without scopeTables (optional field)', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
      }
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.scopeTables).toBeUndefined()
    })

    test('should reject empty scopeTables array', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
        scopeTables: [],
      }
      expect(() => Schema.decodeSync(AuthSchema)(input)).toThrow(
        'scopeTables must contain at least one table-slug if defined'
      )
    })

    test('should reject scopeTables entry that does not start with a letter', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
        scopeTables: ['1clients'],
      }
      expect(() => Schema.decodeSync(AuthSchema)(input)).toThrow(
        "Invalid scopeTables entry '1clients'"
      )
    })

    test('should reject scopeTables entry with invalid characters', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
        scopeTables: ['clients!'],
      }
      expect(() => Schema.decodeSync(AuthSchema)(input)).toThrow(
        "Invalid scopeTables entry 'clients!'"
      )
    })

    test('should reject duplicate scopeTables entries', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
        scopeTables: ['clients', 'projects', 'clients'],
      }
      expect(() => Schema.decodeSync(AuthSchema)(input)).toThrow(
        'Duplicate scopeTables entries: clients'
      )
    })

    test('should reject empty string in scopeTables', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
        scopeTables: [''],
      }
      // Schema.minLength(1) on the inner string rejects this before validateScopeTables runs
      expect(() => Schema.decodeSync(AuthSchema)(input)).toThrow()
    })

    test('should accept scopeTables alongside roles and defaultRole', () => {
      const input = {
        strategies: [{ type: 'emailAndPassword' as const }],
        roles: [{ name: 'customer-admin', level: 50 }],
        defaultRole: 'customer-admin',
        scopeTables: ['clients', 'projects'],
      }
      const result = Schema.decodeSync(AuthSchema)(input)
      expect(result.scopeTables).toEqual(['clients', 'projects'])
      expect(result.defaultRole).toBe('customer-admin')
    })
  })

  describe('schema metadata', () => {
    // A filter is a `check` ON the node, so the annotations are read on the node
    // directly.
    const annotations: Readonly<Record<string, unknown>> = AuthSchema.ast.annotations ?? {}

    test('should have title annotation', () => {
      expect(annotations['title']).toBe('Authentication Configuration')
    })

    test('should have description annotation', () => {
      expect(annotations['description']).toContain('Authentication configuration')
    })

    test('should have examples annotation', () => {
      const examples = annotations['examples'] as ReadonlyArray<unknown> | undefined
      expect(examples).toBeDefined()
      expect(examples!.length).toBeGreaterThan(0)
      // First example should be minimal config with strategies array
      expect(examples![0]).toEqual({
        strategies: [{ type: 'emailAndPassword' }],
      })
    })
  })
})

describe('hasStrategy', () => {
  test('should return true for emailAndPassword strategy', () => {
    const auth: Auth = { strategies: [{ type: 'emailAndPassword' }] }
    expect(hasStrategy(auth, 'emailAndPassword')).toBe(true)
  })

  test('should return true for magicLink strategy', () => {
    const auth: Auth = { strategies: [{ type: 'magicLink' }] }
    expect(hasStrategy(auth, 'magicLink')).toBe(true)
  })

  test('should return true for oauth strategy with providers', () => {
    const auth: Auth = {
      strategies: [{ type: 'oauth', providers: ['google'] }],
    }
    expect(hasStrategy(auth, 'oauth')).toBe(true)
  })

  test('should return true for strategy with config object', () => {
    const auth: Auth = {
      strategies: [{ type: 'emailAndPassword', minPasswordLength: 12 }],
    }
    expect(hasStrategy(auth, 'emailAndPassword')).toBe(true)
  })

  test('should return false for absent strategy', () => {
    const auth: Auth = { strategies: [{ type: 'emailAndPassword' }] }
    expect(hasStrategy(auth, 'magicLink')).toBe(false)
  })

  test('should return false for undefined config', () => {
    expect(hasStrategy(undefined, 'emailAndPassword')).toBe(false)
  })
})

describe('getEnabledStrategies', () => {
  test('should return all enabled strategies', () => {
    const auth: Auth = {
      strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
    }
    const enabled = getEnabledStrategies(auth)
    expect(enabled).toContain('emailAndPassword')
    expect(enabled).toContain('magicLink')
    expect(enabled).toHaveLength(2)
  })

  test('should include oauth when configured', () => {
    const auth: Auth = {
      strategies: [{ type: 'emailAndPassword' }, { type: 'oauth', providers: ['google'] }],
    }
    const enabled = getEnabledStrategies(auth)
    expect(enabled).toContain('emailAndPassword')
    expect(enabled).toContain('oauth')
    expect(enabled).toHaveLength(2)
  })

  test('should include strategies with config objects', () => {
    const auth: Auth = {
      strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
    }
    const enabled = getEnabledStrategies(auth)
    expect(enabled).toContain('emailAndPassword')
    expect(enabled).toHaveLength(1)
  })

  test('should return empty array for undefined', () => {
    expect(getEnabledStrategies(undefined)).toEqual([])
  })
})

describe('getEnabledStrategies - any strategy present', () => {
  test('should return true when at least one strategy is defined', () => {
    const emailAuth: Auth = { strategies: [{ type: 'emailAndPassword' }] }
    const magicAuth: Auth = { strategies: [{ type: 'magicLink' }] }
    const oauthAuth: Auth = { strategies: [{ type: 'oauth', providers: ['google'] }] }
    expect(getEnabledStrategies(emailAuth).length > 0).toBe(true)
    expect(getEnabledStrategies(magicAuth).length > 0).toBe(true)
    expect(getEnabledStrategies(oauthAuth).length > 0).toBe(true)
  })

  test('should return false when no strategies defined', () => {
    expect(getEnabledStrategies({ strategies: [] } as any).length > 0).toBe(false)
  })

  test('should return false for undefined', () => {
    expect(getEnabledStrategies(undefined).length > 0).toBe(false)
  })
})

describe('InvitationTokenExpirySchema', () => {
  test('should accept duration string with seconds', () => {
    const result = Schema.decodeSync(InvitationTokenExpirySchema)('30s')
    expect(result).toBe('30s')
  })

  test('should accept duration string with minutes', () => {
    const result = Schema.decodeSync(InvitationTokenExpirySchema)('15m')
    expect(result).toBe('15m')
  })

  test('should accept duration string with hours (default convention "72h")', () => {
    const result = Schema.decodeSync(InvitationTokenExpirySchema)('72h')
    expect(result).toBe('72h')
  })

  test('should accept duration string with days', () => {
    const result = Schema.decodeSync(InvitationTokenExpirySchema)('7d')
    expect(result).toBe('7d')
  })

  test('should accept positive integer milliseconds', () => {
    const result = Schema.decodeSync(InvitationTokenExpirySchema)(259_200_000)
    expect(result).toBe(259_200_000)
  })

  test('should reject zero or negative numbers', () => {
    expect(() => Schema.decodeSync(InvitationTokenExpirySchema)(0)).toThrow()
    expect(() => Schema.decodeSync(InvitationTokenExpirySchema)(-1000)).toThrow()
  })

  test('should reject non-integer milliseconds', () => {
    expect(() => Schema.decodeSync(InvitationTokenExpirySchema)(1500.5)).toThrow()
  })

  test('should reject duration strings with invalid units', () => {
    expect(() => Schema.decodeSync(InvitationTokenExpirySchema)('72y')).toThrow()
    expect(() => Schema.decodeSync(InvitationTokenExpirySchema)('72 hours')).toThrow()
  })

  test('should reject duration strings with leading zeros / non-positive integers', () => {
    expect(() => Schema.decodeSync(InvitationTokenExpirySchema)('0h')).toThrow()
    expect(() => Schema.decodeSync(InvitationTokenExpirySchema)('-1h')).toThrow()
  })

  test('should reject empty strings and arbitrary values', () => {
    expect(() => Schema.decodeSync(InvitationTokenExpirySchema)('')).toThrow()
    expect(() => Schema.decodeUnknownSync(InvitationTokenExpirySchema)({ ms: 1000 })).toThrow()
  })
})

describe('AuthSchema with invitationTokenExpiry', () => {
  test('should accept invitationTokenExpiry as duration string', () => {
    const input = {
      strategies: [{ type: 'emailAndPassword' }],
      invitationTokenExpiry: '24h',
    }
    const result = Schema.decodeUnknownSync(AuthSchema)(input)
    expect(result.invitationTokenExpiry).toBe('24h')
  })

  test('should accept invitationTokenExpiry as milliseconds', () => {
    const input = {
      strategies: [{ type: 'emailAndPassword' }],
      invitationTokenExpiry: 86_400_000, // 24h in ms
    }
    const result = Schema.decodeUnknownSync(AuthSchema)(input)
    expect(result.invitationTokenExpiry).toBe(86_400_000)
  })

  test('should accept omitted invitationTokenExpiry (defaults applied at runtime)', () => {
    const input = {
      strategies: [{ type: 'emailAndPassword' }],
    }
    const result = Schema.decodeUnknownSync(AuthSchema)(input)
    expect(result.invitationTokenExpiry).toBeUndefined()
  })

  test('should reject invitationTokenExpiry with invalid duration string', () => {
    const input = {
      strategies: [{ type: 'emailAndPassword' }],
      invitationTokenExpiry: '72years',
    }
    expect(() => Schema.decodeUnknownSync(AuthSchema)(input)).toThrow()
  })
})

describe('AuthSchema with immediateAccountDeletion', () => {
  test('should leave the option absent when omitted (the door is open by default at runtime)', () => {
    const result = Schema.decodeSync(AuthSchema)({
      strategies: [{ type: 'emailAndPassword' }],
    })
    expect(result.immediateAccountDeletion).toBeUndefined()
  })

  test('should accept false to close the immediate door', () => {
    const result = Schema.decodeSync(AuthSchema)({
      strategies: [{ type: 'emailAndPassword' }],
      immediateAccountDeletion: false,
    })
    expect(result.immediateAccountDeletion).toBe(false)
  })

  test('should reject a value that is not a boolean', () => {
    expect(() => Schema.decodeUnknownSync(ImmediateAccountDeletionSchema)('yes')).toThrow()
    expect(() =>
      Schema.decodeUnknownSync(AuthSchema)({
        strategies: [{ type: 'emailAndPassword' }],
        immediateAccountDeletion: 'off',
      })
    ).toThrow()
  })
})

describe('AuthSchema — SSO-only apps', () => {
  const okta = {
    id: 'okta',
    type: 'oidc' as const,
    label: 'Sign in with Okta',
    oidc: {
      issuer: 'https://acme.okta.com',
      clientId: '0oa1b2c3d4',
      clientSecret: '$env.OKTA_CLIENT_SECRET',
    },
  }

  test('accepts empty or absent strategies when an identity provider is declared', () => {
    expect(Schema.decodeSync(AuthSchema)({ strategies: [], sso: [okta] }).sso).toHaveLength(1)
    expect(Schema.decodeSync(AuthSchema)({ sso: [okta] }).strategies).toBeUndefined()
  })

  test('refuses an auth block with neither a strategy nor an identity provider', () => {
    expect(() => Schema.decodeSync(AuthSchema)({ strategies: [] })).toThrow(
      /at least one strategy, or at least one identity provider/
    )
    expect(() => Schema.decodeSync(AuthSchema)({})).toThrow()
  })
})

const withLoginPage = (loginPage: string) =>
  Schema.decodeSync(AuthSchema)({
    strategies: [{ type: 'emailAndPassword' }],
    loginPage,
  })

describe('AuthSchema — loginPage', () => {
  test('is optional, so an app without it keeps the engine default', () => {
    const auth = Schema.decodeSync(AuthSchema)({ strategies: [{ type: 'emailAndPassword' }] })
    expect(auth.loginPage).toBeUndefined()
  })

  test.each(['/login', '/account/sign-in', '/fr/connexion', '/'])('accepts the path %s', (path) => {
    expect(withLoginPage(path).loginPage).toBe(path)
  })

  test.each([
    'account/sign-in',
    'https://evil.example/login',
    '//evil.example/login',
    '/\\evil.example',
    '/login?next=/admin',
    '/login#form',
    '/sign in',
    '',
  ])('refuses %j, which is not a plain path on this app', (path) => {
    expect(() => withLoginPage(path)).toThrow(/must be a path on this app/)
  })
})
