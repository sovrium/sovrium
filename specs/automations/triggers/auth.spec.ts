/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { findAutomationRunsByName } from '@/specs/fixtures/automations'
import { extractTokenFromUrl } from '@/specs/fixtures/email'
import { SSO_SUCCESS_PATH, signInThroughProvider, signOutOf } from '@/specs/fixtures/sso'
import { createLocalOidcProvider } from '@/specs/fixtures/sso-oidc-provider'
import type { MailpitEmail } from '@/specs/fixtures'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page } from '@playwright/test'

/** The slice of the `mailpit` fixture the invitation helper reads. */
type Mailbox = {
  readonly waitForEmail: (predicate: (email: MailpitEmail) => boolean) => Promise<MailpitEmail>
}

/**
 * E2E Tests for Auth Trigger
 *
 * User Story: US-AUTOMATIONS-TRIGGERS-AUTH
 *
 * The auth trigger listens for authentication events (signUp, signIn, signOut,
 * passwordReset, emailVerified) and fires automations in response.
 */

test.describe('US-AUTOMATIONS-TRIGGERS-AUTH: Auth Trigger', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage of all acceptance criteria
  // ============================================================================

  test(
    'APP-AUTOMATION-TRIGGER-AUTH-001: auth trigger fires on signUp/signIn/etc events',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: An automation triggered by signUp that creates a welcome record
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'activity_log',
            fields: [
              { id: 1, name: 'event', type: 'single-line-text' },
              { id: 2, name: 'user_email', type: 'email' },
            ],
          },
        ],
        automations: [
          {
            name: 'log-signup',
            trigger: { type: 'auth', events: ['signUp'] },
            actions: [
              {
                name: 'createLog',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'activity_log',
                  data: {
                    event: 'signUp',
                    user_email: '{{trigger.data.user.email}}',
                  },
                },
              },
            ],
          },
        ],
      })

      // WHEN: A new user signs up
      await signUp({
        email: 'alice@example.com',
        password: 'SecurePass123!',
        name: 'Alice Johnson',
      })

      // THEN: The automation fires and creates an activity log entry
      const logsResponse = await request.get('/api/tables/activity_log/records')
      const logs = await logsResponse.json()
      expect(logs.records).toHaveLength(1)
      expect(logs.records[0].fields.event).toBe('signUp')
      expect(logs.records[0].fields['user_email']).toBe('alice@example.com')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-AUTH-002: auth trigger requires auth config in app schema',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: An automation with auth trigger but no auth configuration in app schema
      // WHEN: Server attempts to start
      // THEN: Validation rejects because auth triggers require auth to be configured
      await expect(
        startServerWithSchema({
          name: 'test-app',
          // auth is NOT configured
          automations: [
            {
              name: 'log-signup',
              trigger: { type: 'auth', events: ['signUp'] },
              actions: [
                {
                  name: 'noop',
                  type: 'code',
                  operator: 'runTypescript',
                  props: { code: 'async function execute() { return {} }' },
                },
              ],
            },
          ],
        })
      ).rejects.toThrow()
    }
  )

  // ============================================================================
  // SQLite engine parity (Storage-engine parity)
  //
  // The auth-trigger action handlers (assignRole / banUser / createUser /
  // unbanUser) look up `auth.user` rows via Drizzle. Those queries are
  // dialect-aware by construction, but `auth.ts:63,86-88` calls
  // `db.select().from(users).where(eq(users.id, userId))` against the
  // `users` table — which on Postgres lives in `pgSchema('auth')` and on
  // SQLite lives flat in the single file. This @spec locks the SQLite
  // branch so a future edit that introduces dialect-specific SQL on the
  // user-lookup path fails CI.
  // ============================================================================
  test(
    'APP-AUTOMATION-TRIGGER-AUTH-SQLITE-001: auth trigger fires under SQLite engine and resolves user metadata',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, signUp }) => {
      // GIVEN: A zero-config SQLite app with an auth-trigger automation
      // that templates `{{trigger.data.user.email}}` and
      // `{{trigger.data.user.id}}` into the created record — exercises the
      // SQLite user-lookup path in the auth action handler shared preamble.
      await startServerWithSchema(
        {
          name: 'sqlite-auth-trigger',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'activity_log',
              fields: [
                { id: 1, name: 'event', type: 'single-line-text', required: true },
                { id: 2, name: 'user_email', type: 'email' },
                { id: 3, name: 'user_id', type: 'single-line-text' },
              ],
            },
          ],
          automations: [
            {
              name: 'log-signup-sqlite',
              trigger: { type: 'auth', events: ['signUp'] },
              actions: [
                {
                  name: 'createLog',
                  type: 'record',
                  operator: 'create',
                  props: {
                    table: 'activity_log',
                    data: {
                      event: 'signUp',
                      user_email: '{{trigger.data.user.email}}',
                      user_id: '{{trigger.data.user.id}}',
                    },
                  },
                },
              ],
            },
          ],
        },
        { databaseEngine: 'sqlite' }
      )

      // WHEN: A new user signs up against the SQLite-backed auth tables
      await signUp({
        email: 'sqlite-user@example.com',
        password: 'SecurePass123!',
        name: 'SQLite User',
      })

      // THEN: The activity log row materializes with both the email AND the
      // resolved user-id — the user-id field can only be populated if the
      // SQLite `users` table lookup succeeded.
      const logsResponse = await request.get('/api/tables/activity_log/records')
      const logs = await logsResponse.json()
      expect(logs.records).toHaveLength(1)
      expect(logs.records[0].fields.event).toBe('signUp')
      expect(logs.records[0].fields['user_email']).toBe('sqlite-user@example.com')
      expect(typeof logs.records[0].fields['user_id']).toBe('string')
      expect(String(logs.records[0].fields['user_id']).length).toBeGreaterThan(0)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-AUTOMATION-TRIGGER-AUTH-REGRESSION: user can complete full auth trigger workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      page,
      request,
      startServerWithSchema,
      signUp,
      signIn,
      signOut,
      mailpit,
      executeQuery,
    }) => {
      // GIVEN: Configuration with auth-triggered automations
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'activity_log',
            fields: [
              { id: 1, name: 'event', type: 'single-line-text' },
              { id: 2, name: 'user_email', type: 'email' },
            ],
          },
        ],
        automations: [
          {
            name: 'log-signup',
            trigger: { type: 'auth', events: ['signUp'] },
            actions: [
              {
                name: 'createLog',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'activity_log',
                  data: {
                    event: 'signUp',
                    user_email: '{{trigger.data.user.email}}',
                  },
                },
              },
            ],
          },
        ],
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTH-001: auth trigger fires on signUp event', async () => {
        await signUp({
          email: 'bob@example.com',
          password: 'SecurePass123!',
          name: 'Bob Smith',
        })
        const logsRes = await request.get('/api/tables/activity_log/records')
        const logs = await logsRes.json()
        expect(logs.records.length).toBeGreaterThanOrEqual(1)
        const signUpLog = logs.records.find(
          (r: { fields: { user_email: string } }) => r.fields['user_email'] === 'bob@example.com'
        )
        expect(signUpLog).toBeDefined()
        expect(signUpLog.fields.event).toBe('signUp')
      })

      // The sign-in, sign-out and reset events run on their own app, logging to
      // `sign_in_ledger`; the first of them boots it.
      const elise = mailpit.email('elise')
      const password = 'Tilleul-Bronze-47!'
      const eventsOf = async () => (await ledgerRuns(executeQuery)).map((run) => run.event)

      await test.step('APP-AUTOMATION-TRIGGER-AUTH-003: a password sign-in fires signIn once, a refused one nothing', async () => {
        await startServerWithSchema(
          ledgerApp(['signIn', 'signOut', 'passwordReset'], {
            strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }],
          })
        )
        await signUp({ email: elise, password, name: 'Élise Bernard' })
        await expect(signIn({ email: elise, password: 'Tilleul-Bronze-48!' })).rejects.toThrow()
        const { token } = await signIn({ email: elise, password })
        await expect.poll(eventsOf).toEqual(['signIn'])
        expect((await ledgerRuns(executeQuery))[0]?.raw).not.toContain(token as string)
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTH-006: signing out fires signOut once, revoking another session nothing', async () => {
        await page.request.post('/api/auth/revoke-other-sessions')
        await signOut()
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        await expect.poll(eventsOf).toEqual(['signIn', 'signOut'])
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTH-004: following a magic link fires signIn, asking for one nothing', async () => {
        await page.request.post('/api/auth/sign-in/magic-link', {
          data: { email: elise, callbackURL: '/' },
        })
        // The list Mailpit answers carries no body, so the link email is told
        // apart by its subject.
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === elise && /sign in/i.test(e.Subject)
        )
        const linkToken = (email.HTML || email.Text).match(/token=([^"&\s]+)/)?.[1] ?? ''
        await page.request.get(`/api/auth/magic-link/verify?token=${linkToken}`)
        await expect.poll(eventsOf).toEqual(['signIn', 'signOut', 'signIn'])
        await signOut()
        await page.context().clearCookies()
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTH-007: completing a reset fires passwordReset once', async () => {
        await page.request.post('/api/auth/request-password-reset', { data: { email: elise } })
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === elise && /reset|password/i.test(e.Subject)
        )
        const resetToken = extractTokenFromUrl(email.HTML, 'token') ?? ''
        await page.request.post('/api/auth/reset-password', {
          data: { token: resetToken, newPassword: 'Tilleul-Bronze-49!' },
        })
        await expect
          .poll(async () => (await eventsOf()).filter((event) => event === 'passwordReset'))
          .toEqual(['passwordReset'])
        expect(JSON.stringify(await ledgerRuns(executeQuery))).not.toContain(resetToken)
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTH-005: a single sign-on sign-in fires signIn, the first one signUp too', async () => {
        const provider = await createLocalOidcProvider()
        try {
          await startServerWithSchema(
            ledgerApp(['signUp', 'signIn'], {
              strategies: [{ type: 'emailAndPassword' }],
              defaultRole: 'member',
              sso: [
                {
                  id: 'okta',
                  type: 'oidc',
                  label: 'Sign in with Okta',
                  domains: ['acme.example'],
                  oidc: {
                    issuer: provider.issuer,
                    clientId: provider.clientId,
                    clientSecret: '$env.OKTA_CLIENT_SECRET',
                  },
                },
              ],
            }),
            { env: { OKTA_CLIENT_SECRET: provider.clientSecret } }
          )
          provider.signInAs({
            sub: 'okta|00u1ines',
            email: 'ines.moreau@acme.example',
            name: 'Inès Moreau',
          })
          // A restart keeps the database, so the runs before this one stay.
          const earlier = (await eventsOf()).length
          await signInThroughProvider(page, { providerId: 'okta' })
          await expect
            .poll(async () => (await eventsOf()).slice(earlier).toSorted())
            .toEqual(['signIn', 'signUp'])
        } finally {
          await provider.close()
        }
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTH-008: emailVerified fires on verification and not on a later update', async () => {
        await startServerWithSchema(
          ledgerApp(['emailVerified'], {
            strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
          })
        )
        await page.context().clearCookies()
        const dimitri = mailpit.email('dimitri')
        await page.request.post('/api/auth/sign-up/email', {
          data: { email: dimitri, password, name: 'Dimitri Petit' },
        })
        const email = await mailpit.waitForEmail(
          (e) => e.To[0]?.Address === dimitri && /verify/i.test(e.Subject)
        )
        await page.request.get(
          `/api/auth/verify-email?token=${extractTokenFromUrl(email.HTML, 'token')}`
        )
        await expect.poll(() => emailVerifications(eventsOf)).toEqual(['emailVerified'])
        await signIn({ email: dimitri, password })
        await page.request.post('/api/auth/update-user', {
          data: { name: 'Dimitri Petit-Laurent' },
        })
        expect(await emailVerifications(eventsOf)).toEqual(['emailVerified'])
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTH-009: accepting an invitation fires invitationAccepted once, an expired, forged or repeated acceptance nothing', async () => {
        await startServerWithSchema(ledgerApp(['invitationAccepted'], PASSWORD_AUTH), {
          adminBootstrap: INVITING_MANAGER,
          freshDatabase: true,
        })
        await page.context().clearCookies()
        await signIn({ email: INVITING_MANAGER.email, password: INVITING_MANAGER.password })
        const paul = mailpit.email('paul.girard')
        const paulToken = await sendInvitation(page, mailpit, paul, 'Paul Girard')
        await executeQuery(
          `UPDATE auth.verification SET expires_at = '2020-01-01T00:00:00Z' WHERE identifier LIKE 'invitation:%'`
        )
        const sentAfter = Date.now()
        const nadia = mailpit.email('nadia.benali')
        const nadiaToken = await sendInvitation(page, mailpit, nadia, 'Nadia Benali')
        const accept = (token: string) =>
          page.request.post('/api/auth/admin/accept-invitation', {
            data: { token, password: 'Garance-Tilleul-73!' },
          })
        expect((await accept(paulToken)).ok()).toBe(false)
        expect((await accept('not-a-real-invitation-token')).ok()).toBe(false)
        expect((await accept(nadiaToken)).status()).toBe(200)
        expect((await accept(nadiaToken)).ok()).toBe(false)
        await expect.poll(async () => (await ledgerRuns(executeQuery)).length).toBe(1)
        const [run] = await ledgerRuns(executeQuery)
        expect(run?.event).toBe('invitationAccepted')
        expect(run?.email).toBe(nadia)
        const data = JSON.parse(run?.raw ?? '{}') as {
          readonly role?: unknown
          readonly invitedBy?: { readonly email?: unknown }
          readonly invitationCreatedAt?: unknown
        }
        expect(data.role).toBe('member')
        expect(data.invitedBy?.email).toBe(INVITING_MANAGER.email)
        expect(Date.parse(String(data.invitationCreatedAt))).toBeGreaterThanOrEqual(
          sentAfter - 1000
        )
        expect(run?.raw).not.toContain(nadiaToken)
        expect(run?.raw).not.toContain('Garance-Tilleul-73!')
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTH-011: two acceptances of one invitation sent at the same moment fire invitationAccepted exactly once', async () => {
        // Own boot: six acceptances on top of AUTH-009's four would trip the
        // acceptance endpoint's rate limit.
        await startServerWithSchema(ledgerApp(['invitationAccepted'], PASSWORD_AUTH), {
          adminBootstrap: INVITING_MANAGER,
          freshDatabase: true,
        })
        await page.context().clearCookies()
        await signIn({ email: INVITING_MANAGER.email, password: INVITING_MANAGER.password })
        const hugo = mailpit.email('hugo.marchand')
        const hugoToken = await sendInvitation(page, mailpit, hugo, 'Hugo Marchand')
        const lateComer = mailpit.email('ines.carpentier')
        const lateToken = await sendInvitation(page, mailpit, lateComer, 'Inès Carpentier')
        const answers = await Promise.all(
          Array.from({ length: 6 }, () =>
            page.request.post('/api/auth/admin/accept-invitation', {
              data: { token: hugoToken, password: 'Sorbier-Cobalt-64!' },
            })
          )
        )
        expect(answers.some((answer) => answer.status() === 200)).toBe(true)
        const late = await page.request.post('/api/auth/admin/accept-invitation', {
          data: { token: lateToken, password: 'Noisetier-Ambre-19!' },
        })
        expect(late.status()).toBe(200)
        await expect
          .poll(async () => (await ledgerRuns(executeQuery)).map((run) => run.email))
          .toContain(lateComer)
        const forHugo = (await ledgerRuns(executeQuery)).filter((run) => run.email === hugo)
        expect(forHugo).toHaveLength(1)
        expect(forHugo[0]?.event).toBe('invitationAccepted')
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTH-010: an acceptance fires emailVerified, invitationAccepted, then signIn', async () => {
        await startServerWithSchema(
          ledgerApp(['emailVerified', 'invitationAccepted', 'signIn'], PASSWORD_AUTH),
          { adminBootstrap: INVITING_MANAGER, freshDatabase: true }
        )
        await page.context().clearCookies()
        await signIn({ email: INVITING_MANAGER.email, password: INVITING_MANAGER.password })
        const nora = mailpit.email('nora.lambert')
        const omar = mailpit.email('omar.haddad')
        const noraToken = await sendInvitation(page, mailpit, nora, 'Nora Lambert')
        const omarToken = await sendInvitation(page, mailpit, omar, 'Omar Haddad')
        await executeQuery(`UPDATE auth."user" SET email_verified = true WHERE email = $1`, [omar])
        for (const token of [noraToken, omarToken]) {
          const accepted = await page.request.post('/api/auth/admin/accept-invitation', {
            data: { token, password: 'Peuplier-Brume-26!' },
          })
          expect(accepted.status()).toBe(200)
        }
        const ledgerOf = async (email: string): Promise<readonly unknown[]> =>
          (
            await executeQuery(
              `SELECT event FROM sign_in_ledger WHERE user_email = $1 ORDER BY id`,
              [email]
            )
          ).rows.map((row) => row.event)
        await expect
          .poll(() => ledgerOf(nora))
          .toEqual(['emailVerified', 'invitationAccepted', 'signIn'])
        await expect.poll(() => ledgerOf(omar)).toEqual(['invitationAccepted', 'signIn'])
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTH-SQLITE-001: the auth trigger resolves user metadata under SQLite', async () => {
        // Own boot: the SQLite lane needs `{ databaseEngine: 'sqlite' }`. The
        // `user_id` column can only be populated if the auth-user lookup
        // resolved — on Postgres that row lives in `pgSchema('auth')`, on
        // SQLite flat in the single file, and this locks the SQLite branch.
        await startServerWithSchema(
          {
            name: 'sqlite-auth-trigger-regression',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'activity_log',
                fields: [
                  { id: 1, name: 'event', type: 'single-line-text', required: true },
                  { id: 2, name: 'user_email', type: 'email' },
                  { id: 3, name: 'user_id', type: 'single-line-text' },
                ],
              },
            ],
            automations: [
              {
                name: 'log-signup-sqlite',
                trigger: { type: 'auth', events: ['signUp'] },
                actions: [
                  {
                    name: 'createLog',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'activity_log',
                      data: {
                        event: 'signUp',
                        user_email: '{{trigger.data.user.email}}',
                        user_id: '{{trigger.data.user.id}}',
                      },
                    },
                  },
                ],
              },
            ],
          },
          { databaseEngine: 'sqlite' }
        )

        await signUp({
          email: 'sqlite-regression-user@example.com',
          password: 'SecurePass123!',
          name: 'SQLite Regression User',
        })

        const logsResponse = await request.get('/api/tables/activity_log/records')
        const logs = await logsResponse.json()
        expect(logs.records).toHaveLength(1)
        expect(logs.records[0].fields.event).toBe('signUp')
        expect(logs.records[0].fields['user_email']).toBe('sqlite-regression-user@example.com')
        expect(String(logs.records[0].fields['user_id']).length).toBeGreaterThan(0)
      })

      await test.step('APP-AUTOMATION-TRIGGER-AUTH-002: an auth trigger without auth configured refuses the boot', async () => {
        // This step deliberately runs LAST: the boot it attempts must FAIL, so there is no usable
        // server afterwards.
        await expect(
          startServerWithSchema({
            name: 'auth-trigger-without-auth',
            // auth is deliberately NOT configured
            automations: [
              {
                name: 'log-signup',
                trigger: { type: 'auth', events: ['signUp'] },
                actions: [
                  {
                    name: 'noop',
                    type: 'code',
                    operator: 'runTypescript',
                    props: { code: 'async function execute() { return {} }' },
                  },
                ],
              },
            ],
          })
        ).rejects.toThrow()
      })
    }
  )
})

