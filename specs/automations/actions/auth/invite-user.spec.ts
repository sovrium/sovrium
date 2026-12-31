/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminInvitationsListResponseSchema } from '@/domain/models/api/admin/invitations/lifecycle'
import { test, expect } from '@/specs/fixtures'
import { respondWithStepOutput } from '@/specs/fixtures/automations'
import type { MailpitEmail, MailpitHelper } from '@/specs/fixtures/email'
import type { APIRequestContext } from '@playwright/test'

/**
 * E2E Tests for Auth Invite User Action
 *
 * User Story: US-AUTOMATIONS-ACTIONS-AUTH-INVITE-USER
 *
 * The step issues the invitation an operator issues from the console
 * (`POST /api/auth/admin/invite-user`), in-process: an account with no
 * password, a single-use link, and the invitation email. These specs observe
 * it the way an operator and an invitee would — the mailbox, the console's
 * pending-invitation list, the accept endpoint, and the step's output.
 */

/** The operator who owns the studio and reads its pending invitations. */
const OWNER = {
  email: 'camille.roux@atelier-nord.example',
  password: 'OwnerPass123!',
  name: 'Camille Roux',
}

/** A coworker who already activated their account. */
const ONBOARDED = {
  email: 'jules.martin@atelier-nord.example',
  password: 'JulesPass123!',
  name: 'Jules Martin',
}

const studioAuth = {
  strategies: [{ type: 'emailAndPassword' as const }],
  roles: [{ name: 'coworker' }],
}

/** A webhook automation inviting whoever the payload names, as a coworker. */
const inviteByWebhook = (
  props: Readonly<Record<string, unknown>> = {},
  name = 'invite-coworker'
) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'POST' as const },
  actions: [
    {
      name: 'invite',
      type: 'auth' as const,
      operator: 'inviteUser' as const,
      props: {
        email: '{{trigger.data.email}}',
        name: '{{trigger.data.name}}',
        role: 'coworker',
        ...props,
      },
    },
    respondWithStepOutput('{{steps.invite}}'),
  ],
})

/** The token the invitation email's link carries. */
const tokenOf = (email: MailpitEmail): string => {
  const token = email.Text.match(/token=([A-Za-z0-9_-]+)/)?.[1]
  expect(token, 'the invitation email carries an accept link with a token').toBeDefined()
  return token!
}

/** Wait for the invitation email addressed to `address`. */
const invitationTo = (mailpit: MailpitHelper, address: string): Promise<MailpitEmail> =>
  mailpit.waitForEmail((m) => m.To.some((to) => to.Address === address))

/** The outstanding invitation for `address`, read as the operator. */
async function pendingInvitationFor(request: APIRequestContext, address: string) {
  const listed = await request.get('/api/admin/invitations')
  expect(listed.status()).toBe(200)
  const { items } = decodeOrThrow(adminInvitationsListResponseSchema)(await listed.json())
  return items.find((item) => item.email === address)
}

