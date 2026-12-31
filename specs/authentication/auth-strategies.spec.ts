/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { OAuthProvider } from '@/domain/models/app/auth'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Auth Strategy Configuration
 *
 * Source: src/domain/models/app/auth/strategies.ts
 *
 * User Story: US-AUTH-STRATEGIES-001 (Configure Authentication Strategies)
 * Schema: AuthStrategiesSchema - NonEmptyArray of discriminated union strategies
 *
 * Tests validate that:
 * - strategies accepts an array of typed strategy objects
 * - Supported types: emailAndPassword, magicLink, oauth
 * - Each type has its own configuration options
 * - At least one strategy is required
 * - Duplicate strategy types are rejected
 * - Unknown strategy types are rejected
 * - Strategy-specific options are validated per type
 * - emailAndPassword defaults: minPasswordLength=8, autoSignIn=true
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (8 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 */

test.describe('US-AUTH-AUTH-STRATEGIES: Auth Strategy Configuration', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ============================================================================

  test(
    'APP-AUTH-STRATEGIES-001: should accept array of strategy objects with type field',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Application configured with a single emailAndPassword strategy
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User navigates to the application
      await page.goto('/')

      // THEN: Application starts successfully (no schema validation error)
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-STRATEGIES-002: should support emailAndPassword, magicLink, and oauth strategy types',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Application configured with all three supported strategy types
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [
            { type: 'emailAndPassword' },
            { type: 'magicLink' },
            { type: 'oauth', providers: ['google', 'github'] },
          ],
        },
      })

      // WHEN: User navigates to the application
      await page.goto('/')

      // THEN: Application starts successfully with all three strategies enabled
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-STRATEGIES-003: should accept strategy-specific configuration options per type',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: Application with strategies using type-specific options:
      //   - emailAndPassword with minPasswordLength=12, requireEmailVerification=true
      //   - magicLink with allowSignUp=false
      //   - oauth with providers=['google', 'github', 'microsoft']
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [
            {
              type: 'emailAndPassword',
              minPasswordLength: 12,
              requireEmailVerification: true,
            },
            {
              type: 'magicLink',
              allowSignUp: false,
            },
            {
              type: 'oauth',
              providers: ['google', 'github', 'microsoft'],
            },
          ],
        },
      })

      // WHEN: User navigates to the application
      await page.goto('/')

      // THEN: Application starts successfully with all strategy-specific options applied
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')
    }
  )

  test(
    'APP-AUTH-STRATEGIES-004: should reject configuration when no strategies are defined',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Application with auth configured but empty strategies array
      // WHEN: Server attempts to start with empty strategies
      // THEN: Schema validation rejects the configuration (no strategy and no SSO provider)
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            // Type-valid since SSO-only apps exist; refused because auth.sso is absent too.
            strategies: [],
          },
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-STRATEGIES-005: should reject configuration with duplicate strategy types',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Application with two emailAndPassword strategies (duplicate type)
      // WHEN: Server attempts to start with duplicate strategy types
      // THEN: Schema validation rejects with "Duplicate strategy types" error
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [
              { type: 'emailAndPassword' },
              { type: 'emailAndPassword', minPasswordLength: 12 },
            ],
          },
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-STRATEGIES-006: should reject configuration with unknown strategy type',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: Application with an unsupported strategy type 'sms'
      // WHEN: Server attempts to start with unknown strategy type
      // THEN: Schema validation rejects the unknown type (Union discriminator fails)
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            // @ts-expect-error — testing invalid schema: unsupported strategy type
            strategies: [{ type: 'sms' }],
          },
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-STRATEGIES-007: should validate strategy-specific required options',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: OAuth strategy without required 'providers' field
      // WHEN: Server attempts to start with invalid oauth configuration
      // THEN: Schema validation rejects because 'providers' is required for oauth type
      await expect(async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            // @ts-expect-error — testing invalid schema: oauth without required providers
            strategies: [{ type: 'oauth' }],
          },
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-STRATEGIES-008: should apply emailAndPassword defaults when options are omitted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, signUp, page }) => {
      // GIVEN: Application with minimal emailAndPassword strategy (no explicit options)
      // Defaults should be: minPasswordLength=8, autoSignIn=true
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User signs up with a password meeting default minimum length (8 chars)
      await signUp({
        email: 'alice@example.com',
        password: 'Pass1234',
        name: 'Alice Johnson',
      })

      // THEN: Sign-up succeeds with 8-character password (default minPasswordLength=8)
      await page.goto('/')
      await expect(page).toHaveTitle('test-app - Powered by Sovrium')

      // WHEN: User signs up with a password below default minimum length (7 chars)
      // THEN: Sign-up is rejected because password is too short
      await expect(async () => {
        await signUp({
          email: 'bob@example.com',
          password: 'Short1!',
          name: 'Bob Smith',
        })
      }).rejects.toThrow()
    }
  )

  test(
    'APP-AUTH-STRATEGIES-009: validation refuses maxPasswordLength, expirationMinutes and codeMinutes, naming the fixed figure that replaced each, and refuses a minPasswordLength below 8 naming the floor, while 8 and 12 are accepted',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: a bookbinding studio's config written for an older release, one
      // removed sign-in bound per strategy
      const removed = [
        {
          strategy: { type: 'emailAndPassword', maxPasswordLength: 64 },
          key: 'maxPasswordLength',
          figure: '128 characters',
        },
        {
          strategy: { type: 'magicLink', expirationMinutes: 30 },
          key: 'expirationMinutes',
          figure: '15 minutes',
        },
        { strategy: { type: 'phone', codeMinutes: 3 }, key: 'codeMinutes', figure: '5 minutes' },
      ] as const

      for (const { strategy, key, figure } of removed) {
        // WHEN: the config is validated
        const refused = await validateConfig(studioWith([strategy]))

        // THEN: it is refused, naming the key and the figure every app now has
        expect(refused.exitCode, key).toBe(1)
        expect(refused.stderr).toContain(`\`${key}\` has been removed`)
        expect(refused.stderr).toContain(figure)
      }

      // WHEN: the studio asks for passwords of 7 characters
      const belowFloor = await validateConfig(
        studioWith([{ type: 'emailAndPassword', minPasswordLength: 7 }])
      )

      // THEN: it is refused, naming the floor of 8
      expect(belowFloor.exitCode).toBe(1)
      expect(belowFloor.stderr).toContain('minPasswordLength')
      expect(belowFloor.stderr).toContain('at least 8 characters')

      // WHEN: the studio, with a sign-in page of its own, asks for 8, then for 12
      for (const minPasswordLength of [8, 12]) {
        const accepted = await validateConfig(
          withSignInPage(studioWith([{ type: 'emailAndPassword', minPasswordLength }]), [
            { strategy: 'email' },
          ])
        )

        // THEN: each is accepted without a word
        expect(accepted.exitCode, String(minPasswordLength)).toBe(0)
        expect(accepted.stderr).toBe('')
      }
    }
  )

  test(
    'APP-AUTH-STRATEGIES-010: validation accepts the fourteen added social providers, and still refuses a provider that gives no address or has no built-in sign-in, naming it',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      // GIVEN: a reading club offering sign-in through every added provider, on a
      // sign-in page of its own
      const everyAdded = withSignInPage(
        socialApp([...ADDED_PROVIDERS]),
        ADDED_PROVIDERS.map((provider) => ({ strategy: 'oauth', provider }))
      )

      // WHEN: the config is validated
      const accepted = await validateConfig(everyAdded)

      // THEN: it is accepted without a word
      expect(accepted.exitCode).toBe(0)
      expect(accepted.stderr).toBe('')

      for (const provider of NOT_OFFERED) {
        // WHEN: the club names a provider that gives no address, or has no built-in sign-in
        const refused = await validateConfig(unofferedApp(provider))

        // THEN: it is refused, naming the provider
        expect(refused.exitCode, `"${provider}" should be refused`).toBe(1)
        expect(refused.stderr).toContain(provider)
      }
    }
  )

  test(
    'APP-AUTH-STRATEGIES-011: a social sign-in started through each added provider sends the browser to that provider own sign-in address, with the client id read from its environment variable and a callback on this app',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: the reading club with every added provider, each with credentials
      await startServerWithSchema(socialApp([...ADDED_PROVIDERS]), {
        env: providerCredentials(ADDED_PROVIDERS),
      })

      for (const provider of ADDED_PROVIDERS) {
        // WHEN: a visitor starts a sign-in through the provider, as the button does
        const started = await request.post('/api/auth/sign-in/social', {
          data: { provider, callbackURL: '/' },
        })

        // THEN: the answer sends her to the provider's own sign-in address
        expect(started.status(), `${provider} should start a sign-in`).toBe(200)
        const { url } = (await started.json()) as { readonly url: string }
        const authorize = new URL(url)
        expect(`${authorize.origin}${authorize.pathname}`, provider).toBe(
          AUTHORIZATION_ADDRESS[provider]
        )

        // AND: with this app's client id, and a callback on this app
        expect(authorize.searchParams.get('client_id'), provider).toBe(`spec-${provider}-client-id`)
        const callback = new URL(authorize.searchParams.get('redirect_uri') ?? '')
        expect(callback.pathname, provider).toBe(`/api/auth/callback/${provider}`)
      }
    }
  )

  test(
    'APP-AUTH-STRATEGIES-012: Apple answer, posted back from Apple own site with the browser cookies, reaches the callback and is judged by its state, while the same post from any other site is still refused',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: a reading club offering Sign in with Apple, served at its
      // public address, where the origin of every cross-site post is checked
      await startServerWithSchema(socialApp(['apple']), {
        env: { ...providerCredentials(['apple']), BASE_URL: 'https://club-lecture.example.com' },
      })
      const applePost = (origin: string) =>
        request.post('/api/auth/callback/apple', {
          headers: {
            origin,
            cookie: 'club-visit=returning',
            'content-type': 'application/x-www-form-urlencoded',
          },
          data: 'state=a-state-this-app-never-issued&code=apple-code-0412',
          maxRedirects: 0,
        })

      // WHEN: Apple's page posts its answer back, as its form_post mode does
      const fromApple = await applePost('https://appleid.apple.com')

      // THEN: it is not refused for where it came from: the callback answers
      // with a redirect, judging the answer by its state like any callback
      expect(fromApple.status()).toBe(302)
      expect(fromApple.headers()['location']).toBeTruthy()

      // WHEN: a look-alike site posts the same answer
      const fromElsewhere = await applePost('https://appleid.apple.com.example.net')

      // THEN: it is refused for its origin, as before
      expect(fromElsewhere.status()).toBe(403)
    }
  )

  test(
    'APP-AUTH-STRATEGIES-013: beside an allowed-domain list, a social provider that never says an address is verified refuses validation, naming the provider and allowedEmailDomains, while Apple, Discord and the others validate there',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      for (const provider of NEVER_VERIFIED) {
        // GIVEN: a workshop that keeps its accounts to its own domain, and
        // offers sign-in through a provider that never says an address is verified
        const app = keptToDomain(['google', provider])

        // WHEN: the config is validated
        const refused = await validateConfig(app)

        // THEN: it is refused, naming the provider and the list it could never satisfy
        expect(refused.exitCode, `"${provider}" beside the list should be refused`).toBe(1)
        expect(refused.stderr).toContain(provider)
        expect(refused.stderr).toContain('allowedEmailDomains')
      }

      // CONTROL: the providers that say an address is verified validate beside the list
      const proving = ADDED_PROVIDERS.filter(
        (provider) => !NEVER_VERIFIED.has(provider) && !FLAG_PROVES_NOTHING.has(provider)
      )
      const accepted = await validateConfig(keptToDomain(proving))
      expect(accepted.exitCode).toBe(0)
    }
  )

  test(
    'APP-AUTH-STRATEGIES-014: each social sign-in button names its provider as the provider writes it',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sign-in page with a button for GitHub, LinkedIn and X
      const providers = ['github', 'linkedin', 'twitter'] as const
      await startServerWithSchema(
        {
          ...socialApp(providers),
          pages: [
            {
              name: 'login',
              path: '/login',
              meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the club' },
              components: providers.map((provider) => ({
                type: 'form' as const,
                props: { id: `oauth-${provider}` },
                action: {
                  type: 'auth' as const,
                  method: 'login' as const,
                  strategy: 'oauth' as const,
                  provider,
                  onSuccess: { navigate: '/' },
                },
              })),
            },
          ],
        },
        { env: providerCredentials(providers) }
      )

      // WHEN: a visitor opens it
      await page.goto('/login')

      // THEN: each button names its provider the way the provider writes it
      await expect(page.locator('#oauth-github [data-oauth-provider="github"]')).toHaveText(
        'Sign in with GitHub'
      )
      await expect(page.locator('#oauth-linkedin [data-oauth-provider="linkedin"]')).toHaveText(
        'Sign in with LinkedIn'
      )
      await expect(page.locator('#oauth-twitter [data-oauth-provider="twitter"]')).toHaveText(
        'Sign in with X'
      )
    }
  )

  test(
    'APP-AUTH-STRATEGIES-015: Facebook and Zoom are read as providers that never prove an address, so beside an allowed-domain list each refuses validation naming the provider and allowedEmailDomains, while Salesforce validates there',
    { tag: ['@spec', '@domain:auth'] },
    async () => {
      for (const provider of FLAG_PROVES_NOTHING) {
        // GIVEN: a workshop that keeps its accounts to its own domain, and
        // offers sign-in through a provider whose flag proves no address
        const app = keptToDomain(['google', provider])

        // WHEN: the config is validated
        const refused = await validateConfig(app)

        // THEN: it is refused, naming the provider and the list it could never satisfy
        expect(refused.exitCode, `"${provider}" beside the list should be refused`).toBe(1)
        expect(refused.stderr).toContain(provider)
        expect(refused.stderr).toContain('allowedEmailDomains')
      }

      // CONTROL: Salesforce, whose flag is set by a link mailed to the address, validates there
      expect((await validateConfig(keptToDomain(['google', 'salesforce']))).exitCode).toBe(0)
    }
  )

  test(
    'APP-AUTH-STRATEGIES-016: no road makes an account without an address its owner can reach, so an administrator account creation with an address on the reserved .invalid domain is refused and leaves no account, while the same creation with a real address succeeds',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      // GIVEN: the bindery, whose administrator opens accounts for its apprentices
      await startServerWithSchema({
        name: 'atelier-reliure',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      })
      await createAuthenticatedAdmin({ email: 'marceau@atelier-marceau.example', name: 'Marceau' })
      const create = (email: string) =>
        request.post('/api/auth/admin/create-user', {
          data: { email, name: 'Apprentie', password: 'Cuir-Grain-Fil-2026', role: 'member' },
        })
      const accounts = async (email: string) =>
        Number(
          (
            (
              await executeQuery(
                'SELECT count(*)::int AS n FROM auth."user" WHERE lower(email) = lower($1)',
                [email]
              )
            ).rows[0] as { readonly n: number }
          ).n
        )

      // WHEN: the administrator opens an account on an address nobody can reach
      const refused = await create('apprentie@atelier.invalid')

      // THEN: it is refused as an address nobody can reach, and no account exists
      expect(refused.status()).toBe(400)
      expect(((await refused.json()) as { readonly message?: string }).message).toMatch(/address/i)
      expect(await accounts('apprentie@atelier.invalid')).toBe(0)

      // CONTROL: the same creation with a real address opens the account
      expect((await create('apprentie@atelier-marceau.example')).status()).toBe(200)
      expect(await accounts('apprentie@atelier-marceau.example')).toBe(1)
    }
  )

  test(
    "APP-AUTH-STRATEGIES-017: no road moves an account to an address its owner cannot reach, so an administrator's change of a member's address to one on the reserved .invalid domain and the member's own change to one are refused with 400 and the address stays, while a change to a real address succeeds",
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      request,
      executeQuery,
    }) => {
      // GIVEN: the bindery's administrator, and Apolline, an apprentice signed in on her own browser
      await startServerWithSchema({
        name: 'atelier-reliure',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
      })
      await createAuthenticatedAdmin({ email: 'marceau@atelier-marceau.example', name: 'Marceau' })
      const apolline = {
        email: 'apolline@atelier-marceau.example',
        name: 'Apolline Garnier',
        password: 'Cuir-Grain-Fil-2026',
      }
      const created = await request.post('/api/auth/admin/create-user', {
        data: { ...apolline, role: 'member' },
      })
      expect(created.status()).toBe(200)
      const id = ((await created.json()) as { readonly user: { readonly id: string } }).user.id
      await page.goto('/')
      const own = await browser.newContext({ baseURL: new URL(page.url()).origin })
      expect(
        (
          await own.request.post('/api/auth/sign-in/email', {
            data: { email: apolline.email, password: apolline.password },
          })
        ).status()
      ).toBe(200)
      const addressOf = async () =>
        (
          (await executeQuery('SELECT email FROM auth."user" WHERE id = $1', [id])).rows[0] as {
            readonly email: string
          }
        ).email

      // WHEN: the administrator moves her account to an address nobody can reach
      const byAdmin = await request.post('/api/auth/admin/update-user', {
        data: { userId: id, data: { email: 'apolline@atelier.invalid' } },
      })

      // THEN: it is refused as an address nobody can reach, and her address stays
      expect(byAdmin.status()).toBe(400)
      expect(((await byAdmin.json()) as { readonly message?: string }).message).toMatch(/address/i)
      expect(await addressOf()).toBe(apolline.email)

      // WHEN: she asks the same change herself
      const bySelf = await own.request.post('/api/auth/change-email', {
        data: { newEmail: 'apolline@atelier.invalid' },
      })

      // THEN: it is refused the same way, and her address stays
      expect(bySelf.status()).toBe(400)
      expect(await addressOf()).toBe(apolline.email)

      // CONTROL: the administrator's change to a real address is made
      const real = await request.post('/api/auth/admin/update-user', {
        data: { userId: id, data: { email: 'apolline.garnier@atelier-marceau.example' } },
      })
      expect(real.status()).toBe(200)
      expect(await addressOf()).toBe('apolline.garnier@atelier-marceau.example')
    }
  )

  test(
    'APP-AUTH-STRATEGIES-021: a password of 128 characters signs up and a password of 129 is refused, on an app that sets no length at all',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, signUp, page, executeQuery }) => {
      // GIVEN: a bookbinding studio signing in with a password, length left unset
      await startServerWithSchema({
        name: 'atelier-reliure',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })

      // WHEN: Margaux signs up with a 128-character passphrase
      const longest = await signUp({
        email: 'margaux@atelier-reliure.test',
        password: `Reliure-${'a'.repeat(120)}`,
        name: 'Margaux Petit',
      })

      // THEN: her account is created
      expect(longest.user.email).toBe('margaux@atelier-reliure.test')

      // WHEN: Théo signs up with one character more
      const tooLong = await page.request.post('/api/auth/sign-up/email', {
        data: {
          email: 'theo@atelier-reliure.test',
          password: `Reliure-${'a'.repeat(121)}`,
          name: 'Théo Martin',
        },
      })

      // THEN: the sign-up is refused, and no account exists for him
      expect(tooLong.status()).toBe(400)
      expect(((await tooLong.json()) as { readonly code?: string }).code).toBe('PASSWORD_TOO_LONG')
      const accounts = await executeQuery(
        'SELECT count(*)::int AS n FROM auth."user" WHERE email = $1',
        ['theo@atelier-reliure.test']
      )
      expect((accounts.rows[0] as { readonly n: number }).n).toBe(0)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying all strategy configuration behaviors together
  // Generated from 16 @spec tests - see individual @spec tests for exhaustive criteria
  // ============================================================================

  test(
    'APP-AUTH-STRATEGIES-REGRESSION: developer can configure authentication strategies correctly',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      startServerWithSchema,
      signUp,
      page,
      browser,
      createAuthenticatedAdmin,
      request,
      executeQuery,
      serverOutput,
    }) => {
      await test.step('APP-AUTH-STRATEGIES-001: accepts array of strategy objects with type field', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [{ type: 'emailAndPassword' }],
          },
        })
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-STRATEGIES-008: applies emailAndPassword defaults', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: {
              strategies: [{ type: 'emailAndPassword' }],
            },
          },
          { reuseIfSame: true }
        )
        // Default minPasswordLength=8: 8-char password should succeed
        await signUp({
          email: 'alice@example.com',
          password: 'Pass1234',
          name: 'Alice Johnson',
        })
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-STRATEGIES-021: a password is at most 128 characters on every app', async () => {
        await startServerWithSchema(
          { name: 'test-app', auth: { strategies: [{ type: 'emailAndPassword' }] } },
          { reuseIfSame: true }
        )
        const longest = await signUp({
          email: 'margaux@example.com',
          password: `Reliure-${'a'.repeat(120)}`,
          name: 'Margaux Petit',
        })
        expect(longest.user.email).toBe('margaux@example.com')
        const tooLong = await page.request.post('/api/auth/sign-up/email', {
          data: {
            email: 'theo@example.com',
            password: `Reliure-${'a'.repeat(121)}`,
            name: 'Théo Martin',
          },
        })
        expect(tooLong.status()).toBe(400)
      })

      await test.step('APP-AUTH-STRATEGIES-002: supports all three strategy types simultaneously', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [
              { type: 'emailAndPassword' },
              { type: 'magicLink' },
              { type: 'oauth', providers: ['google', 'github'] },
            ],
          },
        })
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-STRATEGIES-003: accepts strategy-specific configuration options', async () => {
        await startServerWithSchema({
          name: 'test-app',
          auth: {
            strategies: [
              {
                type: 'emailAndPassword',
                minPasswordLength: 12,
                requireEmailVerification: true,
              },
              { type: 'magicLink', allowSignUp: false },
              { type: 'oauth', providers: ['google', 'github', 'microsoft'] },
            ],
          },
        })
        await page.goto('/')
        await expect(page).toHaveTitle('test-app - Powered by Sovrium')
      })

      await test.step('APP-AUTH-STRATEGIES-004: rejects empty strategies array', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            // Type-valid since SSO-only apps exist; refused because auth.sso is absent too.
            auth: { strategies: [] },
          })
        }).rejects.toThrow()
      })

      await test.step('APP-AUTH-STRATEGIES-005: rejects duplicate strategy types', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              strategies: [
                { type: 'emailAndPassword' },
                { type: 'emailAndPassword', minPasswordLength: 12 },
              ],
            },
          })
        }).rejects.toThrow()
      })

      await test.step('APP-AUTH-STRATEGIES-006: rejects unknown strategy type', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              // @ts-expect-error — testing invalid schema: unsupported strategy type
              strategies: [{ type: 'sms' }],
            },
          })
        }).rejects.toThrow()
      })

      await test.step('APP-AUTH-STRATEGIES-007: validates required options per strategy type', async () => {
        await expect(async () => {
          await startServerWithSchema({
            name: 'test-app',
            auth: {
              // @ts-expect-error — testing invalid schema: oauth without required providers
              strategies: [{ type: 'oauth' }],
            },
          })
        }).rejects.toThrow()
      })

      await test.step('APP-AUTH-STRATEGIES-010: the added social providers validate, providers without an address do not', async () => {
        const accepted = await validateConfig(socialApp([...ADDED_PROVIDERS]))
        expect(accepted.exitCode).toBe(0)
        for (const provider of NOT_OFFERED) {
          const refused = await validateConfig(unofferedApp(provider))
          expect(refused.exitCode).toBe(1)
          expect(refused.stderr).toContain(provider)
        }
      })

      await test.step('APP-AUTH-STRATEGIES-011: each added provider starts its own sign-in', async () => {
        await startServerWithSchema(socialApp([...ADDED_PROVIDERS]), {
          env: providerCredentials(ADDED_PROVIDERS),
        })
        for (const provider of ADDED_PROVIDERS) {
          const started = await page.request.post('/api/auth/sign-in/social', {
            data: { provider, callbackURL: '/' },
          })
          expect(started.status(), provider).toBe(200)
          const authorize = new URL(((await started.json()) as { readonly url: string }).url)
          expect(`${authorize.origin}${authorize.pathname}`).toBe(AUTHORIZATION_ADDRESS[provider])
          expect(authorize.searchParams.get('client_id')).toBe(`spec-${provider}-client-id`)
        }
      })

      await test.step('APP-AUTH-STRATEGIES-013: a provider that never proves an address refuses the allowed-domain list', async () => {
        for (const provider of NEVER_VERIFIED) {
          const refused = await validateConfig(keptToDomain(['google', provider]))
          expect(refused.exitCode, provider).toBe(1)
          expect(refused.stderr).toContain(provider)
          expect(refused.stderr).toContain('allowedEmailDomains')
        }
        const proving = ADDED_PROVIDERS.filter(
          (provider) => !NEVER_VERIFIED.has(provider) && !FLAG_PROVES_NOTHING.has(provider)
        )
        expect((await validateConfig(keptToDomain(proving))).exitCode).toBe(0)
      })

      await test.step('APP-AUTH-STRATEGIES-015: Facebook and Zoom never prove an address, Salesforce does', async () => {
        for (const provider of FLAG_PROVES_NOTHING) {
          const refused = await validateConfig(keptToDomain(['google', provider]))
          expect(refused.exitCode, provider).toBe(1)
          expect(refused.stderr).toContain(provider)
          expect(refused.stderr).toContain('allowedEmailDomains')
        }
        expect((await validateConfig(keptToDomain(['google', 'salesforce']))).exitCode).toBe(0)
      })

      await test.step('APP-AUTH-STRATEGIES-014: each button names its provider as the provider writes it', async () => {
        const providers = ['github', 'linkedin', 'twitter'] as const
        await startServerWithSchema(
          {
            ...socialApp(providers),
            pages: [
              {
                name: 'login',
                path: '/login',
                meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to the club' },
                components: providers.map((provider) => ({
                  type: 'form' as const,
                  props: { id: `oauth-${provider}` },
                  action: {
                    type: 'auth' as const,
                    method: 'login' as const,
                    strategy: 'oauth' as const,
                    provider,
                    onSuccess: { navigate: '/' },
                  },
                })),
              },
            ],
          },
          { env: providerCredentials(providers) }
        )
        await page.goto('/login')
        await expect(page.locator('#oauth-github [data-oauth-provider="github"]')).toHaveText(
          'Sign in with GitHub'
        )
        await expect(page.locator('#oauth-linkedin [data-oauth-provider="linkedin"]')).toHaveText(
          'Sign in with LinkedIn'
        )
        await expect(page.locator('#oauth-twitter [data-oauth-provider="twitter"]')).toHaveText(
          'Sign in with X'
        )
      })

      await test.step('APP-AUTH-STRATEGIES-016: no account at an address nobody can reach', async () => {
        await startServerWithSchema({
          name: 'atelier-reliure',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        })
        await createAuthenticatedAdmin({
          email: 'marceau@atelier-marceau.example',
          name: 'Marceau',
        })
        const refused = await createApprentice(request, 'apprentie@atelier.invalid')
        expect(refused.status()).toBe(400)
        expect(((await refused.json()) as { readonly message?: string }).message).toMatch(
          /address/i
        )
        const left = await executeQuery(
          'SELECT count(*)::int AS n FROM auth."user" WHERE lower(email) = lower($1)',
          ['apprentie@atelier.invalid']
        )
        expect((left.rows[0] as { readonly n: number }).n).toBe(0)
        expect(
          (await createApprentice(request, 'apprentie@atelier-marceau.example')).status()
        ).toBe(200)
      })

      await test.step('APP-AUTH-STRATEGIES-017: no road moves an account to an address nobody can reach', async () => {
        const id = (
          (
            await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [
              'apprentie@atelier-marceau.example',
            ])
          ).rows[0] as { readonly id: string }
        ).id
        const addressOf = async () =>
          (
            (await executeQuery('SELECT email FROM auth."user" WHERE id = $1', [id])).rows[0] as {
              readonly email: string
            }
          ).email
        const byAdmin = await request.post('/api/auth/admin/update-user', {
          data: { userId: id, data: { email: 'apprentie@atelier.invalid' } },
        })
        expect(byAdmin.status()).toBe(400)
        expect(await addressOf()).toBe('apprentie@atelier-marceau.example')
        await page.goto('/')
        const own = await browser.newContext({ baseURL: new URL(page.url()).origin })
        expect(
          (
            await own.request.post('/api/auth/sign-in/email', {
              data: { email: 'apprentie@atelier-marceau.example', password: 'Cuir-Grain-Fil-2026' },
            })
          ).status()
        ).toBe(200)
        const bySelf = await own.request.post('/api/auth/change-email', {
          data: { newEmail: 'apprentie@atelier.invalid' },
        })
        expect(bySelf.status()).toBe(400)
        expect(await addressOf()).toBe('apprentie@atelier-marceau.example')
        await own.close()
      })

      await test.step("APP-AUTH-STRATEGIES-012: Apple's form post reaches its callback, a look-alike's is refused", async () => {
        await startServerWithSchema(socialApp(['apple']), {
          env: { ...providerCredentials(['apple']), BASE_URL: 'https://club-lecture.example.com' },
        })
        for (const [origin, status] of [
          ['https://appleid.apple.com', 302],
          ['https://appleid.apple.com.example.net', 403],
        ] as const) {
          const posted = await page.request.post('/api/auth/callback/apple', {
            headers: {
              origin,
              cookie: 'club-visit=returning',
              'content-type': 'application/x-www-form-urlencoded',
            },
            data: 'state=a-state-this-app-never-issued&code=apple-code-0412',
            maxRedirects: 0,
          })
          expect(posted.status(), origin).toBe(status)
        }
      })

      await test.step('APP-AUTH-STRATEGIES-018 + APP-AUTH-STRATEGIES-019 + APP-AUTH-STRATEGIES-020: a social provider without its credentials is off: no button, a 404 start, one warning line', async () => {
        await startServerWithSchema(halfConfiguredApp, {
          env: HALF_CONFIGURED_ENV,
          mode: 'spawn',
        })
        const lines = serverOutput().split('\n')
        expect(
          lines.filter((line) => /google/i.test(line) && line.includes('GOOGLE_CLIENT_SECRET'))
        ).toHaveLength(1)
        expect(lines.filter((line) => line.includes('GITHUB_CLIENT'))).toHaveLength(0)
        expect(serverOutput()).not.toContain('spec-google-client-id')
        for (const method of ['login', 'signup'] as const) {
          await page.goto(`/${method}`)
          await expect(
            page.locator(`#${method}-github [data-oauth-provider="github"]`)
          ).toBeVisible()
          await expect(page.locator('[data-oauth-provider="google"]')).toHaveCount(0)
          await expect(page.getByText(/Google/)).toHaveCount(0)
        }
        // 404 OK: a provider that is off answers exactly as one never listed
        const google = await request.post('/api/auth/sign-in/social', {
          data: { provider: 'google', callbackURL: '/' },
        })
        expect(google.status()).toBe(404)
        const github = await request.post('/api/auth/sign-in/social', {
          data: { provider: 'github', callbackURL: '/' },
        })
        expect(github.status()).toBe(200)
        expect(((await github.json()) as { readonly url: string }).url).toContain('github.com')
      })

      await test.step('APP-AUTH-STRATEGIES-009: the removed sign-in bounds are refused naming their figure, and the floor of 8 holds', async () => {
        const maxLength = await validateConfig(
          studioWith([{ type: 'emailAndPassword', maxPasswordLength: 64 }])
        )
        expect(maxLength.exitCode).toBe(1)
        expect(maxLength.stderr).toContain('`maxPasswordLength` has been removed')
        expect(maxLength.stderr).toContain('128 characters')
        const linkLifetime = await validateConfig(
          studioWith([{ type: 'magicLink', expirationMinutes: 30 }])
        )
        expect(linkLifetime.exitCode).toBe(1)
        expect(linkLifetime.stderr).toContain('15 minutes')
        const codeLifetime = await validateConfig(studioWith([{ type: 'phone', codeMinutes: 3 }]))
        expect(codeLifetime.exitCode).toBe(1)
        expect(codeLifetime.stderr).toContain('5 minutes')
        const belowFloor = await validateConfig(
          studioWith([{ type: 'emailAndPassword', minPasswordLength: 7 }])
        )
        expect(belowFloor.exitCode).toBe(1)
        expect(belowFloor.stderr).toContain('at least 8 characters')
        const atFloor = await validateConfig(
          studioWith([{ type: 'emailAndPassword', minPasswordLength: 8 }])
        )
        expect(atFloor.exitCode).toBe(0)
      })
    }
  )
})

