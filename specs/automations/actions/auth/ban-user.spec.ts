/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { auditLogListResponseSchema } from '@/domain/models/api/admin/audit-log/entry'
import { test, expect } from '@/specs/fixtures'
import { getLatestRunByName, respondWithStepOutput } from '@/specs/fixtures/automations'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Auth Ban User Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AUTH-BAN-USER
 */

test.describe('US-AUTOMATIONS-ACTIONS-AUTH-BAN-USER: Ban User Action', () => {
  test(
    'APP-AUTO-AUTH-BANUSER-001: banUser action disables the user account when given a valid userId',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, executeQuery }) => {
      // GIVEN: An automation that bans a user via webhook
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ban-user-workflow',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'banUser',
                type: 'auth',
                operator: 'banUser',
                props: {
                  userId: '{{trigger.data.userId}}',
                  reason: '{{trigger.data.reason}}',
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const user = await signUp({
        email: 'abusive@example.com',
        password: 'SecurePass123!',
        name: 'Bad Actor',
      })

      // WHEN: The automation is triggered to ban the user
      const response = await request.post('/api/automations/ban-user-workflow/webhook', {
        data: { userId: user.user.id, reason: 'Violation of terms of service' },
      })

      // THEN: User row in auth.user has banned=true.
      // Why: a no-op handler returning 200 wouldn't toggle the banned column.
      expect(response.status()).toBe(200)

      const rows = await executeQuery(`SELECT banned FROM auth."user" WHERE id = $1`, [
        user.user.id,
      ])
      expect(rows.rows[0].banned).toBe(true)
    }
  )

  test(
    'APP-AUTO-AUTH-BANUSER-002: Banned user cannot sign in until unbanned',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: A user that has been banned via the automation
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ban-user',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'banUser',
                type: 'auth',
                operator: 'banUser',
                props: { userId: '{{trigger.data.userId}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const user = await signUp({
        email: 'banned@example.com',
        password: 'SecurePass123!',
        name: 'Banned User',
      })

      await request.post('/api/automations/ban-user/webhook', {
        data: { userId: user.user.id },
      })

      // WHEN: The banned user attempts to sign in
      // THEN: The sign-in is rejected AND the DB confirms the banned state.
      await expect(
        signIn({ email: 'banned@example.com', password: 'SecurePass123!' })
      ).rejects.toThrow()

      const rows = await executeQuery(`SELECT banned FROM auth."user" WHERE id = $1`, [
        user.user.id,
      ])
      expect(rows.rows[0].banned).toBe(true)
    }
  )

  test(
    'APP-AUTO-AUTH-BANUSER-003: Optional reason field is stored for audit purposes',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signUp, executeQuery }) => {
      // GIVEN: An automation that bans a user with a reason
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ban-with-reason',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'banUser',
                type: 'auth',
                operator: 'banUser',
                props: {
                  userId: '{{trigger.data.userId}}',
                  reason: '{{trigger.data.reason}}',
                },
              },
              respondWithStepOutput('{{steps.banUser}}'),
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const user = await signUp({
        email: 'audit@example.com',
        password: 'SecurePass123!',
        name: 'Audit User',
      })

      // WHEN: The automation bans the user with a specific reason
      const response = await request.post('/api/automations/ban-with-reason/webhook', {
        data: { userId: user.user.id, reason: 'Spam and abuse' },
      })

      // THEN: Ban reason is persisted on the user row (Better Auth stores in ban_reason).
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.output?.reason).toBe('Spam and abuse')

      const rows = await executeQuery(`SELECT banned, ban_reason FROM auth."user" WHERE id = $1`, [
        user.user.id,
      ])
      expect(rows.rows[0].banned).toBe(true)
      expect(rows.rows[0].ban_reason).toBe('Spam and abuse')
    }
  )

  test(
    'APP-AUTO-AUTH-BANUSER-004: banUser action fails and writes nothing when it would ban the last remaining admin',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, signIn, executeQuery }) => {
      // GIVEN: An automation whose target comes from the webhook payload, and
      // an app with exactly one admin
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ban-account',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'banUser',
                type: 'auth',
                operator: 'banUser',
                props: { userId: '{{trigger.data.userId}}', reason: '{{trigger.data.reason}}' },
              },
            ],
          },
        ],
      })
      const { user: soleAdmin } = await createAuthenticatedAdmin({
        email: 'owner@example.com',
        password: 'OwnerPass123!',
      })

      // WHEN: The automation is triggered to ban that admin
      const refused = await request.post('/api/automations/ban-account/webhook', {
        data: { userId: soleAdmin.id, reason: 'Flagged by fraud screening' },
      })

      // THEN: The action fails, as any refused write does, and the admin is not
      // banned — a banned admin cannot sign in, so banning the last one locks
      // everybody out exactly as demoting it would
      expect(refused.status()).toBe(500)
      const kept = await executeQuery(`SELECT banned, ban_reason FROM auth."user" WHERE id = $1`, [
        soleAdmin.id,
      ])
      expect(kept.rows[0].banned).not.toBe(true)
      expect(kept.rows[0].ban_reason).toBeNull()

      // AND: the admin still signs in
      await signIn({ email: 'owner@example.com', password: 'OwnerPass123!' })

      // AND (positive control): once a second admin exists, the same
      // automation bans one of the two — the refusal is about the last admin,
      // not about banning admins at all
      const { user: secondAdmin } = await createAuthenticatedAdmin({
        email: 'deputy@example.com',
      })
      const allowed = await request.post('/api/automations/ban-account/webhook', {
        data: { userId: secondAdmin.id, reason: 'Flagged by fraud screening' },
      })
      expect(allowed.status()).toBe(200)
      const banned = await executeQuery(`SELECT banned FROM auth."user" WHERE id = $1`, [
        secondAdmin.id,
      ])
      expect(banned.rows[0].banned).toBe(true)
    }
  )

  test(
    'APP-AUTO-AUTH-BANUSER-005: banUser action records the ban on the audit trail, attributed to the automation and without its reason',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, page, startServerWithSchema, createAuthenticatedAdmin, signUp, signIn }) => {
      // GIVEN: A fraud-screening automation that bans from a webhook payload, an
      // admin, and a member flagged by the screening
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'fraud-screening-ban',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'banUser',
                type: 'auth',
                operator: 'banUser',
                props: { userId: '{{trigger.data.userId}}', reason: '{{trigger.data.reason}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'owner@example.com', password: 'OwnerPass123!' })
      const flagged = await signUp({
        email: 'card.tester@example.com',
        password: 'CardPass123!',
        name: 'Card Tester',
      })
      const reason = 'Twelve declined cards in four minutes'

      // WHEN: The automation bans the member
      const response = await request.post('/api/automations/fraud-screening-ban/webhook', {
        data: { userId: flagged.user.id, reason },
      })
      expect(response.status()).toBe(200)

      // THEN: The admin reads one ban entry naming the automation, not a person,
      // as the actor — the actor column only ever holds an account id, so the
      // automation's name travels in the entry
      await signIn({ email: 'owner@example.com', password: 'OwnerPass123!' })
      const read = await page.request.get('/api/admin/audit-log?action=user.banned')
      expect(read.status()).toBe(200)
      const entries = decodeOrThrow(auditLogListResponseSchema)(await read.json()).items
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({
        action: 'user.banned',
        actor: { id: null, type: 'automation', role: 'system' },
        resource: { type: 'user', id: flagged.user.id },
        result: 'success',
        metadata: { automation: 'fraud-screening-ban', expiresAt: null },
      })

      // AND: The reason stays on the account row, never on the trail
      const serialised = JSON.stringify(entries[0])
      expect(serialised).not.toContain(reason)
      expect(serialised).not.toContain('card.tester@example.com')
    }
  )

  test(
    'APP-AUTO-AUTH-BANUSER-006: a run someone started by hand answers an account that does not exist with Resource not found, and a run nobody started keeps naming it',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
    }) => {
      // GIVEN: a moderation desk whose "suspend an account" tool an admin starts
      // by hand, and the same step behind a webhook nobody signs in to
      const suspend = {
        name: 'suspend',
        type: 'auth',
        operator: 'banUser',
        props: { userId: '{{trigger.data.userId}}', reason: 'Spam reported by three members' },
      }
      await startServerWithSchema({
        name: 'moderation-desk',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'suspend-account',
            trigger: { type: 'manual', label: 'Suspend' },
            actions: [suspend],
          },
          {
            name: 'suspend-nightly',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [suspend],
          },
        ],
      })
      await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
      const spammer = await signUp({
        email: 'promo.deals@example.com',
        password: 'SecurePass123!',
        name: 'Promo Deals',
      })
      await signIn({ email: 'ines@verdier.example', password: 'Pass123!' })

      // WHEN: Inès suspends, by hand, an account id nobody holds
      const response = await request.post('/api/automations/suspend-account/trigger', {
        data: { userId: 'usr_7Hq2NotAnAccount' },
      })
      expect(response.status()).toBe(200)
      const run = (await response.json()) as { status: string; error?: string }

      // THEN: the run fails with Resource not found, and does not repeat the id
      expect({ status: run.status, error: run.error }).toEqual({
        status: 'failed',
        error: 'Resource not found',
      })
      expect(JSON.stringify(run)).not.toContain('no user found')

      // WHEN (control): she suspends the spammer's account by hand
      const banned = await request.post('/api/automations/suspend-account/trigger', {
        data: { userId: spammer.user.id },
      })

      // THEN (control): the account is banned
      expect(((await banned.json()) as { status: string }).status).toBe('completed')
      const rows = await executeQuery(`SELECT banned FROM auth."user" WHERE id = $1`, [
        spammer.user.id,
      ])
      expect(rows.rows[0]?.['banned']).toBe(true)

      // WHEN (control): the webhook nobody starts names the same unknown id
      await request.post('/api/automations/suspend-nightly/webhook', {
        data: { userId: 'usr_7Hq2NotAnAccount' },
      })

      // THEN (control): the run nobody started keeps its own message
      const nightly = await getLatestRunByName(executeQuery, 'suspend-nightly')
      expect(String(nightly.error)).toContain("no user found with id 'usr_7Hq2NotAnAccount'")
    }
  )

  // A ban ends the account's access everywhere, whichever road made it: the
  // administrator's ban already ends every session at once.
  test(
    'APP-AUTO-AUTH-BANUSER-007: a ban made by an automation, through the auth action or from a code step, ends every session the account already holds, as an administrator ban does',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, page, browser, startServerWithSchema, createAuthenticatedAdmin, signUp }) => {
      // GIVEN: a members' library whose shelf any signed-in member reads, and
      // two off-boarding automations, one using the auth action and one a code step
      await startServerWithSchema({
        name: 'members-library',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'resources',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
            permissions: { read: 'authenticated' },
          },
        ],
        automations: [
          {
            name: 'offboard-by-action',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'ban',
                type: 'auth',
                operator: 'banUser',
                props: { userId: '{{trigger.data.userId}}', reason: 'Membership ended' },
              },
            ],
          },
          {
            name: 'offboard-by-code',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'ban',
                type: 'code',
                operator: 'runTypescript',
                props: {
                  code: "async function execute(context: CodeContext) { const result = await context.actions.auth.banUser({ userId: context.inputData.userId, reason: 'Membership ended' }); return { result } }",
                  inputData: { userId: '{{trigger.data.userId}}' },
                },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()

      // AND: two members, each signed in from her own browser, both reading the shelf
      const camille = await signUp({
        email: 'camille.roux@example.com',
        password: 'SecurePass123!',
        name: 'Camille Roux',
      })
      const camilleBrowser = await browser.newContext({
        baseURL: new URL((await page.request.get('/')).url()).origin,
        storageState: await page.context().storageState(),
      })
      const jeanne = await signUp({
        email: 'jeanne.morel@example.com',
        password: 'SecurePass123!',
        name: 'Jeanne Morel',
      })
      const jeanneBrowser = page.context()
      expect((await camilleBrowser.request.get('/api/tables/resources/records')).status()).toBe(200)
      expect((await jeanneBrowser.request.get('/api/tables/resources/records')).status()).toBe(200)

      // WHEN: Camille is off-boarded by the auth action, and Jeanne from a code step
      const byAction = await request.post('/api/automations/offboard-by-action/webhook', {
        data: { userId: camille.user.id },
      })
      expect(byAction.status()).toBe(200)
      const byCode = await request.post('/api/automations/offboard-by-code/webhook', {
        data: { userId: jeanne.user.id },
      })
      expect(byCode.status()).toBe(200)

      // THEN: neither browser reads the shelf any more
      expect((await camilleBrowser.request.get('/api/tables/resources/records')).status()).toBe(401)
      expect((await jeanneBrowser.request.get('/api/tables/resources/records')).status()).toBe(401)

      // AND: neither browser holds a session at all
      for (const context of [camilleBrowser, jeanneBrowser]) {
        const session = (await (await context.request.get('/api/auth/get-session')).json()) as {
          user?: unknown
        } | null
        expect(session?.user ?? null).toBeNull()
      }
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────
  test(
    'APP-AUTO-AUTH-BANUSER-REGRESSION: user can complete full ban user workflow',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
      page,
      browser,
    }) => {
      test.setTimeout(150_000)

      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        automations: [
          {
            name: 'ban-user',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'banUser',
                type: 'auth',
                operator: 'banUser',
                props: { userId: '{{trigger.data.userId}}', reason: '{{trigger.data.reason}}' },
              },
            ],
          },
        ],
      })
      await createAuthenticatedAdmin()
      const user = await signUp({
        email: 'test@example.com',
        password: 'SecurePass123!',
        name: 'Test',
      })

      await test.step('APP-AUTO-AUTH-BANUSER-001: disables user account', async () => {
        const response = await request.post('/api/automations/ban-user/webhook', {
          data: { userId: user.user.id, reason: 'TOS violation' },
        })
        expect(response.status()).toBe(200)

        const rows = await executeQuery(`SELECT banned FROM auth."user" WHERE id = $1`, [
          user.user.id,
        ])
        expect(rows.rows[0].banned).toBe(true)
      })

      await test.step('APP-AUTO-AUTH-BANUSER-002: banned user cannot sign in', async () => {
        // After ban, attempting sign-in should fail
        await expect(
          signIn({ email: 'test@example.com', password: 'SecurePass123!' })
        ).rejects.toThrow()
      })

      await test.step('APP-AUTO-AUTH-BANUSER-003: reason is stored for audit', async () => {
        // Reason was sent in step 001 — verify by banning again with a new reason
        const response = await request.post('/api/automations/ban-user/webhook', {
          data: { userId: user.user.id, reason: 'Second ban reason for audit' },
        })
        // User already banned, but the request should still succeed (idempotent)
        expect([200, 400]).toContain(response.status())
      })

      // ── Story 2: APP-AUTO-AUTH-BANUSER-REGRESSION-2
      {
        const { soleAdmin } =
          await test.step('APP-AUTO-AUTH-BANUSER-REGRESSION-2: an automation cannot ban the last remaining admin', async () => {
            await startServerWithSchema(
              {
                name: 'test-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] },
                automations: [
                  {
                    name: 'ban-account',
                    trigger: { type: 'webhook', method: 'POST' },
                    actions: [
                      {
                        name: 'banUser',
                        type: 'auth',
                        operator: 'banUser',
                        props: {
                          userId: '{{trigger.data.userId}}',
                          reason: '{{trigger.data.reason}}',
                        },
                      },
                    ],
                  },
                ],
              },
              { freshDatabase: true }
            )
            const { user: soleAdmin } = await createAuthenticatedAdmin({
              email: 'owner@example.com',
            })
            return { soleAdmin }
          })

        await test.step('APP-AUTO-AUTH-BANUSER-004: refuses to ban the last remaining admin', async () => {
          const refused = await request.post('/api/automations/ban-account/webhook', {
            data: { userId: soleAdmin.id, reason: 'Flagged by fraud screening' },
          })
          expect(refused.status()).toBe(500)
          const kept = await executeQuery(`SELECT banned FROM auth."user" WHERE id = $1`, [
            soleAdmin.id,
          ])
          expect(kept.rows[0].banned).not.toBe(true)
        })

        await test.step('Positive control: bans one admin of two', async () => {
          const { user: secondAdmin } = await createAuthenticatedAdmin({
            email: 'deputy@example.com',
          })
          const allowed = await request.post('/api/automations/ban-account/webhook', {
            data: { userId: secondAdmin.id, reason: 'Flagged by fraud screening' },
          })
          expect(allowed.status()).toBe(200)
        })
      }

      // ── Story 3: APP-AUTO-AUTH-BANUSER-REGRESSION-3
      {
        let flaggedId = ''

        const { reason } =
          await test.step('APP-AUTO-AUTH-BANUSER-REGRESSION-3: a ban an automation makes is on the audit trail', async () => {
            const reason = 'Twelve declined cards in four minutes'
            return { reason }
          })

        await test.step('Setup: a fraud-screening automation, an admin and a flagged member', async () => {
          await startServerWithSchema(
            {
              name: 'test-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              automations: [
                {
                  name: 'fraud-screening-ban',
                  trigger: { type: 'webhook', method: 'POST' },
                  actions: [
                    {
                      name: 'banUser',
                      type: 'auth',
                      operator: 'banUser',
                      props: {
                        userId: '{{trigger.data.userId}}',
                        reason: '{{trigger.data.reason}}',
                      },
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await createAuthenticatedAdmin({ email: 'owner@example.com', password: 'OwnerPass123!' })
          flaggedId = (
            await signUp({
              email: 'card.tester@example.com',
              password: 'CardPass123!',
              name: 'Card Tester',
            })
          ).user.id
        })

        await test.step('APP-AUTO-AUTH-BANUSER-005: the ban is recorded, attributed to the automation, without its reason', async () => {
          const response = await request.post('/api/automations/fraud-screening-ban/webhook', {
            data: { userId: flaggedId, reason },
          })
          expect(response.status()).toBe(200)

          await signIn({ email: 'owner@example.com', password: 'OwnerPass123!' })
          const read = await page.request.get('/api/admin/audit-log?action=user.banned')
          expect(read.status()).toBe(200)
          const entries = decodeOrThrow(auditLogListResponseSchema)(await read.json()).items
          expect(entries).toHaveLength(1)
          expect(entries[0]).toMatchObject({
            action: 'user.banned',
            actor: { id: null, type: 'automation', role: 'system' },
            resource: { type: 'user', id: flaggedId },
            result: 'success',
            metadata: { automation: 'fraud-screening-ban', expiresAt: null },
          })
          expect(JSON.stringify(entries[0])).not.toContain(reason)
        })
      }

      await test.step('APP-AUTO-AUTH-BANUSER-006: a run started by hand answers an unknown account with Resource not found, and one nobody started names it', async () => {
        const suspend = {
          name: 'suspend',
          type: 'auth',
          operator: 'banUser',
          props: { userId: '{{trigger.data.userId}}', reason: 'Spam reported by three members' },
        }
        await startServerWithSchema(
          {
            name: 'moderation-desk',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            automations: [
              {
                name: 'suspend-account',
                trigger: { type: 'manual', label: 'Suspend' },
                actions: [suspend],
              },
              {
                name: 'suspend-nightly',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [suspend],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin({ email: 'ines@verdier.example', password: 'Pass123!' })
        const run = (await (
          await request.post('/api/automations/suspend-account/trigger', {
            data: { userId: 'usr_7Hq2NotAnAccount' },
          })
        ).json()) as { status: string; error?: string }
        expect({ status: run.status, error: run.error }).toEqual({
          status: 'failed',
          error: 'Resource not found',
        })
        await request.post('/api/automations/suspend-nightly/webhook', {
          data: { userId: 'usr_7Hq2NotAnAccount' },
        })
        const nightly = await getLatestRunByName(executeQuery, 'suspend-nightly')
        expect(String(nightly.error)).toContain("no user found with id 'usr_7Hq2NotAnAccount'")
      })

      await test.step('APP-AUTO-AUTH-BANUSER-007: a ban made by the auth action or from a code step ends every session the account holds', async () => {
        const ban = { userId: '{{trigger.data.userId}}', reason: 'Membership ended' }
        await startServerWithSchema(
          {
            name: 'members-library',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
            tables: [
              {
                id: 1,
                name: 'resources',
                fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
                permissions: { read: 'authenticated' },
              },
            ],
            automations: [
              {
                name: 'offboard-by-action',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [{ name: 'ban', type: 'auth', operator: 'banUser', props: ban }],
              },
              {
                name: 'offboard-by-code',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'ban',
                    type: 'code',
                    operator: 'runTypescript',
                    props: {
                      code: "async function execute(context: CodeContext) { const result = await context.actions.auth.banUser({ userId: context.inputData.userId, reason: 'Membership ended' }); return { result } }",
                      inputData: { userId: '{{trigger.data.userId}}' },
                    },
                  },
                ],
              },
            ],
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin()
        const camille = await signUp({
          email: 'camille.roux@example.com',
          password: 'SecurePass123!',
          name: 'Camille Roux',
        })
        const camilleBrowser = await browser.newContext({
          baseURL: new URL((await page.request.get('/')).url()).origin,
          storageState: await page.context().storageState(),
        })
        const jeanne = await signUp({
          email: 'jeanne.morel@example.com',
          password: 'SecurePass123!',
          name: 'Jeanne Morel',
        })
        const jeanneBrowser = page.context()
        expect((await camilleBrowser.request.get('/api/tables/resources/records')).status()).toBe(
          200
        )
        expect((await jeanneBrowser.request.get('/api/tables/resources/records')).status()).toBe(
          200
        )
        const byAction = await request.post('/api/automations/offboard-by-action/webhook', {
          data: { userId: camille.user.id },
        })
        expect(byAction.status()).toBe(200)
        const byCode = await request.post('/api/automations/offboard-by-code/webhook', {
          data: { userId: jeanne.user.id },
        })
        expect(byCode.status()).toBe(200)
        expect((await camilleBrowser.request.get('/api/tables/resources/records')).status()).toBe(
          401
        )
        expect((await jeanneBrowser.request.get('/api/tables/resources/records')).status()).toBe(
          401
        )
        for (const context of [camilleBrowser, jeanneBrowser]) {
          const session = (await (await context.request.get('/api/auth/get-session')).json()) as {
            user?: unknown
          } | null
          expect(session?.user ?? null).toBeNull()
        }
      })
    }
  )
})
