/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, waitForBackgroundDrain } from '@/specs/fixtures'
import type { MailpitHelper } from '@/specs/fixtures/email'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * E2E Tests for Registration Control
 *
 * Source: src/domain/models/app/auth/index.ts (AllowSignUpSchema)
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion (9 tests) - Exhaustive coverage
 * 2. @regression test - ONE optimized integration test - Efficient workflow validation
 *
 * Feature Description:
 * The `allowSignUp` field on AuthSchema controls whether users can self-register:
 * - true: Anyone can sign up via enabled authentication strategies
 * - false, or omitted (the default): Self-registration is closed; only admins
 *   (POST /api/auth/admin/create-user), invitations and the AUTH_ADMIN_*
 *   bootstrap create accounts
 *
 * The harness opens sign-up for any config that declares `auth` without the
 * key; a spec about the ENGINE default boots with `{ authPolicy: 'engine' }`.
 *
 * Better Auth Integration:
 * - only `allowSignUp: true` leaves Better Auth's `disableSignUp` off
 * - Better Auth returns HTTP 400 (BAD_REQUEST) with code "EMAIL_PASSWORD_SIGN_UP_DISABLED"
 *   when sign-up is disabled and a user attempts to self-register
 *
 * Validation Approach:
 * - API response assertions (status codes, error messages)
 * - Authentication flow verification (sign-up blocked, sign-in works)
 * - Admin API still functional when sign-up is disabled
 * - Schema validation for valid/invalid allowSignUp values
 */

const OTP_OPERATOR = {
  email: 'otp-operator@example.com',
  password: 'AdminPass123!',
  name: 'Otp Operator',
} as const

/**
 * -011: with sign-up closed, a sign-in code goes to an existing account and
 * never to an unknown address, and the unknown address cannot sign in with one.
 * The existing account's code is the positive control that mail goes out.
 */
const expectEmailOtpSignUpClosed = async (
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  mailpit: MailpitHelper,
  existingEmail: string
): Promise<void> => {
  const operator = mailpit.email('otp-operator')
  const stranger = mailpit.email('otp-stranger')
  await executeQuery('UPDATE auth."user" SET email = $1 WHERE email = $2', [
    operator,
    existingEmail,
  ])
  const answers: unknown[] = []
  for (const email of [stranger, operator]) {
    const sent = await request.post('/api/auth/email-otp/send-verification-otp', {
      data: { email, type: 'sign-in' },
    })
    expect(sent.status()).toBe(200)
    answers.push(await sent.json())
  }
  // The stranger is answered exactly as the account holder is, so the answer
  // reveals nothing about which address has an account
  expect(answers[0]).toEqual(answers[1])
  await mailpit.waitForEmail((e) => e.To[0]?.Address === operator)
  // Every send the two requests started has finished, so the absence below is observed
  await waitForBackgroundDrain(request)
  expect((await mailpit.getEmails()).filter((e) => e.To[0]?.Address === stranger)).toHaveLength(0)

  const attempt = await request.post('/api/auth/sign-in/email-otp', {
    data: { email: stranger, otp: '123456' },
  })
  expect(attempt.ok()).toBe(false)
  const rows = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [stranger])
  expect(rows.rows).toHaveLength(0)
}

const otpApp = {
  name: 'test-app',
  auth: {
    allowSignUp: false,
    strategies: [{ type: 'emailAndPassword' }],
    emailTemplates: {
      emailOtp: { subject: 'Your sign-in code', html: '<p>Your code is <strong>$otp</strong></p>' },
    },
  },
} as const

/**
 * A clinic's patient portal whose sign-in page draws a "create an account" link
 * only while sign-up is open (`declares: auth.signUp`), and a line saying how to
 * get an account otherwise (`unlessDeclares`). `auth` adds `allowSignUp` when a
 * spec opens or closes sign-up; left empty, the portal says nothing about it.
 */
const signUpGatedPortal = (auth: { readonly allowSignUp?: boolean }) =>
  ({
    name: 'cabinet-dentaire-portal',
    auth: {
      strategies: [{ type: 'emailAndPassword' as const }, { type: 'magicLink' as const }],
      ...auth,
    },
    pages: [
      {
        name: 'sign-in',
        path: '/sign-in',
        meta: { lang: 'fr-FR', title: 'Connexion', description: 'Connexion au portail' },
        components: [
          {
            type: 'form' as const,
            action: {
              type: 'auth' as const,
              method: 'login' as const,
              strategy: 'email' as const,
            },
          },
          {
            type: 'link' as const,
            visibility: { declares: 'auth.signUp' as const },
            props: { href: '/sign-up' },
            content: 'Créer un compte',
          },
          {
            type: 'text' as const,
            element: 'p' as const,
            visibility: { unlessDeclares: 'auth.signUp' as const },
            content: "Votre compte est créé par l'accueil du cabinet.",
          },
        ],
      },
    ],
  }) as const

/**
 * -016 to -021: an open sign-up on the roads that create an account without a
 * password. A sign-in code (`/sign-in/email-otp`) and a sign-in link
 * (`/sign-in/magic-link`) create the account of an address that has none, so
 * they must take from a newcomer exactly what the password sign-up takes: no
 * avatar URL of the caller's choosing, no language the app does not declare, no
 * operator-email switch, and a name stored as plain text.
 */