/** An administrator's account creation of an apprentice at `email`, on `request`. */
function createApprentice(request: APIRequestContext, email: string) {
  return request.post('/api/auth/admin/create-user', {
    data: { email, name: 'Apprentie', password: 'Cuir-Grain-Fil-2026', role: 'member' },
  })
}

/** Run `sovrium validate` on `config` and return what it printed and how it exited. */
async function validateConfig(
  config: Record<string, unknown>
): Promise<{ readonly exitCode: number | null; readonly stderr: string }> {
  const configPath = await createTempConfigFile(JSON.stringify(config), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    return { exitCode: result.exitCode, stderr: result.stderr }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The social providers added to the five the strategy first offered. */
const ADDED_PROVIDERS = [
  'apple',
  'atlassian',
  'discord',
  'dropbox',
  'facebook',
  'figma',
  'kakao',
  'linkedin',
  'notion',
  'salesforce',
  'spotify',
  'twitch',
  'twitter',
  'zoom',
] as const

type AddedProvider = (typeof ADDED_PROVIDERS)[number]

/** Providers that never say an address is verified. */
const NEVER_VERIFIED: ReadonlySet<AddedProvider> = new Set([
  'atlassian',
  'figma',
  'notion',
  'spotify',
])

/**
 * Providers that do send a verification flag, but whose flag their own
 * documentation does not make a proof of the address: Facebook's is never
 * obtained, and Zoom's describes the account rather than the mailbox.
 */
const FLAG_PROVES_NOTHING: ReadonlySet<AddedProvider> = new Set(['facebook', 'zoom'])

/** Providers the auth library carries that the app may not name: no address, or no built-in sign-in. */
const NOT_OFFERED = ['reddit', 'tiktok', 'bitbucket'] as const

/** Where each added provider asks its user to sign in. */
const AUTHORIZATION_ADDRESS: Readonly<Record<AddedProvider, string>> = {
  apple: 'https://appleid.apple.com/auth/authorize',
  atlassian: 'https://auth.atlassian.com/authorize',
  discord: 'https://discord.com/api/oauth2/authorize',
  dropbox: 'https://www.dropbox.com/oauth2/authorize',
  facebook: 'https://www.facebook.com/v24.0/dialog/oauth',
  figma: 'https://www.figma.com/oauth',
  kakao: 'https://kauth.kakao.com/oauth/authorize',
  linkedin: 'https://www.linkedin.com/oauth/v2/authorization',
  notion: 'https://api.notion.com/v1/oauth/authorize',
  salesforce: 'https://login.salesforce.com/services/oauth2/authorize',
  spotify: 'https://accounts.spotify.com/authorize',
  twitch: 'https://id.twitch.tv/oauth2/authorize',
  twitter: 'https://x.com/i/oauth2/authorize',
  zoom: 'https://zoom.us/oauth/authorize',
}

/** A reading club open to sign-up through these social providers. */
const socialApp = (providers: readonly OAuthProvider[]) => ({
  name: 'club-lecture',
  auth: {
    allowSignUp: true,
    strategies: [
      { type: 'oauth' as const, providers: [...providers] as [OAuthProvider, ...OAuthProvider[]] },
    ],
  },
})

/** The club naming a provider the strategy does not offer, as an author might write it. */
const unofferedApp = (provider: string) => ({
  name: 'club-lecture',
  auth: { allowSignUp: true, strategies: [{ type: 'oauth', providers: ['google', provider] }] },
})

/** The same club, keeping its accounts to the workshop's domain. */
const keptToDomain = (providers: readonly OAuthProvider[]) => {
  const app = socialApp(providers)
  return { ...app, auth: { ...app.auth, allowedEmailDomains: ['atelier-marceau.example'] } }
}

/** A client id and a secret for each provider, as the operator sets them. */
const providerCredentials = (providers: readonly string[]): Record<string, string> =>
  Object.fromEntries(
    providers.flatMap((provider) => [
      [`${provider.toUpperCase()}_CLIENT_ID`, `spec-${provider}-client-id`],
      [`${provider.toUpperCase()}_CLIENT_SECRET`, `spec-${provider}-client-secret`],
    ])
  )

/** A bookbinding studio's config signing in through `strategies`, written as an author would. */
const studioWith = (strategies: readonly Record<string, unknown>[]) => ({
  name: 'atelier-reliure',
  auth: { strategies },
})

/**
 * `app` with its own page at `/login`, one form per way in. Validation warns of
 * an app with sign-in on and no page there, so an app expected to validate
 * without a word declares one.
 */
const withSignInPage = (
  app: Readonly<Record<string, unknown>>,
  waysIn: ReadonlyArray<{ readonly strategy: string; readonly provider?: string }>
) => ({
  ...app,
  pages: [
    {
      name: 'login',
      path: '/login',
      meta: { lang: 'en-US', title: 'Sign in', description: 'Sign in to your account' },
      components: waysIn.map((way) => ({
        type: 'form',
        props: { id: `sign-in-${way.provider ?? way.strategy}` },
        action: { type: 'auth', method: 'login', ...way, onSuccess: { navigate: '/' } },
      })),
    },
  ],
})

// ============================================================================
// A social provider without its credentials (APP-AUTH-STRATEGIES-018 … -020)
//
// A provider listed under the oauth strategy whose client id or secret is
// unset, empty or only spaces is off, as a single sign-on provider without its environment is: no
// button on any page, its sign-in answers 404, and the start writes one line naming it and the
// variables to set, never a value.
// ============================================================================

/** Google listed with its id but a secret of spaces; GitHub listed with both. */
const HALF_CONFIGURED_ENV = {
  GOOGLE_CLIENT_ID: 'spec-google-client-id',
  GOOGLE_CLIENT_SECRET: '   ',
  ...providerCredentials(['github']),
}

/** A sign-in form for one provider, as a page places it. */
const providerButton = (provider: 'google' | 'github', method: 'login' | 'signup') => ({
  type: 'form' as const,
  props: { id: `${method}-${provider}` },
  action: {
    type: 'auth' as const,
    method,
    strategy: 'oauth' as const,
    provider,
    onSuccess: { navigate: '/' },
  },
})

/** The reading club, its sign-in and sign-up pages each offering Google and GitHub, in a card. */
const halfConfiguredApp = {
  ...socialApp(['google', 'github']),
  pages: (['login', 'signup'] as const).map((method) => ({
    name: method,
    path: `/${method}`,
    meta: { lang: 'en-US', title: 'Join the club', description: 'Join the reading club' },
    components: [
      {
        type: 'container' as const,
        children: [providerButton('google', method), providerButton('github', method)],
      },
    ],
  })),
}

test.describe('US-AUTH-AUTH-STRATEGIES: a social provider without its credentials', () => {
  test(
    'APP-AUTH-STRATEGIES-018: a social provider whose client id or secret is unset, empty or only spaces draws no sign-in button on the sign-in page or the sign-up page, while a provider with both draws its own',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Google's secret holds only spaces, GitHub's credentials are set
      await startServerWithSchema(halfConfiguredApp, { env: HALF_CONFIGURED_ENV })

      for (const method of ['login', 'signup'] as const) {
        // WHEN: a visitor opens the page
        await page.goto(`/${method}`)

        // THEN: GitHub's button is drawn, and nothing of Google's
        await expect(page.locator(`#${method}-github [data-oauth-provider="github"]`)).toBeVisible()
        await expect(page.locator('[data-oauth-provider="google"]')).toHaveCount(0)
        await expect(page.getByText(/Google/)).toHaveCount(0)
      }
    }
  )

  test(
    'APP-AUTH-STRATEGIES-019: starting a sign-in through a social provider whose credentials are not all set answers 404, as for a provider never listed, while a provider with both starts its sign-in',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: Google's secret holds only spaces, GitHub's credentials are set
      await startServerWithSchema(halfConfiguredApp, { env: HALF_CONFIGURED_ENV })

      // WHEN: a sign-in is started through Google, as its button would
      const google = await request.post('/api/auth/sign-in/social', {
        // 404 OK: a provider that is off answers exactly as one never listed
        data: { provider: 'google', callbackURL: '/' },
      })

      // THEN: it answers 404, and never sends the browser to Google
      expect(google.status()).toBe(404)
      expect(await google.text()).not.toContain('accounts.google.com')

      // WHEN (control): the same through GitHub
      const github = await request.post('/api/auth/sign-in/social', {
        data: { provider: 'github', callbackURL: '/' },
      })

      // THEN: GitHub's sign-in starts
      expect(github.status()).toBe(200)
      expect(((await github.json()) as { readonly url: string }).url).toContain('github.com')
    }
  )

  test(
    'APP-AUTH-STRATEGIES-020: at start, a social provider that is off is named in one warning line with the variables to set, and no credential value is printed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema, serverOutput }) => {
      // GIVEN: Google's secret holds only spaces, GitHub's credentials are set
      await startServerWithSchema(halfConfiguredApp, {
        env: HALF_CONFIGURED_ENV,
        mode: 'spawn',
      })

      // WHEN: the server has started
      const lines = serverOutput().split('\n')

      // THEN: exactly one line names google and GOOGLE_CLIENT_SECRET
      expect(
        lines.filter((line) => /google/i.test(line) && line.includes('GOOGLE_CLIENT_SECRET'))
      ).toHaveLength(1)

      // AND: no line names GitHub as off, and no credential value is printed
      expect(lines.filter((line) => line.includes('GITHUB_CLIENT'))).toHaveLength(0)
      expect(serverOutput()).not.toContain('spec-google-client-id')
      expect(serverOutput()).not.toContain('spec-github-client-secret')
    }
  )
})