// ============================================================================
// The sign-in, sign-out, password-reset and verification events
//
// Every event the trigger accepts must fire, once, for the thing it names, and
// carry the account it happened to — never a secret. The run row
// (`system.automation_runs.trigger_data`) is read for the payload, because it is
// what an action template sees as `trigger.data`.
//
// Each spec puts its negatives BEFORE its positive: the positive run proves the
// server processed the requests that came first, so "no run" for them is a
// result rather than a race.
// ============================================================================

const LEDGER_TABLE = {
  id: 1,
  name: 'sign_in_ledger',
  fields: [
    { id: 1, name: 'event', type: 'single-line-text' as const },
    { id: 2, name: 'user_email', type: 'email' as const },
  ],
}

/** Password sign-in only. */
const PASSWORD_AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const

/** An app logging the given auth events of its accounts to `sign_in_ledger`. */
const ledgerApp = <const A extends object>(
  events: readonly (
    'signUp' | 'signIn' | 'signOut' | 'passwordReset' | 'emailVerified' | 'invitationAccepted'
  )[],
  auth: A
) =>
  ({
    name: 'atelier-ledger',
    env: [{ key: 'OKTA_CLIENT_SECRET', required: false }],
    auth,
    tables: [LEDGER_TABLE],
    automations: [
      {
        name: 'account-ledger',
        trigger: { type: 'auth', events },
        actions: [
          {
            name: 'logEvent',
            type: 'record',
            operator: 'create',
            props: {
              table: 'sign_in_ledger',
              data: { event: '{{trigger.data.event}}', user_email: '{{trigger.data.user.email}}' },
            },
          },
        ],
      },
    ],
  }) as const