test.describe('US-AUTOMATIONS-ACTIONS-AUTH-INVITE-USER: Invite User Action', () => {
  test(
    'APP-AUTO-AUTH-INVITEUSER-001: inviteUser creates a password-less account with the named role, emails a single-use link, and reports the new account',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: a studio whose webhook invites a new coworker
      await startServerWithSchema({
        name: 'atelier-nord',
        auth: studioAuth,
        automations: [inviteByWebhook()],
      })
      await createAuthenticatedAdmin(OWNER)
      const invitee = mailpit.email('lea.dubois')

      // WHEN: the webhook names Léa
      const response = await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: invitee, name: 'Léa Dubois' },
      })

      // THEN: the step reports a fresh invitation for a new account
      expect(response.status()).toBe(200)
      const { output } = (await response.json()) as {
        output: { invitationSent: unknown; alreadyExists: unknown; userId: unknown }
      }
      expect(output.invitationSent).toBe(true)
      expect(output.alreadyExists).toBe(false)
      expect(typeof output.userId).toBe('string')

      // AND: the account exists under that id, with the role the step named
      const rows = await executeQuery(`SELECT id, name, role FROM auth."user" WHERE email = $1`, [
        invitee,
      ])
      expect(rows.rows).toHaveLength(1)
      expect(rows.rows[0].id).toBe(output.userId)
      expect(rows.rows[0].name).toBe('Léa Dubois')
      expect(rows.rows[0].role).toBe('coworker')

      // AND: Léa received the invitation, whose link opens the accept page with a token
      const email = await invitationTo(mailpit, invitee)
      expect(email.Text).toMatch(/\/accept-invitation\?token=[A-Za-z0-9_-]+/)
      tokenOf(email)
    }
  )

  test(
    'APP-AUTO-AUTH-INVITEUSER-002: the invitee chooses a password on the link and signs in with the role the step named; before that the invitation is pending',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signIn,
      signOut,
      mailpit,
    }) => {
      // GIVEN: Léa has been invited by the webhook
      await startServerWithSchema({
        name: 'atelier-nord',
        auth: studioAuth,
        automations: [inviteByWebhook()],
      })
      await createAuthenticatedAdmin(OWNER)
      const invitee = mailpit.email('lea.dubois')
      const sent = await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: invitee, name: 'Léa Dubois' },
      })
      expect(sent.status()).toBe(200)
      const token = tokenOf(await invitationTo(mailpit, invitee))

      // THEN (before accepting): the console lists her invitation as pending, as a coworker
      const pending = await pendingInvitationFor(request, invitee)
      expect(pending).toMatchObject({ role: 'coworker', status: 'pending' })

      // AND: the password she is about to choose does not sign her in yet
      await signOut()
      await expect(signIn({ email: invitee, password: 'LeaChosenPass123!' })).rejects.toThrow(
        /Sign in failed/
      )

      // WHEN: she accepts the invitation with the password she chooses
      const accepted = await request.post('/api/auth/admin/accept-invitation', {
        data: { token, password: 'LeaChosenPass123!' },
      })
      expect(accepted.status()).toBe(200)

      // THEN: she signs in with it, as herself, holding the coworker role
      const session = await signIn({ email: invitee, password: 'LeaChosenPass123!' })
      expect(session.user.email).toBe(invitee)
      expect((session.user as { role?: string }).role).toBe('coworker')

      // AND: the invitation is no longer outstanding
      await signIn({ email: OWNER.email, password: OWNER.password })
      expect(await pendingInvitationFor(request, invitee)).toBeUndefined()
    }
  )

  test(
    'APP-AUTO-AUTH-INVITEUSER-003: by default the address of an account that signs in is skipped — nothing is sent, nothing changes, and the step says so',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: Jules already activated his account as a plain member, and the
      // webhook leaves `ifExists` at its default
      await startServerWithSchema({
        name: 'atelier-nord',
        auth: studioAuth,
        automations: [inviteByWebhook()],
      })
      const jules = { ...ONBOARDED, email: mailpit.email('jules.martin') }
      const { user } = await signUp(jules)
      await createAuthenticatedAdmin(OWNER)
      await signIn({ email: OWNER.email, password: OWNER.password })

      // WHEN: the webhook names Jules
      const response = await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: jules.email, name: 'Someone Else' },
      })

      // THEN: the run succeeds and the step reports an existing account, uninvited
      expect(response.status()).toBe(200)
      const { output } = (await response.json()) as { output: Record<string, unknown> }
      expect(output).toMatchObject({ invitationSent: false, alreadyExists: true, userId: user.id })

      // AND: his account keeps its name and role, and no invitation is pending for him
      const rows = await executeQuery(`SELECT name, role FROM auth."user" WHERE id = $1`, [user.id])
      expect(rows.rows[0]).toEqual({ name: 'Jules Martin', role: 'member' })
      expect(await pendingInvitationFor(request, jules.email)).toBeUndefined()

      // AND (positive control): a new address in the same run sends a mail,
      // so Jules' empty mailbox is not a broken mail transport
      const newcomer = mailpit.email('nora.petit')
      await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: newcomer, name: 'Nora Petit' },
      })
      await invitationTo(mailpit, newcomer)
      const toJules = (await mailpit.getEmails()).filter((m) =>
        m.To.some((to) => to.Address === jules.email)
      )
      expect(toJules).toHaveLength(0)
    }
  )

  test(
    'APP-AUTO-AUTH-INVITEUSER-004: with ifExists fail the address of an account that signs in fails the step, sends nothing and changes nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: a strict webhook, for a flow where a duplicate person is a real error
      await startServerWithSchema({
        name: 'atelier-nord',
        auth: studioAuth,
        automations: [inviteByWebhook({ ifExists: 'fail' })],
      })
      const jules = { ...ONBOARDED, email: mailpit.email('jules.martin') }
      const { user } = await signUp(jules)
      await createAuthenticatedAdmin(OWNER)
      await signIn({ email: OWNER.email, password: OWNER.password })

      // WHEN: the webhook names Jules
      const response = await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: jules.email, name: 'Someone Else' },
      })

      // THEN: the step fails, so the run fails and the caller is told
      expect(response.status()).toBe(500)

      // AND: his account is untouched and no invitation is pending for him
      const rows = await executeQuery(`SELECT name, role FROM auth."user" WHERE id = $1`, [user.id])
      expect(rows.rows[0]).toEqual({ name: 'Jules Martin', role: 'member' })
      expect(await pendingInvitationFor(request, jules.email)).toBeUndefined()

      // AND: Jules can still sign in with his own password
      const session = await signIn({ email: jules.email, password: jules.password })
      expect(session.user.id).toBe(user.id)

      // AND (positive control): the same strict webhook still invites a new address
      await signIn({ email: OWNER.email, password: OWNER.password })
      const newcomer = mailpit.email('nora.petit')
      const fresh = await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: newcomer, name: 'Nora Petit' },
      })
      expect(fresh.status()).toBe(200)
      await invitationTo(mailpit, newcomer)
      const toJules = (await mailpit.getEmails()).filter((m) =>
        m.To.some((to) => to.Address === jules.email)
      )
      expect(toJules).toHaveLength(0)
    }
  )

  test(
    'APP-AUTO-AUTH-INVITEUSER-005: an address whose invitation is still pending is invited again — the earlier link dies, the new one works',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: Léa was invited once and has not accepted
      await startServerWithSchema({
        name: 'atelier-nord',
        auth: studioAuth,
        automations: [inviteByWebhook()],
      })
      await createAuthenticatedAdmin(OWNER)
      const invitee = mailpit.email('lea.dubois')
      const first = await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: invitee, name: 'Léa Dubois' },
      })
      const firstOutput = ((await first.json()) as { output: { userId: string } }).output
      const firstToken = tokenOf(await invitationTo(mailpit, invitee))

      // WHEN: the webhook names her again
      const second = await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: invitee, name: 'Léa Dubois' },
      })

      // THEN: the step re-invites the same account, which already existed
      expect(second.status()).toBe(200)
      const { output } = (await second.json()) as { output: Record<string, unknown> }
      expect(output).toMatchObject({
        invitationSent: true,
        alreadyExists: true,
        userId: firstOutput.userId,
      })

      // AND: a second email arrives, with a different token
      await expect
        .poll(
          async () =>
            (await mailpit.getEmails()).filter((m) => m.To.some((to) => to.Address === invitee))
              .length
        )
        .toBe(2)
      const secondToken = tokenOf(await invitationTo(mailpit, invitee))
      expect(secondToken).not.toBe(firstToken)

      // AND: the first link no longer works, and the second one does
      const stale = await request.post('/api/auth/admin/accept-invitation', {
        data: { token: firstToken, password: 'LeaChosenPass123!' },
      })
      expect([400, 410]).toContain(stale.status())
      const fresh = await request.post('/api/auth/admin/accept-invitation', {
        data: { token: secondToken, password: 'LeaChosenPass123!' },
      })
      expect(fresh.status()).toBe(200)
    }
  )

  test(
    'APP-AUTO-AUTH-INVITEUSER-006: the link lives for expiresIn when it is set, and for auth.invitationTokenExpiry when it is not',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: a studio whose invitations last a day, and two webhooks — one
      // overriding the lifetime to two hours, one leaving it to the app
      await startServerWithSchema({
        name: 'atelier-nord',
        auth: { ...studioAuth, invitationTokenExpiry: '24h' },
        automations: [
          inviteByWebhook({ expiresIn: '2h' }, 'invite-for-the-afternoon'),
          inviteByWebhook({}, 'invite-coworker'),
        ],
      })
      await createAuthenticatedAdmin(OWNER)
      const shortLived = mailpit.email('intern.afternoon')
      const dayLong = mailpit.email('lea.dubois')
      const HOUR = 60 * 60 * 1000
      const TOLERANCE = 2 * 60 * 1000

      // WHEN: each webhook invites one person
      const issuedAt = Date.now()
      await request.post('/api/automations/invite-for-the-afternoon/webhook', {
        data: { email: shortLived, name: 'Sam Afternoon' },
      })
      await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: dayLong, name: 'Léa Dubois' },
      })

      // THEN: the overridden link dies two hours after it was issued...
      const afternoon = await pendingInvitationFor(request, shortLived)
      expect(afternoon).toBeDefined()
      const afternoonLife = Date.parse(afternoon!.expiresAt) - issuedAt
      expect(Math.abs(afternoonLife - 2 * HOUR)).toBeLessThan(TOLERANCE)

      // ...and the other one lives the app's day
      const day = await pendingInvitationFor(request, dayLong)
      expect(day).toBeDefined()
      const dayLife = Date.parse(day!.expiresAt) - issuedAt
      expect(Math.abs(dayLife - 24 * HOUR)).toBeLessThan(TOLERANCE)
    }
  )

  test(
    'APP-AUTO-AUTH-INVITEUSER-007: an invitation a person caused names them as its sender; one a webhook caused names nobody',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, mailpit }) => {
      // GIVEN: a studio where adding a hire invites them, and a webhook that
      // invites with nobody behind it; the email names whoever sent it
      await startServerWithSchema({
        name: 'atelier-nord',
        auth: {
          ...studioAuth,
          emailTemplates: {
            invitation: {
              subject: 'Join Atelier Nord, $name',
              text: '$inviterName invited you to Atelier Nord. Accept here: $url',
            },
          },
        },
        tables: [
          {
            id: 1,
            name: 'hires',
            fields: [
              { id: 1, name: 'email', type: 'email', required: true },
              { id: 2, name: 'first_name', type: 'single-line-text' },
              { id: 3, name: 'last_name', type: 'single-line-text' },
            ],
            permissions: { read: ['admin'], create: ['admin'] },
          },
        ],
        automations: [
          {
            name: 'onboard-hire',
            trigger: { type: 'record', table: 'hires', events: ['create'] },
            actions: [
              {
                name: 'invite',
                type: 'auth',
                operator: 'inviteUser',
                props: {
                  email: '{{trigger.data.record.email}}',
                  name: '{{trigger.data.record.first_name}} {{trigger.data.record.last_name}}',
                  role: 'coworker',
                },
              },
            ],
          },
          inviteByWebhook(),
        ],
      })
      await createAuthenticatedAdmin(OWNER)
      const hire = mailpit.email('lea.dubois')
      const partner = mailpit.email('agency.contact')

      // WHEN: Camille adds Léa as a hire
      const created = await request.post('/api/tables/hires/records', {
        data: { fields: { email: hire, first_name: 'Léa', last_name: 'Dubois' } },
      })
      expect(created.status()).toBe(201)

      // THEN: Léa's invitation is signed by Camille, in the email...
      const email = await invitationTo(mailpit, hire)
      expect(email.Subject).toBe('Join Atelier Nord, Léa Dubois')
      expect(email.Text).toContain('Camille Roux invited you to Atelier Nord')

      // ...and in the console's pending list
      await expect
        .poll(async () => (await pendingInvitationFor(request, hire))?.invitedBy)
        .toBe(OWNER.email)

      // WHEN: the webhook, which no person drives, invites the agency contact
      const sent = await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: partner, name: 'Agency Contact' },
      })
      expect(sent.status()).toBe(200)

      // THEN: that invitation records no sender
      const unsigned = await pendingInvitationFor(request, partner)
      expect(unsigned).toBeDefined()
      expect(unsigned!.invitedBy).toBeNull()
    }
  )

  test(
    'APP-AUTO-AUTH-INVITEUSER-008: a later step reads invitationSent, alreadyExists and userId, so a workflow acts only on people it actually invited',
    { tag: ['@spec', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: an onboarding webhook that logs a welcome pack only for people it
      // really invited, keyed by their new account
      await startServerWithSchema({
        name: 'atelier-nord',
        auth: studioAuth,
        tables: [
          {
            id: 1,
            name: 'welcome_packs',
            fields: [
              { id: 1, name: 'account_id', type: 'single-line-text', required: true },
              { id: 2, name: 'already_existed', type: 'single-line-text' },
            ],
          },
        ],
        automations: [
          {
            name: 'onboard-coworker',
            trigger: { type: 'webhook', method: 'POST' },
            actions: [
              {
                name: 'invite',
                type: 'auth',
                operator: 'inviteUser',
                props: { email: '{{trigger.data.email}}', role: 'coworker' },
              },
              {
                name: 'onlyIfInvited',
                type: 'filter',
                operator: 'continue',
                props: {
                  condition: {
                    conditions: [
                      {
                        field: '{{steps.invite.invitationSent}}',
                        operator: 'equals',
                        value: 'true',
                      },
                    ],
                  },
                  onFalse: 'stop',
                },
              },
              {
                name: 'logWelcomePack',
                type: 'record',
                operator: 'create',
                props: {
                  table: 'welcome_packs',
                  data: {
                    account_id: '{{steps.invite.userId}}',
                    already_existed: '{{steps.invite.alreadyExists}}',
                  },
                },
              },
            ],
          },
        ],
      })
      const jules = { ...ONBOARDED, email: mailpit.email('jules.martin') }
      await signUp(jules)
      await createAuthenticatedAdmin(OWNER)
      const newcomer = mailpit.email('nora.petit')

      // WHEN: the webhook names a newcomer, then Jules, who already signs in
      const forNewcomer = await request.post('/api/automations/onboard-coworker/webhook', {
        data: { email: newcomer },
      })
      const forJules = await request.post('/api/automations/onboard-coworker/webhook', {
        data: { email: jules.email },
      })
      expect(forNewcomer.status()).toBe(200)
      expect(forJules.status()).toBe(200)

      // THEN: exactly one welcome pack exists — the newcomer's, keyed by the
      // account the invitation created, which did not exist before
      const newcomerAccount = await executeQuery(`SELECT id FROM auth."user" WHERE email = $1`, [
        newcomer,
      ])
      const packs = await executeQuery(
        'SELECT account_id, already_existed FROM welcome_packs ORDER BY id'
      )
      expect(packs.rows).toEqual([
        { account_id: newcomerAccount.rows[0].id, already_existed: 'false' },
      ])
    }
  )

  test(
    'APP-AUTO-AUTH-INVITEUSER-009: with no SMTP server the invitation is still issued and its message is written to the server log',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, serverOutput }) => {
      // GIVEN: a studio with no outgoing mail (the fixture wires Mailpit by
      // default, so its absence is forced with an empty SMTP_HOST)
      await startServerWithSchema(
        { name: 'atelier-nord', auth: studioAuth, automations: [inviteByWebhook()] },
        { env: { SMTP_HOST: '' } }
      )
      await createAuthenticatedAdmin(OWNER)
      const invitee = 'lea.dubois@atelier-nord.example'

      // WHEN: the webhook invites Léa
      const response = await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: invitee, name: 'Léa Dubois' },
      })

      // THEN: the run completes and the step says no email left, as the
      // console's endpoint does when mail is off
      expect(response.status()).toBe(200)
      const { output } = (await response.json()) as { output: Record<string, unknown> }
      expect(output['invitationSent']).toBe(false)

      // AND: the invitation exists, waiting for her
      expect(await pendingInvitationFor(request, invitee)).toMatchObject({
        role: 'coworker',
        status: 'pending',
      })

      // AND: the message that could not be mailed is in the server log, addressed to her
      await expect.poll(() => serverOutput()).toContain('SMTP not configured')
      expect(serverOutput()).toContain(invitee)
    }
  )

  test(
    'APP-AUTO-AUTH-INVITEUSER-010: a templated role the app does not know, or a malformed address, fails the step and creates nothing',
    { tag: ['@spec', '@domain:automations'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: a webhook whose role comes from the payload — the shape app
      // validation cannot check, so the step is the only guard
      await startServerWithSchema({
        name: 'atelier-nord',
        auth: studioAuth,
        automations: [inviteByWebhook({ role: '{{trigger.data.role}}' })],
      })
      await createAuthenticatedAdmin(OWNER)

      // AND (positive control): a declared role is invited, so the refusals
      // below are about the input and nothing else
      const welcome = mailpit.email('lea.dubois')
      const ok = await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: welcome, name: 'Léa Dubois', role: 'coworker' },
      })
      expect(ok.status()).toBe(200)

      // WHEN: the payload names a role the app never declared
      const intruder = mailpit.email('mallory')
      const badRole = await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: intruder, name: 'Mallory', role: 'superadmin' },
      })

      // THEN: the step fails, and no account or invitation exists for the address
      expect(badRole.status()).toBe(500)
      const intruderRows = await executeQuery(
        `SELECT COUNT(*)::int AS c FROM auth."user" WHERE email = $1`,
        [intruder]
      )
      expect(intruderRows.rows[0].c).toBe(0)
      expect(await pendingInvitationFor(request, intruder)).toBeUndefined()

      // WHEN: the payload carries an address that is not one
      const badAddress = await request.post('/api/automations/invite-coworker/webhook', {
        data: { email: 'lea.dubois-at-atelier-nord', name: 'Typo', role: 'coworker' },
      })

      // THEN: the step fails and no account is created for it
      expect(badAddress.status()).toBe(500)
      const typoRows = await executeQuery(
        `SELECT COUNT(*)::int AS c FROM auth."user" WHERE email = $1`,
        ['lea.dubois-at-atelier-nord']
      )
      expect(typoRows.rows[0].c).toBe(0)
    }
  )

  test(
    'APP-AUTO-AUTH-INVITEUSER-011: a literal role the app does not know is refused when the app is validated, naming the automation and the role',
    { tag: ['@spec', '@domain:automations'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an automation that invites as `superadmin`, a role this studio
      // never declared — a typo that would otherwise surface on the first hire
      const app = {
        name: 'atelier-nord',
        auth: studioAuth,
        automations: [inviteByWebhook({ role: 'superadmin' }, 'onboard-hire')],
      }

      // WHEN: the app is started
      const refusal = await startServerWithSchema(app).then(
        () => undefined,
        (error: unknown) => String(error)
      )

      // THEN: it is refused, and the refusal names the automation and the role
      expect(refusal).toBeDefined()
      expect(refusal).toContain('onboard-hire')
      expect(refusal).toContain('superadmin')

      // AND (positive control): the same automation inviting as a declared role
      // starts, so the refusal is about the role and nothing else
      await startServerWithSchema({
        ...app,
        automations: [inviteByWebhook({ role: 'coworker' }, 'onboard-hire')],
      })
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE test walking every criterion above: one studio app for 001-008 and 010,
  // then a mail-less boot for 009 and a refused boot for 011
  // ============================================================================

  test(
    'APP-AUTO-AUTH-INVITEUSER-REGRESSION: an automation invites a person who then activates their account, skips or refuses an existing one, re-invites a pending one, honours the link lifetime and records who sent it',
    { tag: ['@regression', '@domain:automations'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      signUp,
      signIn,
      signOut,
      executeQuery,
      mailpit,
      serverOutput,
    }) => {
      const HOUR = 60 * 60 * 1000
      const TOLERANCE = 2 * 60 * 1000
      const jules = { ...ONBOARDED, email: mailpit.email('jules.martin') }

      // GIVEN: one studio carrying every automation the criteria exercise
      const { julesId } =
        await test.step('Setup: start the studio with every invitation automation', async () => {
          await startServerWithSchema({
            name: 'atelier-nord',
            auth: {
              ...studioAuth,
              invitationTokenExpiry: '24h',
              emailTemplates: {
                invitation: {
                  subject: 'Join Atelier Nord, $name',
                  text: '$inviterName invited you to Atelier Nord. Accept here: $url',
                },
              },
            },
            tables: [
              {
                id: 1,
                name: 'hires',
                fields: [
                  { id: 1, name: 'email', type: 'email', required: true },
                  { id: 2, name: 'first_name', type: 'single-line-text' },
                  { id: 3, name: 'last_name', type: 'single-line-text' },
                ],
                permissions: { read: ['admin'], create: ['admin'] },
              },
              {
                id: 2,
                name: 'welcome_packs',
                fields: [
                  { id: 1, name: 'account_id', type: 'single-line-text', required: true },
                  { id: 2, name: 'already_existed', type: 'single-line-text' },
                ],
              },
            ],
            automations: [
              inviteByWebhook(),
              inviteByWebhook({ ifExists: 'fail' }, 'invite-strict'),
              inviteByWebhook({ expiresIn: '2h' }, 'invite-for-the-afternoon'),
              inviteByWebhook({ role: '{{trigger.data.role}}' }, 'invite-as-role'),
              {
                name: 'onboard-hire',
                trigger: { type: 'record', table: 'hires', events: ['create'] },
                actions: [
                  {
                    name: 'invite',
                    type: 'auth',
                    operator: 'inviteUser',
                    props: {
                      email: '{{trigger.data.record.email}}',
                      name: '{{trigger.data.record.first_name}} {{trigger.data.record.last_name}}',
                      role: 'coworker',
                    },
                  },
                ],
              },
              {
                name: 'onboard-coworker',
                trigger: { type: 'webhook', method: 'POST' },
                actions: [
                  {
                    name: 'invite',
                    type: 'auth',
                    operator: 'inviteUser',
                    props: { email: '{{trigger.data.email}}', role: 'coworker' },
                  },
                  {
                    name: 'onlyIfInvited',
                    type: 'filter',
                    operator: 'continue',
                    props: {
                      condition: {
                        conditions: [
                          {
                            field: '{{steps.invite.invitationSent}}',
                            operator: 'equals',
                            value: 'true',
                          },
                        ],
                      },
                      onFalse: 'stop',
                    },
                  },
                  {
                    name: 'logWelcomePack',
                    type: 'record',
                    operator: 'create',
                    props: {
                      table: 'welcome_packs',
                      data: {
                        account_id: '{{steps.invite.userId}}',
                        already_existed: '{{steps.invite.alreadyExists}}',
                      },
                    },
                  },
                ],
              },
            ],
          })
          const { user } = await signUp(jules)
          await createAuthenticatedAdmin(OWNER)
          await signIn({ email: OWNER.email, password: OWNER.password })
          return { julesId: user.id }
        })

      const { leaUserId, leaToken } =
        await test.step('APP-AUTO-AUTH-INVITEUSER-001: invite a new coworker, who receives a single-use link', async () => {
          const invitee = mailpit.email('lea.dubois')
          const response = await request.post('/api/automations/invite-coworker/webhook', {
            data: { email: invitee, name: 'Léa Dubois' },
          })
          expect(response.status()).toBe(200)
          const { output } = (await response.json()) as {
            output: { invitationSent: unknown; alreadyExists: unknown; userId: string }
          }
          expect(output.invitationSent).toBe(true)
          expect(output.alreadyExists).toBe(false)
          const rows = await executeQuery(`SELECT id, role FROM auth."user" WHERE email = $1`, [
            invitee,
          ])
          expect(rows.rows[0]).toEqual({ id: output.userId, role: 'coworker' })
          const email = await invitationTo(mailpit, invitee)
          expect(email.Text).toMatch(/\/accept-invitation\?token=[A-Za-z0-9_-]+/)
          return { leaUserId: output.userId, leaToken: tokenOf(email) }
        })

      const { reissuedToken } =
        await test.step('APP-AUTO-AUTH-INVITEUSER-005: re-invite a pending address; the earlier link dies', async () => {
          const invitee = mailpit.email('lea.dubois')
          const second = await request.post('/api/automations/invite-coworker/webhook', {
            data: { email: invitee, name: 'Léa Dubois' },
          })
          expect(second.status()).toBe(200)
          const { output } = (await second.json()) as { output: Record<string, unknown> }
          expect(output).toMatchObject({
            invitationSent: true,
            alreadyExists: true,
            userId: leaUserId,
          })
          await expect
            .poll(
              async () =>
                (await mailpit.getEmails()).filter((m) => m.To.some((to) => to.Address === invitee))
                  .length
            )
            .toBe(2)
          const token = tokenOf(await invitationTo(mailpit, invitee))
          expect(token).not.toBe(leaToken)
          const stale = await request.post('/api/auth/admin/accept-invitation', {
            data: { token: leaToken, password: 'LeaChosenPass123!' },
          })
          expect([400, 410]).toContain(stale.status())
          return { reissuedToken: token }
        })

      await test.step('APP-AUTO-AUTH-INVITEUSER-002: the invitee accepts and signs in with the named role', async () => {
        const invitee = mailpit.email('lea.dubois')
        expect(await pendingInvitationFor(request, invitee)).toMatchObject({
          role: 'coworker',
          status: 'pending',
        })
        await signOut()
        await expect(signIn({ email: invitee, password: 'LeaChosenPass123!' })).rejects.toThrow(
          /Sign in failed/
        )
        const accepted = await request.post('/api/auth/admin/accept-invitation', {
          data: { token: reissuedToken, password: 'LeaChosenPass123!' },
        })
        expect(accepted.status()).toBe(200)
        const session = await signIn({ email: invitee, password: 'LeaChosenPass123!' })
        expect((session.user as { role?: string }).role).toBe('coworker')
        await signIn({ email: OWNER.email, password: OWNER.password })
        expect(await pendingInvitationFor(request, invitee)).toBeUndefined()
      })

      await test.step('APP-AUTO-AUTH-INVITEUSER-003: skip an account that signs in by default', async () => {
        const response = await request.post('/api/automations/invite-coworker/webhook', {
          data: { email: jules.email, name: 'Someone Else' },
        })
        expect(response.status()).toBe(200)
        const { output } = (await response.json()) as { output: Record<string, unknown> }
        expect(output).toMatchObject({
          invitationSent: false,
          alreadyExists: true,
          userId: julesId,
        })
        const rows = await executeQuery(`SELECT name, role FROM auth."user" WHERE id = $1`, [
          julesId,
        ])
        expect(rows.rows[0]).toEqual({ name: 'Jules Martin', role: 'member' })
      })

      await test.step('APP-AUTO-AUTH-INVITEUSER-004: fail the step on an account that signs in with ifExists fail', async () => {
        const response = await request.post('/api/automations/invite-strict/webhook', {
          data: { email: jules.email, name: 'Someone Else' },
        })
        expect(response.status()).toBe(500)
        expect(await pendingInvitationFor(request, jules.email)).toBeUndefined()
        // Jules received nothing from either run, while Léa's two mails arrived
        const toJules = (await mailpit.getEmails()).filter((m) =>
          m.To.some((to) => to.Address === jules.email)
        )
        expect(toJules).toHaveLength(0)
      })

      await test.step('APP-AUTO-AUTH-INVITEUSER-006: the link lives for expiresIn, else for invitationTokenExpiry', async () => {
        const shortLived = mailpit.email('intern.afternoon')
        const dayLong = mailpit.email('nora.petit')
        const issuedAt = Date.now()
        await request.post('/api/automations/invite-for-the-afternoon/webhook', {
          data: { email: shortLived, name: 'Sam Afternoon' },
        })
        await request.post('/api/automations/invite-coworker/webhook', {
          data: { email: dayLong, name: 'Nora Petit' },
        })
        const afternoon = await pendingInvitationFor(request, shortLived)
        expect(Math.abs(Date.parse(afternoon!.expiresAt) - issuedAt - 2 * HOUR)).toBeLessThan(
          TOLERANCE
        )
        const day = await pendingInvitationFor(request, dayLong)
        expect(Math.abs(Date.parse(day!.expiresAt) - issuedAt - 24 * HOUR)).toBeLessThan(TOLERANCE)
        // A webhook run has nobody behind it, so it records no sender (007)
        expect(day!.invitedBy).toBeNull()
      })

      await test.step('APP-AUTO-AUTH-INVITEUSER-007: an invitation a person caused names them as its sender', async () => {
        const hire = mailpit.email('hire.bernard')
        const created = await request.post('/api/tables/hires/records', {
          data: { fields: { email: hire, first_name: 'Paul', last_name: 'Bernard' } },
        })
        expect(created.status()).toBe(201)
        const email = await invitationTo(mailpit, hire)
        expect(email.Subject).toBe('Join Atelier Nord, Paul Bernard')
        expect(email.Text).toContain('Camille Roux invited you to Atelier Nord')
        await expect
          .poll(async () => (await pendingInvitationFor(request, hire))?.invitedBy)
          .toBe(OWNER.email)
      })

      await test.step('APP-AUTO-AUTH-INVITEUSER-008: a later step acts only on people it actually invited', async () => {
        const newcomer = mailpit.email('ines.garnier')
        const forNewcomer = await request.post('/api/automations/onboard-coworker/webhook', {
          data: { email: newcomer },
        })
        const forJules = await request.post('/api/automations/onboard-coworker/webhook', {
          data: { email: jules.email },
        })
        expect(forNewcomer.status()).toBe(200)
        expect(forJules.status()).toBe(200)
        const account = await executeQuery(`SELECT id FROM auth."user" WHERE email = $1`, [
          newcomer,
        ])
        const packs = await executeQuery(
          'SELECT account_id, already_existed FROM welcome_packs ORDER BY id'
        )
        expect(packs.rows).toEqual([{ account_id: account.rows[0].id, already_existed: 'false' }])
      })

      await test.step('APP-AUTO-AUTH-INVITEUSER-010: an unknown templated role or a malformed address creates nothing', async () => {
        const intruder = mailpit.email('mallory')
        const badRole = await request.post('/api/automations/invite-as-role/webhook', {
          data: { email: intruder, name: 'Mallory', role: 'superadmin' },
        })
        expect(badRole.status()).toBe(500)
        const intruderRows = await executeQuery(
          `SELECT COUNT(*)::int AS c FROM auth."user" WHERE email = $1`,
          [intruder]
        )
        expect(intruderRows.rows[0].c).toBe(0)
        const badAddress = await request.post('/api/automations/invite-as-role/webhook', {
          data: { email: 'lea.dubois-at-atelier-nord', name: 'Typo', role: 'coworker' },
        })
        expect(badAddress.status()).toBe(500)
      })

      await test.step('APP-AUTO-AUTH-INVITEUSER-009: with no SMTP server the invitation is issued and logged', async () => {
        await startServerWithSchema(
          { name: 'atelier-nord', auth: studioAuth, automations: [inviteByWebhook()] },
          { env: { SMTP_HOST: '' }, freshDatabase: true }
        )
        await createAuthenticatedAdmin(OWNER)
        const invitee = 'lea.dubois@atelier-nord.example'
        const response = await request.post('/api/automations/invite-coworker/webhook', {
          data: { email: invitee, name: 'Léa Dubois' },
        })
        expect(response.status()).toBe(200)
        const { output } = (await response.json()) as { output: Record<string, unknown> }
        expect(output['invitationSent']).toBe(false)
        expect(await pendingInvitationFor(request, invitee)).toMatchObject({ status: 'pending' })
        await expect.poll(() => serverOutput()).toContain('SMTP not configured')
        expect(serverOutput()).toContain(invitee)
      })

      await test.step('APP-AUTO-AUTH-INVITEUSER-011: a literal unknown role is refused when the app is validated', async () => {
        const refusal = await startServerWithSchema(
          {
            name: 'atelier-nord',
            auth: studioAuth,
            automations: [inviteByWebhook({ role: 'superadmin' }, 'onboard-hire')],
          },
          { freshDatabase: true }
        ).then(
          () => undefined,
          (error: unknown) => String(error)
        )
        expect(refusal).toContain('onboard-hire')
        expect(refusal).toContain('superadmin')
      })
    }
  )
})