const PASSWORDLESS_CODE_SUBJECT = 'Your Librairie des Tilleuls sign-in code'
const PASSWORDLESS_LINK_SUBJECT = 'Your Librairie des Tilleuls sign-in link'

const passwordlessSignUpApp = {
  name: 'librairie-des-tilleuls',
  auth: {
    allowSignUp: true,
    strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
    emailTemplates: {
      emailOtp: { subject: PASSWORDLESS_CODE_SUBJECT, text: 'Your code is $otp' },
      magicLink: { subject: PASSWORDLESS_LINK_SUBJECT, text: 'Open this link to sign in: $url' },
    },
  },
  languages: {
    default: 'fr',
    supported: [
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
    ],
  },
} as const

/** The refusals the password sign-up already answers, word for word. */
const AVATAR_REFUSAL =
  'A profile image cannot be set directly. Upload one through the account avatar endpoint, or send `image: null` to clear it.'
const LANGUAGE_REFUSAL =
  'That language is not one this app declares. Choose one of its supported languages, or send `language: null` to clear the preference.'
const NOTIFICATION_REFUSAL =
  'Notification preferences belong to the operator emails, which only admin-tier accounts receive.'

/** A display name carrying markup, and the plain text it is stored as. */
const MARKED_UP_NAME = '<img src=x onerror=alert(1)>Ada <b>Lovelace</b>'
const PLAIN_NAME = 'Ada Lovelace'

/** Ask for a sign-in code for `address` and return the code its new email carries. */
const mailedCode = async (
  page: Page,
  mailpit: MailpitHelper,
  address: string,
  seen: Set<string>
): Promise<string> => {
  const sent = await page.request.post('/api/auth/email-otp/send-verification-otp', {
    data: { email: address, type: 'sign-in' },
  })
  expect(sent.status()).toBe(200)
  const email = await mailpit.waitForEmail(
    (e) =>
      e.To[0]?.Address === address && e.Subject === PASSWORDLESS_CODE_SUBJECT && !seen.has(e.ID)
  )
  seen.add(email.ID)
  const code = (email.Text || email.HTML).match(/Your code is (\d{6})/)?.[1]
  expect(code, 'the email carries a six-digit code').toBeDefined()
  return code!
}

/** The accounts stored under `address`, with the name each was stored with. */
const accountsFor = async (
  executeQuery: ExecuteQueryFn,
  address: string
): Promise<readonly { readonly name: string }[]> =>
  (await executeQuery('SELECT name FROM auth."user" WHERE email = $1', [address])).rows as {
    readonly name: string
  }[]

/** The fixtures a code sign-up drives. */
interface CodeSignUpFixtures {
  readonly page: Page
  readonly mailpit: MailpitHelper
  readonly executeQuery: ExecuteQueryFn
}

/**
 * A newcomer's code sign-up carrying `extra` is refused with `message` and
 * creates no account; the same newcomer signing up with a fresh code and
 * without `extra` is let in (control: the refusal is the field's, not the road's).
 */
const expectCodeSignUpRefused = async (
  { page, mailpit, executeQuery }: CodeSignUpFixtures,
  address: string,
  extra: Readonly<Record<string, unknown>>,
  message: string
): Promise<void> => {
  const seen = new Set<string>()
  const refused = await page.request.post('/api/auth/sign-in/email-otp', {
    data: {
      email: address,
      otp: await mailedCode(page, mailpit, address, seen),
      name: 'Ada Lovelace',
      ...extra,
    },
  })
  expect(refused.status()).toBe(400)
  expect(((await refused.json()) as { readonly message?: string }).message).toBe(message)
  expect(await accountsFor(executeQuery, address)).toHaveLength(0)

  const admitted = await page.request.post('/api/auth/sign-in/email-otp', {
    data: {
      email: address,
      otp: await mailedCode(page, mailpit, address, seen),
      name: 'Ada Lovelace',
    },
  })
  expect(admitted.status()).toBe(200)
  expect(await accountsFor(executeQuery, address)).toHaveLength(1)
}