interface LedgerRun {
  readonly event: unknown
  readonly email: unknown
  readonly raw: string
}

/** Every run of the ledger automation, oldest first, with its trigger payload as text. */
const ledgerRuns = async (executeQuery: ExecuteQueryFn): Promise<readonly LedgerRun[]> => {
  const runs = await findAutomationRunsByName(executeQuery, 'account-ledger')
  return runs.toReversed().map((run) => {
    const data = (
      typeof run.triggerData === 'string' ? JSON.parse(run.triggerData) : run.triggerData
    ) as { readonly event?: unknown; readonly user?: { readonly email?: unknown } } | null
    return { event: data?.event, email: data?.user?.email, raw: JSON.stringify(data) }
  })
}

/** The account manager who sends the invitations of the invitation specs. */
const INVITING_MANAGER = {
  email: 'claire.vasseur@atelier.example',
  password: 'Manager-Pass-2026!',
  name: 'Claire Vasseur',
} as const

/**
 * Invite `email` as a member and answer the token the invitee receives — read
 * off the invitation email, the only place the token is handed out.
 */
const sendInvitation = async (
  page: Page,
  mailpit: Mailbox,
  email: string,
  name: string
): Promise<string> => {
  const sent = await page.request.post('/api/auth/admin/invite-user', {
    data: { email, name, role: 'member' },
  })
  expect(sent.status()).toBe(200)
  const message = await mailpit.waitForEmail((m) => m.To.some((to) => to.Address === email))
  const token = message.Text.match(/token=([A-Za-z0-9_-]+)/)?.[1]
  expect(token).toBeDefined()
  return token!
}