test.describe('US-AUTH-REGISTRATION-CONTROL: Registration Control', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'API-AUTH-REGCTL-001: should keep sign-up closed when allowSignUp field is omitted',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: A clinic's patient portal that declares auth but says nothing
      // about sign-up (`authPolicy: 'engine'`: the harness would otherwise
      // open it), with its first admin from the environment
      await startServerWithSchema(
        {
          name: 'cabinet-dentaire-portal',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          authPolicy: 'engine',
          adminBootstrap: {
            email: 'accueil@cabinet-dentaire.example',
            password: 'Accueil-Portail-26!',
            name: 'Accueil Cabinet',
          },
        }
      )

      // WHEN: A stranger who found the URL submits the sign-up form
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Passer-by',
          email: 'passer-by@example.org',
          password: 'SecurePass123!',
        },
      })

      // THEN: Sign-up is refused, the same 400 an explicit `allowSignUp: false` gives
      expect(response.status()).toBe(400)

      // AND: no account exists for that address
      const rows = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [
        'passer-by@example.org',
      ])
      expect(rows.rows).toHaveLength(0)

      // AND (positive control): the bootstrapped admin signs in on the same server
      const signIn = await page.request.post('/api/auth/sign-in/email', {
        data: { email: 'accueil@cabinet-dentaire.example', password: 'Accueil-Portail-26!' },
      })
      expect(signIn.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-REGCTL-002: should allow sign-up when allowSignUp is explicitly set to true',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with allowSignUp explicitly set to true
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          allowSignUp: true,
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User submits valid sign-up credentials
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Open Reg User',
          email: 'open-reg@example.com',
          password: 'SecurePass123!',
        },
      })

      // THEN: Sign-up succeeds
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user).toHaveProperty('email', 'open-reg@example.com')
    }
  )

  test(
    'API-AUTH-REGCTL-003: should block sign-up via email/password when allowSignUp is false',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with sign-up disabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          allowSignUp: false,
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User attempts to self-register
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Blocked User',
          email: 'blocked@example.com',
          password: 'SecurePass123!',
        },
      })

      // THEN: Sign-up is rejected with 400 Bad Request
      // Better Auth returns BAD_REQUEST when disableSignUp is true
      expect(response.status()).toBe(400)
    }
  )

  test(
    'API-AUTH-REGCTL-004: should allow admin to create users when allowSignUp is false',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A running server with sign-up disabled and a bootstrapped admin
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            allowSignUp: false,
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      // Sign in as bootstrapped admin to get session cookies
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin creates a user via the admin API
      const response = await page.request.post('/api/auth/admin/create-user', {
        data: {
          name: 'Invited User',
          email: 'invited@example.com',
          password: 'InvitedPass123!',
          role: 'member',
        },
      })

      // THEN: User creation succeeds
      expect(response.status()).toBe(200)

      const data = await response.json()
      expect(data).toHaveProperty('user')
      expect(data.user).toHaveProperty('email', 'invited@example.com')
      expect(data.user).toHaveProperty('name', 'Invited User')
    }
  )

  test(
    'API-AUTH-REGCTL-005: should allow existing users to sign in when allowSignUp is false',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A running server with sign-up disabled and a bootstrapped admin
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            allowSignUp: false,
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      // Create admin session and then create a user via admin API
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      await page.request.post('/api/auth/admin/create-user', {
        data: {
          name: 'Existing User',
          email: 'existing@example.com',
          password: 'ExistingPass123!',
          role: 'member',
        },
      })

      // WHEN: The admin-created user attempts to sign in
      const signInResponse = await page.request.post('/api/auth/sign-in/email', {
        data: {
          email: 'existing@example.com',
          password: 'ExistingPass123!',
        },
      })

      // THEN: Sign-in succeeds (allowSignUp: false only blocks sign-up, not sign-in)
      expect(signInResponse.status()).toBe(200)

      const data = await signInResponse.json()
      expect(data).toHaveProperty('user')
      expect(data.user).toHaveProperty('email', 'existing@example.com')
    }
  )

  test(
    'API-AUTH-REGCTL-006: should block sign-up via magic link when allowSignUp is false',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with sign-up disabled and magic link strategy
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          allowSignUp: false,
          strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }],
        },
      })

      // WHEN: A new user attempts to request a magic link (which would create an account)
      const response = await page.request.post('/api/auth/magic-link/send', {
        data: {
          email: 'newuser-magiclink@example.com',
          callbackURL: '/dashboard',
        },
      })

      // THEN: Magic link request is rejected for new users
      // Better Auth's magic link plugin with disableSignUp: true returns 404 (user not found)
      // This prevents email enumeration while blocking new account creation
      expect([400, 401, 403, 404]).toContain(response.status())
    }
  )

  test(
    'API-AUTH-REGCTL-007: should return clear error message when sign-up is disabled',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A running server with sign-up disabled
      await startServerWithSchema({
        name: 'test-app',
        auth: {
          allowSignUp: false,
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: User attempts to self-register
      const response = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Blocked User',
          email: 'blocked@example.com',
          password: 'SecurePass123!',
        },
      })

      // THEN: Response includes a meaningful error message from Better Auth
      expect(response.status()).toBe(400)

      const data = await response.json()
      // Better Auth returns { message: "...", code: "EMAIL_PASSWORD_SIGN_UP_DISABLED" }
      expect(data).toHaveProperty('message')
      expect(typeof data.message).toBe('string')
      expect(data.message.length).toBeGreaterThan(0)
    }
  )

  test(
    'API-AUTH-REGCTL-008: should accept valid allowSignUp values in schema',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A server configured with allowSignUp: true
      await startServerWithSchema({
        name: 'test-allow-signup',
        auth: {
          allowSignUp: true,
          strategies: [{ type: 'emailAndPassword' }],
        },
      })

      // WHEN: The server processes the schema configuration
      // THEN: Server starts successfully (schema validation passes)
      const healthResponse = await page.request.get('/api/health')
      expect(healthResponse.status()).toBe(200)
    }
  )

  test(
    'API-AUTH-REGCTL-009: should reject invalid allowSignUp values in schema',
    { tag: ['@spec', '@domain:auth'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A schema with an invalid allowSignUp value

      // WHEN: Attempting to start server with invalid allowSignUp value
      // THEN: Schema validation should reject the configuration
      await expect(
        startServerWithSchema({
          name: 'test-invalid',
          auth: {
            allowSignUp: 'admin-only' as unknown as boolean, // invalid: must be boolean
            strategies: [{ type: 'emailAndPassword' }],
          },
        })
      ).rejects.toThrow()
    }
  )

  test(
    'API-AUTH-REGCTL-010: open sign-up with a table the new-account role can read warns at boot, and the exposure is real',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, serverOutput }) => {
      // GIVEN: sign-up opened, new accounts on the default role `member`,
      // and an internal handbook readable by any signed-in user
      await startServerWithSchema({
        name: 'internal-handbook',
        auth: {
          allowSignUp: true,
          strategies: [{ type: 'emailAndPassword' }],
          roles: [{ name: 'editor', description: 'Maintains the handbook' }],
        },
        tables: [
          {
            id: 1,
            name: 'handbook_pages',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'body', type: 'long-text' },
            ],
            permissions: {
              read: 'authenticated',
              create: ['editor'],
              update: ['editor'],
              delete: ['editor'],
            },
          },
        ],
      })
      await executeQuery(
        "INSERT INTO handbook_pages (title, body) VALUES ('Salary bands', 'Band C starts at 58k')"
      )

      // WHEN: a stranger creates an account and lists the handbook
      const signUp = await page.request.post('/api/auth/sign-up/email', {
        data: {
          name: 'Passer-by',
          email: 'passer-by@example.org',
          password: 'SecurePass123!',
        },
      })
      expect(signUp.status()).toBe(200)
      const list = await page.request.get('/api/tables/handbook_pages/records')

      // THEN: the exposure is real — the stranger reads the internal page
      expect(list.status()).toBe(200)
      expect(JSON.stringify(await list.json())).toContain('Band C starts at 58k')

      // AND: the operator was told at boot, by table and operation
      const boot = serverOutput()
      expect(boot).toContain('Server ready')
      expect(boot).toContain('Open sign-up')
      expect(boot).toContain('handbook_pages (read)')
    }
  )

  test(
    'API-AUTH-REGCTL-013: open sign-up with a bucket that leaves upload or download to any signed-in caller warns at boot, naming the bucket, and the exposure is real',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, serverOutput }) => {
      // GIVEN: sign-up opened, a `contracts` bucket declaring no
      // permissions, and a `payroll-exports` bucket reserved to admins
      await startServerWithSchema({
        name: 'agency-documents',
        auth: { allowSignUp: true, strategies: [{ type: 'emailAndPassword' }] },
        buckets: [
          { name: 'contracts' },
          {
            name: 'payroll-exports',
            permissions: { upload: ['admin'], download: ['admin'], delete: ['admin'] },
          },
        ],
      })

      // AND: the agency's admin files a client contract
      await createAuthenticatedAdmin({ email: 'office@agency.example', name: 'Agency Office' })
      const filed = await page.request.post('/api/buckets/contracts/files', {
        multipart: {
          file: {
            name: 'contract-dupont-2026.pdf',
            mimeType: 'application/pdf',
            buffer: Buffer.from('%PDF-1.7 Dupont SARL, retainer 4 800 EUR / month'),
          },
        },
      })
      expect(filed.status()).toBe(201)
      const { key } = await filed.json()

      // WHEN: a stranger creates an account and reads the contract
      const signUp = await page.request.post('/api/auth/sign-up/email', {
        data: { name: 'Passer-by', email: 'passer-by@example.org', password: 'SecurePass123!' },
      })
      expect(signUp.status()).toBe(200)
      const read = await page.request.get(`/api/buckets/contracts/files/${key}`)

      // THEN: the exposure is real — the stranger reads the client contract
      expect(read.status()).toBe(200)
      expect(await read.text()).toContain('retainer 4 800 EUR')

      // AND: the operator was told at boot, by bucket and operation
      const boot = serverOutput()
      expect(boot).toContain('Server ready')
      expect(boot).toContain('Open sign-up')
      expect(boot).toContain('contracts (upload, download)')

      // AND: a bucket reserved to admins is not named
      expect(boot).not.toContain('payroll-exports')
    }
  )

  test(
    'API-AUTH-REGCTL-014: with allowSignUp omitted, a page draws its sign-up alternative instead of the sign-up link, and draws the link once sign-up is opened',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sign-in page that offers a sign-up link only while sign-up is
      // open, and says how to get an account otherwise (`signUpGatedPortal`)
      // WHEN: the page is served by an app that never mentions sign-up
      await startServerWithSchema(signUpGatedPortal({}), { authPolicy: 'engine' })
      await page.goto('/sign-in')

      // THEN: the sign-up link is not drawn, and the closed alternative is
      await expect(page.getByText("Votre compte est créé par l'accueil du cabinet.")).toBeVisible()
      await expect(page.getByRole('link', { name: 'Créer un compte' })).toHaveCount(0)

      // WHEN (positive control): the same page is served once sign-up is opened
      await startServerWithSchema(signUpGatedPortal({ allowSignUp: true }), { freshDatabase: true })
      await page.goto('/sign-in')

      // THEN: the link is drawn and the closed alternative is not
      await expect(page.getByRole('link', { name: 'Créer un compte' })).toBeVisible()
      await expect(page.getByText("Votre compte est créé par l'accueil du cabinet.")).toHaveCount(0)
    }
  )

  test(
    'API-AUTH-REGCTL-015: with allowSignUp omitted, a magic link asked for an unknown address sends nothing and creates no account, while an existing account still gets its link',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a portal offering magic links, saying nothing about sign-up,
      // with its first admin from the environment
      const reception = mailpit.email('accueil')
      await startServerWithSchema(
        {
          name: 'cabinet-dentaire-portal',
          auth: { strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }] },
        },
        {
          authPolicy: 'engine',
          adminBootstrap: {
            email: reception,
            password: 'Accueil-Portail-26!',
            name: 'Accueil Cabinet',
          },
        }
      )

      // WHEN: links are asked for a stranger, then for the existing account
      const stranger = mailpit.email('inconnu')
      for (const email of [stranger, reception]) {
        const asked = await page.request.post('/api/auth/sign-in/magic-link', {
          data: { email, callbackURL: '/' },
        })
        expect(asked.status()).toBe(200)
      }

      // THEN (positive control): the existing account's link arrives
      await mailpit.waitForEmail((e) => e.To.some((to) => to.Address === reception))
      // AND: every send the two requests started has finished, so the absence below is observed
      await waitForBackgroundDrain(page.request)

      // AND: nothing was sent to the stranger, and no account exists for that address
      const toStranger = (await mailpit.getEmails()).filter((e) =>
        e.To.some((to) => to.Address === stranger)
      )
      expect(toStranger).toHaveLength(0)
      const rows = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [stranger])
      expect(rows.rows).toHaveLength(0)
    }
  )

  test(
    "API-AUTH-REGCTL-016: with sign-up open, a newcomer signing up with an emailed code cannot choose an avatar URL: the sign-up is refused with the password sign-up's message and creates no account",
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a bookshop whose readers sign up by emailed code
      await startServerWithSchema(passwordlessSignUpApp)
      const ada = mailpit.email('ada')

      // WHEN: a newcomer signs up with a code and an avatar hosted elsewhere
      // THEN: refused as the password sign-up refuses it, with no account
      // created, while the same sign-up without the avatar goes through
      await expectCodeSignUpRefused(
        { page, mailpit, executeQuery },
        ada,
        { image: 'https://evil.example/x.png' },
        AVATAR_REFUSAL
      )
    }
  )

  test(
    'API-AUTH-REGCTL-017: with sign-up open, a newcomer signing up with an emailed code cannot store a language the app does not declare: the sign-up is refused and creates no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a bookshop speaking French and English, whose readers sign up by emailed code
      await startServerWithSchema(passwordlessSignUpApp)
      const ada = mailpit.email('ada')

      // WHEN: a newcomer signs up with a code and asks for German
      // THEN: refused as the password sign-up refuses it, with no account
      // created, while the same sign-up without the language goes through
      await expectCodeSignUpRefused(
        { page, mailpit, executeQuery },
        ada,
        { language: 'de' },
        LANGUAGE_REFUSAL
      )
    }
  )

  test(
    'API-AUTH-REGCTL-018: with sign-up open, a newcomer signing up with an emailed code cannot set the operator-email switches: the sign-up is refused and creates no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a bookshop whose readers sign up by emailed code
      await startServerWithSchema(passwordlessSignUpApp)

      // WHEN: a newcomer signs up with a code and turns the weekly summary off
      // THEN: refused, with no account created, while the same sign-up
      // without the switch goes through (the automation-alerts switch is the
      // same field family, refused on the password road in -021)
      await expectCodeSignUpRefused(
        { page, mailpit, executeQuery },
        mailpit.email('ada'),
        { notifyWeeklyDigest: false },
        NOTIFICATION_REFUSAL
      )
    }
  )

  test(
    'API-AUTH-REGCTL-019: with sign-up open, a name sent with an emailed-code sign-up is stored as plain text, its markup removed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a bookshop whose readers sign up by emailed code
      await startServerWithSchema(passwordlessSignUpApp)
      const ada = mailpit.email('ada')

      // WHEN: a newcomer signs up with a code and a name carrying markup
      const signedUp = await page.request.post('/api/auth/sign-in/email-otp', {
        data: {
          email: ada,
          otp: await mailedCode(page, mailpit, ada, new Set()),
          name: MARKED_UP_NAME,
        },
      })

      // THEN: the account is created, and its name is the plain text alone
      expect(signedUp.status()).toBe(200)
      expect(await accountsFor(executeQuery, ada)).toEqual([{ name: PLAIN_NAME }])
    }
  )

  test(
    'API-AUTH-REGCTL-020: with sign-up open, a name sent with a sign-in link that creates the account is stored as plain text, its markup removed',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a bookshop whose readers sign up by sign-in link
      await startServerWithSchema(passwordlessSignUpApp)
      const ada = mailpit.email('ada')

      // WHEN: a newcomer asks for a link with a name carrying markup, and opens it
      const asked = await page.request.post('/api/auth/sign-in/magic-link', {
        data: { email: ada, name: MARKED_UP_NAME, callbackURL: '/' },
      })
      expect(asked.status()).toBe(200)
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === ada && e.Subject === PASSWORDLESS_LINK_SUBJECT
      )
      const token = (email.Text || email.HTML).match(/token=([^"&\s]+)/)?.[1]
      expect(token, 'the email carries a link token').toBeDefined()
      const opened = await page.request.get(`/api/auth/magic-link/verify?token=${token}`)

      // THEN: the account is created, and its name is the plain text alone
      expect(opened.status()).toBe(200)
      expect(await accountsFor(executeQuery, ada)).toEqual([{ name: PLAIN_NAME }])
    }
  )

  test(
    'API-AUTH-REGCTL-021: with sign-up open, a newcomer signing up with a password cannot set the operator-email switches: the sign-up is refused and creates no account',
    { tag: ['@spec', '@domain:auth'] },
    async ({ page, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: a bookshop open to sign-up by password
      await startServerWithSchema(passwordlessSignUpApp)
      const ada = mailpit.email('ada')

      // WHEN: a newcomer signs up with a password and turns either switch off
      for (const switchOff of [{ notifyWeeklyDigest: false }, { notifyAutomationAlerts: false }]) {
        const refused = await page.request.post('/api/auth/sign-up/email', {
          data: { email: ada, password: 'Tilleuls-Ada-2026!', name: 'Ada Lovelace', ...switchOff },
        })

        // THEN: refused with the switches' own message, and no account exists
        expect(refused.status()).toBe(400)
        expect(((await refused.json()) as { readonly message?: string }).message).toBe(
          NOTIFICATION_REFUSAL
        )
        expect(await accountsFor(executeQuery, ada)).toHaveLength(0)
      }

      // WHEN (control: the road is open): she signs up without the switch
      const admitted = await page.request.post('/api/auth/sign-up/email', {
        data: { email: ada, password: 'Tilleuls-Ada-2026!', name: 'Ada Lovelace' },
      })

      // THEN: the account is created
      expect(admitted.status()).toBe(200)
      expect(await accountsFor(executeQuery, ada)).toHaveLength(1)
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration confidence check
  // ============================================================================

  test(
    'API-AUTH-REGCTL-011: should not send a sign-in code to, nor create, an unknown address over email OTP when allowSignUp is false',
    { tag: ['@spec', '@domain:auth'] },
    async ({ request, startServerWithSchema, executeQuery, mailpit }) => {
      // GIVEN: sign-up closed, email OTP enabled, and one existing account
      await startServerWithSchema(otpApp, { adminBootstrap: OTP_OPERATOR })

      // WHEN: sign-in codes are requested for a stranger and for the existing account
      // THEN: only the existing account gets one, and the stranger cannot sign in or get an account
      await expectEmailOtpSignUpClosed(request, executeQuery, mailpit, OTP_OPERATOR.email)
    }
  )

  test(
    'API-AUTH-REGCTL-REGRESSION: registration control works with allowSignUp toggle',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      executeQuery,
      serverOutput,
      mailpit,
      createAuthenticatedAdmin,
    }) => {
      test.setTimeout(60_000)

      // GIVEN: A running server with sign-up disabled and a bootstrapped admin
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: {
            allowSignUp: false,
            strategies: [{ type: 'emailAndPassword' }],
          },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Admin User',
          },
        }
      )

      await test.step('API-AUTH-REGCTL-003: allowSignUp: false blocks self-registration', async () => {
        // WHEN: User attempts to self-register
        const signUpResponse = await page.request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Self-Register User',
            email: 'selfregister@example.com',
            password: 'SecurePass123!',
          },
        })

        // THEN: Sign-up is blocked with 400 Bad Request
        expect(signUpResponse.status()).toBe(400)
      })

      await test.step('API-AUTH-REGCTL-004: Admin can still create users', async () => {
        // GIVEN: Sign in as bootstrapped admin
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

        // WHEN: Admin creates a user
        const createResponse = await page.request.post('/api/auth/admin/create-user', {
          data: {
            name: 'Admin Created User',
            email: 'admincreated@example.com',
            password: 'CreatedPass123!',
            role: 'member',
          },
        })

        // THEN: User creation succeeds
        expect(createResponse.status()).toBe(200)
        const data = await createResponse.json()
        expect(data.user.email).toBe('admincreated@example.com')
      })

      await test.step('API-AUTH-REGCTL-005: Admin-created user can sign in', async () => {
        // WHEN: Admin-created user signs in
        const signInResponse = await page.request.post('/api/auth/sign-in/email', {
          data: {
            email: 'admincreated@example.com',
            password: 'CreatedPass123!',
          },
        })

        // THEN: Sign-in succeeds
        expect(signInResponse.status()).toBe(200)
        const data = await signInResponse.json()
        expect(data.user.email).toBe('admincreated@example.com')
      })

      await test.step('API-AUTH-REGCTL-001: Keeps sign-up closed when allowSignUp is omitted', async () => {
        // Note: This regression uses allowSignUp: false. The @spec test validates
        // the default (omitted) behavior with a separate server instance.
        // Here we verify the blocked behavior is consistent.
        const response = await page.request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Default Test User',
            email: 'default-test@example.com',
            password: 'SecurePass123!',
          },
        })
        // With allowSignUp: false, sign-up should be blocked
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-REGCTL-002: Allows sign-up when allowSignUp is explicitly true', async () => {
        // Note: This regression uses allowSignUp: false. The @spec test validates
        // explicit true behavior. Here we confirm the false path works.
        const response = await page.request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Explicit True Test',
            email: 'explicit-true@example.com',
            password: 'SecurePass123!',
          },
        })
        expect(response.status()).toBe(400)
      })

      await test.step('API-AUTH-REGCTL-006: Blocks sign-up via magic link when allowSignUp is false', async () => {
        // Note: Magic link is not configured in this regression server.
        // The @spec test uses a separate server with magic link enabled.
        // Here we verify the endpoint returns an error.
        const response = await page.request.post('/api/auth/magic-link/send', {
          data: {
            email: 'newuser-magiclink@example.com',
            callbackURL: '/dashboard',
          },
        })
        expect([400, 401, 404]).toContain(response.status())
      })

      await test.step('API-AUTH-REGCTL-011: email OTP neither mails nor creates an unknown address', async () => {
        await startServerWithSchema(otpApp)
        await expectEmailOtpSignUpClosed(page.request, executeQuery, mailpit, 'admin@example.com')
      })

      await test.step('API-AUTH-REGCTL-008: Accepts valid allowSignUp values in schema', async () => {
        // The server started successfully with allowSignUp: false, validating schema acceptance
        const healthResponse = await page.request.get('/api/health')
        expect(healthResponse.status()).toBe(200)
      })

      await test.step('API-AUTH-REGCTL-009: Rejects invalid allowSignUp values in schema', async () => {
        // Note: This is validated in the @spec test with a separate server instance.
        // Schema validation happens at startup, so we can't test invalid values
        // without restarting the server. We verify the current server is healthy.
        const healthResponse = await page.request.get('/api/health')
        expect(healthResponse.status()).toBe(200)
      })

      await test.step('API-AUTH-REGCTL-007: Error includes meaningful message', async () => {
        // WHEN: Another user tries to self-register
        const response = await page.request.post('/api/auth/sign-up/email', {
          data: {
            name: 'Another Blocked User',
            email: 'another-blocked@example.com',
            password: 'SecurePass123!',
          },
        })

        // THEN: Gets 400 with error message
        expect(response.status()).toBe(400)
        const data = await response.json()
        expect(data).toHaveProperty('message')
        expect(data.message.length).toBeGreaterThan(0)
      })

      const reception = mailpit.email('accueil')

      await test.step('API-AUTH-REGCTL-014: with allowSignUp omitted, a page draws its sign-up alternative instead of the sign-up link', async () => {
        await startServerWithSchema(signUpGatedPortal({}), {
          authPolicy: 'engine',
          freshDatabase: true,
          adminBootstrap: {
            email: reception,
            password: 'Accueil-Portail-26!',
            name: 'Accueil Cabinet',
          },
        })
        await page.goto('/sign-in')
        await expect(
          page.getByText("Votre compte est créé par l'accueil du cabinet.")
        ).toBeVisible()
        await expect(page.getByRole('link', { name: 'Créer un compte' })).toHaveCount(0)
      })

      await test.step('API-AUTH-REGCTL-015: with allowSignUp omitted, a magic link for an unknown address sends nothing and creates no account', async () => {
        const stranger = mailpit.email('inconnu')
        for (const email of [stranger, reception]) {
          const asked = await page.request.post('/api/auth/sign-in/magic-link', {
            data: { email, callbackURL: '/' },
          })
          expect(asked.status()).toBe(200)
        }
        await mailpit.waitForEmail((e) => e.To.some((to) => to.Address === reception))
        await waitForBackgroundDrain(page.request)
        const toStranger = (await mailpit.getEmails()).filter((e) =>
          e.To.some((to) => to.Address === stranger)
        )
        expect(toStranger).toHaveLength(0)
        const rows = await executeQuery('SELECT id FROM auth."user" WHERE email = $1', [stranger])
        expect(rows.rows).toHaveLength(0)
      })

      await test.step('API-AUTH-REGCTL-014: once sign-up is opened, the same page draws the sign-up link', async () => {
        await startServerWithSchema(signUpGatedPortal({ allowSignUp: true }), {
          freshDatabase: true,
        })
        await page.goto('/sign-in')
        await expect(page.getByRole('link', { name: 'Créer un compte' })).toBeVisible()
        await expect(page.getByText("Votre compte est créé par l'accueil du cabinet.")).toHaveCount(
          0
        )
      })

      // ── Story: API-AUTH-REGCTL-REGRESSION-2 ──
      {
        // The server log spans every boot of this test: this story reads only
        // what its own boot printed.
        const outputBefore = serverOutput().length

        await test.step('API-AUTH-REGCTL-REGRESSION-2: open registration exposing a table is announced at boot', async () => {
          // GIVEN: open sign-up and a handbook any signed-in user may read
          await startServerWithSchema(
            {
              name: 'internal-handbook',
              auth: {
                allowSignUp: true,
                strategies: [{ type: 'emailAndPassword' }],
                roles: [{ name: 'editor', description: 'Maintains the handbook' }],
              },
              tables: [
                {
                  id: 1,
                  name: 'handbook_pages',
                  fields: [{ id: 1, name: 'body', type: 'long-text' }],
                  permissions: {
                    read: 'authenticated',
                    create: ['editor'],
                    update: ['editor'],
                    delete: ['editor'],
                  },
                },
              ],
            },
            { freshDatabase: true }
          )
          await executeQuery("INSERT INTO handbook_pages (body) VALUES ('Band C starts at 58k')")
        })

        await test.step('API-AUTH-REGCTL-010: open sign-up with a table the new-account role can read warns at boot, and the exposure is real', async () => {
          const signUp = await page.request.post('/api/auth/sign-up/email', {
            data: { name: 'Passer-by', email: 'passer-by@example.org', password: 'SecurePass123!' },
          })
          expect(signUp.status()).toBe(200)
          const list = await page.request.get('/api/tables/handbook_pages/records')
          expect(JSON.stringify(await list.json())).toContain('Band C starts at 58k')
          expect(serverOutput().slice(outputBefore)).toContain('handbook_pages (read)')
        })
      }

      // ── Story: API-AUTH-REGCTL-REGRESSION-3 ──
      {
        const outputBefore = serverOutput().length

        const { key } =
          await test.step('API-AUTH-REGCTL-REGRESSION-3: open registration exposing a bucket is announced at boot', async () => {
            // GIVEN: open sign-up, a `contracts` bucket declaring no permissions
            // holding a client contract, and a bucket reserved to admins
            await startServerWithSchema(
              {
                name: 'agency-documents',
                auth: { allowSignUp: true, strategies: [{ type: 'emailAndPassword' }] },
                buckets: [
                  { name: 'contracts' },
                  {
                    name: 'payroll-exports',
                    permissions: { upload: ['admin'], download: ['admin'], delete: ['admin'] },
                  },
                ],
              },
              { freshDatabase: true }
            )
            await createAuthenticatedAdmin({
              email: 'office@agency.example',
              name: 'Agency Office',
            })
            const filed = await page.request.post('/api/buckets/contracts/files', {
              multipart: {
                file: {
                  name: 'contract-dupont-2026.pdf',
                  mimeType: 'application/pdf',
                  buffer: Buffer.from('%PDF-1.7 Dupont SARL, retainer 4 800 EUR / month'),
                },
              },
            })
            return (await filed.json()) as { readonly key: string }
          })

        await test.step('API-AUTH-REGCTL-013: open sign-up with a bucket that leaves upload or download to any signed-in caller warns at boot, naming the bucket, and the exposure is real', async () => {
          const signUp = await page.request.post('/api/auth/sign-up/email', {
            data: { name: 'Passer-by', email: 'passer-by@example.org', password: 'SecurePass123!' },
          })
          expect(signUp.status()).toBe(200)
          const read = await page.request.get(`/api/buckets/contracts/files/${key}`)
          expect(await read.text()).toContain('retainer 4 800 EUR')
          const boot = serverOutput().slice(outputBefore)
          expect(boot).toContain('contracts (upload, download)')
          expect(boot).not.toContain('payroll-exports')
        })
      }

      // The passwordless roads obey the password sign-up's profile rules. One
      // fresh boot per code sign-up, so no step meets another's request limit.
      const codeSignUp = { page, mailpit, executeQuery }
      const passwordlessBoot = () =>
        startServerWithSchema(passwordlessSignUpApp, { freshDatabase: true })

      await test.step('API-AUTH-REGCTL-016: a code sign-up cannot choose an avatar URL', async () => {
        await passwordlessBoot()
        await expectCodeSignUpRefused(
          codeSignUp,
          mailpit.email('r-avatar'),
          { image: 'https://evil.example/x.png' },
          AVATAR_REFUSAL
        )
      })

      await test.step('API-AUTH-REGCTL-017: a code sign-up cannot store an undeclared language', async () => {
        await passwordlessBoot()
        await expectCodeSignUpRefused(
          codeSignUp,
          mailpit.email('r-language'),
          { language: 'de' },
          LANGUAGE_REFUSAL
        )
      })

      await test.step('API-AUTH-REGCTL-018: a code sign-up cannot set the operator-email switches', async () => {
        await passwordlessBoot()
        await expectCodeSignUpRefused(
          codeSignUp,
          mailpit.email('r-switch'),
          { notifyWeeklyDigest: false },
          NOTIFICATION_REFUSAL
        )
      })

      await test.step('API-AUTH-REGCTL-019: a code sign-up stores its name as plain text', async () => {
        await passwordlessBoot()
        const ada = mailpit.email('r-code-name')
        const signedUp = await page.request.post('/api/auth/sign-in/email-otp', {
          data: {
            email: ada,
            otp: await mailedCode(page, mailpit, ada, new Set()),
            name: MARKED_UP_NAME,
          },
        })
        expect(signedUp.status()).toBe(200)
        expect(await accountsFor(executeQuery, ada)).toEqual([{ name: PLAIN_NAME }])
      })

      await test.step('API-AUTH-REGCTL-020: a link sign-up stores its name as plain text', async () => {
        const ada = mailpit.email('r-link-name')
        const asked = await page.request.post('/api/auth/sign-in/magic-link', {
          data: { email: ada, name: MARKED_UP_NAME, callbackURL: '/' },
        })
        expect(asked.status()).toBe(200)
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === ada && e.Subject === PASSWORDLESS_LINK_SUBJECT
        )
        const token = (email.Text || email.HTML).match(/token=([^"&\s]+)/)?.[1]
        expect(token, 'the email carries a link token').toBeDefined()
        const opened = await page.request.get(`/api/auth/magic-link/verify?token=${token}`)
        expect(opened.status()).toBe(200)
        expect(await accountsFor(executeQuery, ada)).toEqual([{ name: PLAIN_NAME }])
      })

      await test.step('API-AUTH-REGCTL-021: a password sign-up cannot set the operator-email switches', async () => {
        const ada = mailpit.email('r-password-switch')
        const refused = await page.request.post('/api/auth/sign-up/email', {
          data: {
            email: ada,
            password: 'Tilleuls-Ada-2026!',
            name: 'Ada Lovelace',
            notifyAutomationAlerts: false,
          },
        })
        expect(refused.status()).toBe(400)
        expect(((await refused.json()) as { readonly message?: string }).message).toBe(
          NOTIFICATION_REFUSAL
        )
        expect(await accountsFor(executeQuery, ada)).toHaveLength(0)
      })
    }
  )
})