/** The `emailVerified` events among the ledger's runs, oldest first. */
const emailVerifications = async (
  eventsOf: () => Promise<readonly unknown[]>
): Promise<readonly unknown[]> => (await eventsOf()).filter((event) => event === 'emailVerified')

test.describe('US-AUTOMATIONS-TRIGGERS-AUTH: the sign-in, sign-out, reset and verification events', () => {
  test(
    'APP-AUTOMATION-TRIGGER-AUTH-003: a password sign-in fires signIn once with the account, a refused one fires nothing, and the payload carries no secret',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema, signUp, signIn, executeQuery }) => {
      // GIVEN: an app logging every sign-in, and Alice, who just created her
      // account (the session sign-up opens is part of signing up, not a sign-in)
      await startServerWithSchema(ledgerApp(['signIn'], PASSWORD_AUTH))
      const password = 'Verger-Cuivre-58!'
      await signUp({ email: 'alice.martin@atelier.example', password, name: 'Alice Martin' })

      // WHEN: she first mistypes her password, then signs in
      await expect(
        signIn({ email: 'alice.martin@atelier.example', password: 'Verger-Cuivre-57!' })
      ).rejects.toThrow()
      const { token } = await signIn({ email: 'alice.martin@atelier.example', password })

      // THEN: exactly one signIn run, for Alice — neither the sign-up session
      // nor the refused attempt fired
      await expect.poll(async () => (await ledgerRuns(executeQuery)).length).toBe(1)
      const [run] = await ledgerRuns(executeQuery)
      expect(run?.event).toBe('signIn')
      expect(run?.email).toBe('alice.martin@atelier.example')

      // AND: the payload names the account and nothing that would let a
      // reader of the run history sign in as her
      expect(typeof token).toBe('string')
      expect(run?.raw).not.toContain(token as string)
      expect(run?.raw).not.toContain(password)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-AUTH-004: following a magic link fires signIn once, asking for one fires nothing, and the link token stays out of the payload',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, signUp, signOut, mailpit, executeQuery }) => {
      // GIVEN: an app signing in by magic link, logging every sign-in, and Léa,
      // who has an account and is signed out
      await startServerWithSchema(
        ledgerApp(['signIn'], {
          strategies: [{ type: 'magicLink' }, { type: 'emailAndPassword' }],
        })
      )
      const lea = mailpit.email('lea')
      await signUp({ email: lea, password: 'Reliure-Ocre-31!', name: 'Léa Fournier' })
      await signOut()
      await page.context().clearCookies()

      // WHEN: she asks for a link (this sends an email and opens no session)…
      const asked = await page.request.post('/api/auth/sign-in/magic-link', {
        data: { email: lea, callbackURL: '/' },
      })
      expect(asked.status()).toBe(200)
      const email = await mailpit.waitForEmail((e) => e.To[0]?.Address === lea)
      const linkToken = (email.HTML || email.Text).match(/token=([^"&\s]+)/)?.[1] ?? ''
      expect(linkToken).toMatch(/^[A-Za-z0-9_-]{16,}$/)

      // …and follows it
      const verified = await page.request.get(`/api/auth/magic-link/verify?token=${linkToken}`)
      expect(verified.status()).toBe(200)

      // THEN: one signIn run for Léa — asking for the link fired nothing
      await expect.poll(async () => (await ledgerRuns(executeQuery)).length).toBe(1)
      const [run] = await ledgerRuns(executeQuery)
      expect(run?.event).toBe('signIn')
      expect(run?.email).toBe(lea)
      expect(run?.raw).not.toContain(linkToken)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-AUTH-005: a single sign-on sign-in fires signIn once, and the first one fires signUp as well',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: an app whose staff sign in through their company's OpenID
      // provider, logging account creations and sign-ins
      const provider = await createLocalOidcProvider()
      try {
        await startServerWithSchema(
          ledgerApp(['signUp', 'signIn'], {
            strategies: [{ type: 'emailAndPassword' }],
            defaultRole: 'member',
            sso: [
              {
                id: 'okta',
                type: 'oidc',
                label: 'Sign in with Okta',
                domains: ['acme.example'],
                oidc: {
                  issuer: provider.issuer,
                  clientId: provider.clientId,
                  clientSecret: '$env.OKTA_CLIENT_SECRET',
                },
              },
            ],
          }),
          { env: { OKTA_CLIENT_SECRET: provider.clientSecret } }
        )
        provider.signInAs({
          sub: 'okta|00u1ines',
          email: 'ines.moreau@acme.example',
          name: 'Inès Moreau',
        })

        // WHEN: Inès signs in through the provider for the first time
        // (starting the flow opens no session; the provider's callback does)
        expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
          SSO_SUCCESS_PATH
        )

        // THEN: her account was created and she signed in — one run each
        await expect.poll(async () => (await ledgerRuns(executeQuery)).length).toBe(2)
        const first = await ledgerRuns(executeQuery)
        expect(first.map((run) => run.event).toSorted()).toEqual(['signIn', 'signUp'])
        expect(first.every((run) => run.email === 'ines.moreau@acme.example')).toBe(true)

        // WHEN: she signs out and signs in through the provider again
        await signOutOf(page)
        expect((await signInThroughProvider(page, { providerId: 'okta' })).path).toBe(
          SSO_SUCCESS_PATH
        )

        // THEN: one more signIn, and no second signUp
        await expect.poll(async () => (await ledgerRuns(executeQuery)).length).toBe(3)
        const all = await ledgerRuns(executeQuery)
        expect(all.filter((run) => run.event === 'signIn')).toHaveLength(2)
        expect(all.filter((run) => run.event === 'signUp')).toHaveLength(1)
      } finally {
        await provider.close()
      }
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-AUTH-006: signing out fires signOut once with the account, while revoking another session or signing out twice fires nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, signUp, signIn, signOut, executeQuery }) => {
      // GIVEN: an app logging sign-outs, and Bruno signed in twice — once by
      // creating his account, once on another visit
      await startServerWithSchema(ledgerApp(['signOut'], PASSWORD_AUTH))
      const password = 'Ardoise-Sable-64!'
      await signUp({ email: 'bruno.leroy@atelier.example', password, name: 'Bruno Leroy' })
      await signIn({ email: 'bruno.leroy@atelier.example', password })

      // WHEN: he ends his other session from this one (a revocation, not a
      // sign-out of the person in front of the screen)…
      const revoked = await page.request.post('/api/auth/revoke-other-sessions')
      expect(revoked.status()).toBe(200)

      // …then signs out, and his browser sends the sign-out once more
      await signOut()
      await page.request.post('/api/auth/sign-out')

      // THEN: exactly one signOut run, for Bruno
      await expect.poll(async () => (await ledgerRuns(executeQuery)).length).toBe(1)
      const [run] = await ledgerRuns(executeQuery)
      expect(run?.event).toBe('signOut')
      expect(run?.email).toBe('bruno.leroy@atelier.example')
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-AUTH-007: completing a password reset fires passwordReset once, while asking for one or using a bad link fires nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, signUp, signOut, mailpit, executeQuery }) => {
      // GIVEN: an app logging password resets, and Camille, who forgot hers
      await startServerWithSchema(ledgerApp(['passwordReset'], PASSWORD_AUTH))
      const camille = mailpit.email('camille')
      await signUp({ email: camille, password: 'Lin-Garance-22!', name: 'Camille Roux' })
      await signOut()
      await page.context().clearCookies()

      // WHEN: she asks for a reset link…
      await page.request.post('/api/auth/request-password-reset', { data: { email: camille } })
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === camille && /reset|password/i.test(e.Subject)
      )
      const resetToken = extractTokenFromUrl(email.HTML, 'token') ?? ''
      expect(resetToken.length).toBeGreaterThan(10)

      // …a forged link is refused…
      const forged = await page.request.post('/api/auth/reset-password', {
        data: { token: 'not-a-real-reset-token', newPassword: 'Lin-Garance-23!' },
      })
      expect(forged.ok()).toBe(false)

      // …and she sets a new password with the real one
      const newPassword = 'Lin-Garance-24!'
      const reset = await page.request.post('/api/auth/reset-password', {
        data: { token: resetToken, newPassword },
      })
      expect(reset.status()).toBe(200)

      // THEN: one passwordReset run, for Camille
      await expect.poll(async () => (await ledgerRuns(executeQuery)).length).toBe(1)
      const [run] = await ledgerRuns(executeQuery)
      expect(run?.event).toBe('passwordReset')
      expect(run?.email).toBe(camille)

      // AND: neither the reset link nor the new password reaches the payload
      expect(run?.raw).not.toContain(resetToken)
      expect(run?.raw).not.toContain(newPassword)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-AUTH-008: emailVerified fires once when the address is verified, and not again when the account is updated later',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, signIn, mailpit, executeQuery }) => {
      // GIVEN: an app requiring a verified address, onboarding on verification,
      // and Dimitri, who just signed up
      await startServerWithSchema(
        ledgerApp(['emailVerified'], {
          strategies: [{ type: 'emailAndPassword', requireEmailVerification: true }],
        })
      )
      const dimitri = mailpit.email('dimitri')
      const password = 'Cerisier-Noir-19!'
      await page.request.post('/api/auth/sign-up/email', {
        data: { email: dimitri, password, name: 'Dimitri Petit' },
      })

      // WHEN: he verifies his address
      const email = await mailpit.waitForEmail(
        (e) => e.To[0]?.Address === dimitri && /verify/i.test(e.Subject)
      )
      const verified = await page.request.get(
        `/api/auth/verify-email?token=${extractTokenFromUrl(email.HTML, 'token')}`
      )
      expect(verified.status()).toBe(200)

      // THEN: one emailVerified run, for Dimitri
      await expect.poll(async () => (await ledgerRuns(executeQuery)).length).toBe(1)
      expect((await ledgerRuns(executeQuery))[0]?.email).toBe(dimitri)

      // WHEN: he signs in and renames himself — an update of an account whose
      // address is ALREADY verified
      await signIn({ email: dimitri, password })
      const renamed = await page.request.post('/api/auth/update-user', {
        data: { name: 'Dimitri Petit-Laurent' },
      })
      expect(renamed.status()).toBe(200)
      const session = await (await page.request.get('/api/auth/get-session')).json()
      expect(session?.user?.name).toBe('Dimitri Petit-Laurent')

      // THEN: still the one run — the address did not become verified again
      expect(await ledgerRuns(executeQuery)).toHaveLength(1)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-AUTH-009: accepting an invitation fires invitationAccepted once with the account, its role, who invited it and when, while an invalid, expired or already used link fires nothing, and the payload carries neither the link token nor the password',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, signIn, mailpit, executeQuery }) => {
      // GIVEN: an app onboarding invited clients when they accept, and its
      // account manager signed in
      await startServerWithSchema(ledgerApp(['invitationAccepted'], PASSWORD_AUTH), {
        adminBootstrap: INVITING_MANAGER,
      })
      await signIn({ email: INVITING_MANAGER.email, password: INVITING_MANAGER.password })

      // …Paul's invitation, sent last month and expired since…
      const paul = mailpit.email('paul.girard')
      const paulToken = await sendInvitation(page, mailpit, paul, 'Paul Girard')
      await executeQuery(
        `UPDATE auth.verification SET expires_at = '2020-01-01T00:00:00Z' WHERE identifier LIKE 'invitation:%'`
      )

      // …and Nadia's, sent now
      const sentAfter = Date.now()
      const nadia = mailpit.email('nadia.benali')
      const nadiaToken = await sendInvitation(page, mailpit, nadia, 'Nadia Benali')

      // WHEN: Paul follows his expired link, someone posts a made-up token…
      const expired = await page.request.post('/api/auth/admin/accept-invitation', {
        data: { token: paulToken, password: 'Ardoise-Lune-41!' },
      })
      expect(expired.ok()).toBe(false)
      const forged = await page.request.post('/api/auth/admin/accept-invitation', {
        data: { token: 'not-a-real-invitation-token', password: 'Ardoise-Lune-41!' },
      })
      expect(forged.ok()).toBe(false)

      // …Nadia accepts, then her browser sends the same form again
      const password = 'Garance-Tilleul-73!'
      const accepted = await page.request.post('/api/auth/admin/accept-invitation', {
        data: { token: nadiaToken, password },
      })
      expect(accepted.status()).toBe(200)
      const again = await page.request.post('/api/auth/admin/accept-invitation', {
        data: { token: nadiaToken, password },
      })
      expect(again.ok()).toBe(false)

      // THEN: exactly one invitationAccepted run, for Nadia — the expired, the
      // forged and the repeated acceptance fired nothing
      await expect.poll(async () => (await ledgerRuns(executeQuery)).length).toBe(1)
      const [run] = await ledgerRuns(executeQuery)
      expect(run?.event).toBe('invitationAccepted')
      expect(run?.email).toBe(nadia)

      // AND: it says which role she joined with, who invited her, and when
      const data = JSON.parse(run?.raw ?? '{}') as {
        readonly role?: unknown
        readonly invitedBy?: {
          readonly id?: unknown
          readonly email?: unknown
          readonly name?: unknown
        }
        readonly invitationCreatedAt?: unknown
      }
      expect(data.role).toBe('member')
      expect(data.invitedBy?.email).toBe(INVITING_MANAGER.email)
      expect(data.invitedBy?.name).toBe(INVITING_MANAGER.name)
      expect(typeof data.invitedBy?.id).toBe('string')
      const sentAt = Date.parse(String(data.invitationCreatedAt))
      expect(sentAt).toBeGreaterThanOrEqual(sentAfter - 1000)
      expect(sentAt).toBeLessThanOrEqual(Date.now())

      // AND: neither the link token nor her new password reaches the payload
      expect(run?.raw).not.toContain(nadiaToken)
      expect(run?.raw).not.toContain(password)
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-AUTH-010: accepting an invitation fires emailVerified, then invitationAccepted, then signIn, and fires no emailVerified for an address that was already verified',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, signIn, mailpit, executeQuery }) => {
      // GIVEN: an app logging verifications, acceptances and sign-ins, and
      // two invitations — Nora's address unverified, as every invitee's is,
      // and Omar's already verified by the operator
      await startServerWithSchema(
        ledgerApp(['emailVerified', 'invitationAccepted', 'signIn'], PASSWORD_AUTH),
        { adminBootstrap: INVITING_MANAGER }
      )
      await signIn({ email: INVITING_MANAGER.email, password: INVITING_MANAGER.password })
      const nora = mailpit.email('nora.lambert')
      const omar = mailpit.email('omar.haddad')
      const noraToken = await sendInvitation(page, mailpit, nora, 'Nora Lambert')
      const omarToken = await sendInvitation(page, mailpit, omar, 'Omar Haddad')
      await executeQuery(`UPDATE auth."user" SET email_verified = true WHERE email = $1`, [omar])

      // WHEN: both accept
      for (const token of [noraToken, omarToken]) {
        const accepted = await page.request.post('/api/auth/admin/accept-invitation', {
          data: { token, password: 'Peuplier-Brume-26!' },
        })
        expect(accepted.status()).toBe(200)
      }

      // THEN: Nora's acceptance verified her address, accepted the invitation
      // and signed her in — in that order, read off the ledger the runs wrote
      const eventsOf = async (email: string): Promise<readonly unknown[]> => {
        const { rows } = await executeQuery(
          `SELECT event FROM sign_in_ledger WHERE user_email = $1 ORDER BY id`,
          [email]
        )
        return rows.map((row) => row.event)
      }
      await expect
        .poll(() => eventsOf(nora))
        .toEqual(['emailVerified', 'invitationAccepted', 'signIn'])

      // AND: Omar's address was verified before, so his acceptance fired the
      // other two only
      await expect.poll(() => eventsOf(omar)).toEqual(['invitationAccepted', 'signIn'])
    }
  )

  test(
    'APP-AUTOMATION-TRIGGER-AUTH-011: two acceptances of one invitation sent at the same moment fire invitationAccepted exactly once',
    { tag: ['@spec', '@domain:automations'] },
    async ({ page, startServerWithSchema, signIn, mailpit, executeQuery }) => {
      // GIVEN: an app onboarding invited clients when they accept, and two
      // invitations just sent by the account manager — Hugo's, and Inès's,
      // which is accepted last to prove the trigger queue has drained
      await startServerWithSchema(ledgerApp(['invitationAccepted'], PASSWORD_AUTH), {
        adminBootstrap: INVITING_MANAGER,
      })
      await signIn({ email: INVITING_MANAGER.email, password: INVITING_MANAGER.password })
      const hugo = mailpit.email('hugo.marchand')
      const hugoToken = await sendInvitation(page, mailpit, hugo, 'Hugo Marchand')
      const lateComer = mailpit.email('ines.carpentier')
      const lateToken = await sendInvitation(page, mailpit, lateComer, 'Inès Carpentier')

      // WHEN: his browser sends the acceptance form several times at once (a
      // double click, a retried request), every copy in flight together
      const password = 'Sorbier-Cobalt-64!'
      const answers = await Promise.all(
        Array.from({ length: 6 }, () =>
          page.request.post('/api/auth/admin/accept-invitation', {
            data: { token: hugoToken, password },
          })
        )
      )

      // THEN: at least one copy was accepted…
      expect(answers.some((answer) => answer.status() === 200)).toBe(true)

      // …and the onboarding ran exactly once, for Hugo — the copies that lost
      // the race fired nothing. Inès accepting afterwards proves the trigger
      // queue was drained before the count is read.
      const late = await page.request.post('/api/auth/admin/accept-invitation', {
        data: { token: lateToken, password: 'Noisetier-Ambre-19!' },
      })
      expect(late.status()).toBe(200)
      await expect
        .poll(async () => (await ledgerRuns(executeQuery)).map((run) => run.email))
        .toContain(lateComer)
      const forHugo = (await ledgerRuns(executeQuery)).filter((run) => run.email === hugo)
      expect(forHugo).toHaveLength(1)
      expect(forHugo[0]?.event).toBe('invitationAccepted')
    }
  )
})
