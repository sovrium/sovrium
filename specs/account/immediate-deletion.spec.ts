/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { extractUrlFromEmail, type MailpitHelper } from '@/specs/fixtures/email'
import type { APIRequestContext } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for immediate, email-confirmed account deletion
 *
 * Source: docs/user-stories/as-developer/account/immediate-deletion.md
 * Schema: src/domain/models/app/auth/auth.ts (`auth.immediateAccountDeletion`)
 *
 * A signed-in user asks `POST /api/auth/delete-user`; a single-use link to
 * `/api/auth/delete-user/callback` is mailed to the account's own address;
 * following it while signed in as that account runs the SAME hard erasure as
 * the scheduled purge (`POST /api/account/delete` + the sweep), at once.
 *
 * The erasure is told apart from Better Auth's own, shallower deletion (which
 * removes only `auth.user`, `auth.session` and `auth.account`) by what only the
 * purge touches: an authored app record, and the `account.deletion.purged`
 * audit entry carrying `metadata.erasedEmail`.
 *
 * Every "nothing was mailed" assertion follows a positive control: a password
 * reset for the same address is requested and waited for, which proves the
 * mailer delivered to that mailbox before the absence is read.
 *
 * -008, -009 and -010 pin the answers of a door that is closed, or knocked on by nobody signed in.
 */

const BASE_AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const

const DELETION_LINK = /delete-user\/callback/

/**
 * Mailpit's list API carries subjects, not bodies, so a mail is recognised as
 * the deletion confirmation by its subject, and its body is read once it is
 * fetched in full. The default subject and every template here say "deletion".
 * The app names here say "delete", and a password-reset subject carries the app
 * name, so the word is matched whole.
 */
const DELETION_SUBJECT = /deletion/i

/**
 * Wait for the deletion-confirmation mail sent to `address` and return the
 * link's path + query, so it is followed on the test server's own origin
 * (the session cookie is scoped to it).
 */
async function expectDeletionLinkMailedTo(
  mailpit: MailpitHelper,
  address: string
): Promise<string> {
  const email = await mailpit.waitForEmail(
    (e) => e.To[0]?.Address === address && DELETION_SUBJECT.test(e.Subject)
  )
  const href = extractUrlFromEmail(email.HTML, DELETION_LINK)
  expect(href).not.toBeNull()
  const link = new URL((href ?? '').replaceAll('&amp;', '&'))
  expect(link.searchParams.get('token')).toBeTruthy()
  return `${link.pathname}${link.search}`
}

/**
 * Assert that no deletion link reached `address`, after a password-reset mail
 * to the same address has arrived (the positive control).
 */
async function expectNoDeletionLinkMailedTo(
  mailpit: MailpitHelper,
  request: APIRequestContext,
  address: string
): Promise<void> {
  const reset = await request.post('/api/auth/request-password-reset', {
    data: { email: address, redirectTo: '/reset-password' },
  })
  expect(reset.status()).toBe(200)
  await mailpit.waitForEmail((e) => e.To[0]?.Address === address && /reset/i.test(e.Subject))
  const emails = await mailpit.getEmails()
  const deletionMails = emails.filter(
    (e) => e.To.some((to) => to.Address === address) && DELETION_SUBJECT.test(e.Subject)
  )
  expect(deletionMails).toHaveLength(0)
}

test.describe('US-ACCOUNT-IMMEDIATE-DELETION: immediate, email-confirmed account deletion', () => {
  // ============================================================================
  // @spec tests
  // ============================================================================

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-001: a deletion request mails a confirmation link to the account and changes nothing yet',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, mailpit }) => {
      // GIVEN: An app with email sign-in and no deletion setting (the default)
      await startServerWithSchema({ name: 'immediate-delete-request-app', auth: BASE_AUTH })
      const address = mailpit.email('ines.request')
      const { user } = await createAuthenticatedUser({
        email: address,
        password: 'InesPassword123!',
        name: 'Inès Moreau',
      })

      // WHEN: The signed-in user asks to delete her account
      const response = await request.post('/api/auth/delete-user', {
        data: { callbackURL: '/goodbye' },
      })

      // THEN: The request is accepted and says a confirmation mail went out
      expect(response.status()).toBe(200)
      expect(await response.json()).toEqual({
        success: true,
        message: 'Verification email sent',
      })

      // THEN: A mail to her own address carries a single-use deletion link
      await expectDeletionLinkMailedTo(mailpit, address)

      // THEN: Nothing is erased until the link is followed — the account row
      // stands and her session still reads her
      const users = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [user.id])
      expect(users.rows).toHaveLength(1)
      const session = await request.get('/api/auth/get-session')
      expect(session.status()).toBe(200)
      expect((await session.json())?.user?.id).toBe(user.id)
    }
  )

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-002: following the link erases the account with the same sweep as the scheduled purge and lands on the callback URL',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, mailpit }) => {
      // GIVEN: An app whose table records who authored each row, and a user
      // who authored one project
      await startServerWithSchema({
        name: 'immediate-delete-erasure-app',
        auth: BASE_AUTH,
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'created_by', type: 'created-by' },
            ],
          },
        ],
      })
      const address = mailpit.email('karim.erasure')
      const { user } = await createAuthenticatedUser({
        email: address,
        password: 'KarimPassword123!',
        name: 'Karim Benali',
      })
      const created = await request.post('/api/tables/1/records', {
        data: { fields: { title: 'Warehouse relocation' } },
      })
      expect(created.status()).toBe(201)

      // GIVEN: He asked to delete his account and received the link
      const asked = await request.post('/api/auth/delete-user', {
        data: { callbackURL: '/goodbye' },
      })
      expect(asked.status()).toBe(200)
      const link = await expectDeletionLinkMailedTo(mailpit, address)

      // WHEN: He follows the link in the browser he is signed in with
      const confirmed = await request.get(link, { maxRedirects: 0 })

      // THEN: He is sent to the callback URL
      expect(confirmed.status()).toBe(302)
      expect(confirmed.headers()['location']).toBe('/goodbye')

      // THEN: His identity, sessions and credentials are physically gone
      const users = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [user.id])
      expect(users.rows).toHaveLength(0)
      const sessions = await executeQuery('SELECT id FROM auth.session WHERE user_id = $1', [
        user.id,
      ])
      expect(sessions.rows).toHaveLength(0)
      const accounts = await executeQuery('SELECT id FROM auth.account WHERE user_id = $1', [
        user.id,
      ])
      expect(accounts.rows).toHaveLength(0)

      // THEN: The record he authored is physically gone too — only the purge
      // sweeps app tables, Better Auth's own deletion does not
      const records = await executeQuery(`SELECT id FROM projects WHERE title = $1`, [
        'Warehouse relocation',
      ])
      expect(records.rows).toHaveLength(0)

      // THEN: The erasure is proven on the audit trail exactly as the scheduled
      // purge proves it
      const purged = await executeQuery(
        `SELECT actor_id, metadata FROM system.audit_log
         WHERE action = $1 AND metadata->>'erasedEmail' = $2`,
        ['account.deletion.purged', address]
      )
      expect(purged.rows).toHaveLength(1)
      expect(purged.rows[0].actor_id).toBeNull()
      expect(purged.rows[0].metadata.erasedUserId).toBe(user.id)
    }
  )

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-003: after the erasure the credentials no longer sign in and the browser holds no session',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, mailpit }) => {
      // GIVEN: A user who asked to delete her account and received the link
      await startServerWithSchema({ name: 'immediate-delete-signin-app', auth: BASE_AUTH })
      const address = mailpit.email('lea.signin')
      await createAuthenticatedUser({
        email: address,
        password: 'LeaPassword123!',
        name: 'Léa Fontaine',
      })
      const asked = await request.post('/api/auth/delete-user', { data: {} })
      expect(asked.status()).toBe(200)
      const link = await expectDeletionLinkMailedTo(mailpit, address)

      // WHEN: She follows the link
      const confirmed = await request.get(link, { maxRedirects: 0 })
      expect(confirmed.status()).toBe(302)

      // THEN: The browser that followed it reads no session any more
      const session = await request.get('/api/auth/get-session')
      expect(await session.json()).toBeNull()

      // THEN: Her old credentials are refused
      const signIn = await request.post('/api/auth/sign-in/email', {
        data: { email: address, password: 'LeaPassword123!' },
      })
      expect(signIn.status()).toBe(401)
    }
  )

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-004: a request that stands writes an account.deletion.requested entry, which stays on the trail without the address after the erasure',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, mailpit }) => {
      // GIVEN: A signed-in user
      await startServerWithSchema({ name: 'immediate-delete-audit-app', auth: BASE_AUTH })
      const address = mailpit.email('tomas.audit')
      const { user } = await createAuthenticatedUser({
        email: address,
        password: 'TomasPassword123!',
        name: 'Tomás Ruiz',
      })

      // WHEN: He asks to delete his account
      const asked = await request.post('/api/auth/delete-user', { data: {} })
      expect(asked.status()).toBe(200)

      // THEN: The request is on the trail, with him as its actor and subject
      const requested = await executeQuery(
        `SELECT id, actor_id, actor_email, resource_id FROM system.audit_log WHERE action = $1 AND resource_id = $2`,
        ['account.deletion.requested', user.id]
      )
      expect(requested.rows).toHaveLength(1)
      expect(requested.rows[0].actor_id).toBe(user.id)
      expect(requested.rows[0].actor_email).toBe(address)

      // WHEN: He follows the link
      const link = await expectDeletionLinkMailedTo(mailpit, address)
      const confirmed = await request.get(link, { maxRedirects: 0 })
      expect(confirmed.status()).toBe(302)

      // THEN: The entry stays, but no longer names him by id or address
      const after = await executeQuery(
        `SELECT actor_id, actor_email FROM system.audit_log WHERE id = $1`,
        [requested.rows[0].id]
      )
      expect(after.rows).toHaveLength(1)
      expect(after.rows[0].actor_id).toBeNull()
      expect(after.rows[0].actor_email).toBeNull()
    }
  )

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-005: the last admin who can sign in is refused with 409, and nothing is mailed, stored or ended',
    { tag: ['@spec', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: An app with one member and a single admin, signed in
      await startServerWithSchema({ name: 'immediate-delete-last-admin-app', auth: BASE_AUTH })
      await createAuthenticatedMember({
        email: mailpit.email('member.stays'),
        password: 'MemberPassword123!',
        name: 'Camille Durand',
      })
      const address = mailpit.email('sole.admin')
      const { user: admin } = await createAuthenticatedAdmin({
        email: address,
        password: 'AdminPassword123!',
        name: 'Nadia Ferreira',
      })

      // WHEN: The only admin asks to delete her account
      const response = await request.post('/api/auth/delete-user', { data: {} })

      // THEN: She is refused with the last-admin rail's own answer
      expect(response.status()).toBe(409)
      expect((await response.json()).message).toBe(
        "Cannot remove the last remaining admin. Promote another user to 'admin' first."
      )

      // THEN: No deletion token was stored
      const tokens = await executeQuery(
        `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
        [admin.id]
      )
      expect(tokens.rows).toHaveLength(0)

      // THEN: Her account and session stand
      const users = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [admin.id])
      expect(users.rows).toHaveLength(1)
      const session = await request.get('/api/auth/get-session')
      expect((await session.json())?.user?.id).toBe(admin.id)

      // THEN: No deletion link reached her
      await expectNoDeletionLinkMailedTo(mailpit, request, address)
    }
  )

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-006: a link followed after the other admins were demoted is refused with 409 and erases nothing',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery, mailpit }) => {
      // GIVEN: Two admins; the second one is signed in
      await startServerWithSchema({ name: 'immediate-delete-rail-at-link-app', auth: BASE_AUTH })
      const { user: colleague } = await createAuthenticatedAdmin({
        email: mailpit.email('colleague.admin'),
        password: 'ColleaguePass123!',
        name: 'Olivier Martin',
      })
      const address = mailpit.email('departing.admin')
      const { user: departing } = await createAuthenticatedAdmin({
        email: address,
        password: 'DepartingPass123!',
        name: 'Sophie Laurent',
      })

      // GIVEN: While another admin remains she asks to delete her account, and
      // the link is mailed
      const asked = await request.post('/api/auth/delete-user', { data: {} })
      expect(asked.status()).toBe(200)
      const link = await expectDeletionLinkMailedTo(mailpit, address)

      // GIVEN: She then demotes her colleague, leaving herself the only admin
      const demoted = await request.post('/api/auth/admin/set-role', {
        data: { userId: colleague.id, role: 'member' },
      })
      expect(demoted.status()).toBe(200)

      // WHEN: She follows the link
      const confirmed = await request.get(link, { maxRedirects: 0 })

      // THEN: The confirmation is refused by the same rail
      expect(confirmed.status()).toBe(409)

      // THEN: Her account, her admin role and her session stand
      const users = await executeQuery('SELECT role FROM auth.user WHERE id = $1', [departing.id])
      expect(users.rows).toHaveLength(1)
      expect(users.rows[0].role).toBe('admin')
      const session = await request.get('/api/auth/get-session')
      expect((await session.json())?.user?.id).toBe(departing.id)
    }
  )

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-007: a wrong password is refused with 400, and nothing is mailed, stored or ended',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, mailpit }) => {
      // GIVEN: A signed-in user
      await startServerWithSchema({ name: 'immediate-delete-bad-password-app', auth: BASE_AUTH })
      const address = mailpit.email('hugo.password')
      const { user } = await createAuthenticatedUser({
        email: address,
        password: 'HugoPassword123!',
        name: 'Hugo Petit',
      })

      // WHEN: Someone on his session asks to delete the account with a wrong password
      const response = await request.post('/api/auth/delete-user', {
        data: { password: 'NotHisPassword999!' },
      })

      // THEN: The request is refused
      expect(response.status()).toBe(400)

      // THEN: No deletion token was stored and his session stands
      const tokens = await executeQuery(
        `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
        [user.id]
      )
      expect(tokens.rows).toHaveLength(0)
      const session = await request.get('/api/auth/get-session')
      expect((await session.json())?.user?.id).toBe(user.id)

      // THEN: Nothing was written to the audit trail for it
      const requested = await executeQuery(
        `SELECT id FROM system.audit_log WHERE action = $1 AND resource_id = $2`,
        ['account.deletion.requested', user.id]
      )
      expect(requested.rows).toHaveLength(0)

      // THEN: No deletion link reached him (control: the prerequisite that the
      // same password answers 200 is -001's; here we read the mailbox)
      await expectNoDeletionLinkMailedTo(mailpit, request, address)
    }
  )

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-008: with immediateAccountDeletion false the door answers 404 as if it did not exist, and mails nothing',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, mailpit }) => {
      // GIVEN: An app that closes the immediate door
      await startServerWithSchema({
        name: 'immediate-delete-closed-app',
        auth: { ...BASE_AUTH, immediateAccountDeletion: false },
      })
      const address = mailpit.email('closed.door')
      const { user } = await createAuthenticatedUser({
        email: address,
        password: 'ClosedPassword123!',
        name: 'Julien Roux',
      })

      // WHEN: The user asks to delete the account, and tries a made-up link
      const asked = await request.post('/api/auth/delete-user', { data: {} })
      const callback = await request.get(
        '/api/auth/delete-user/callback?token=abcdefghijklmnopqrstuvwxyz012345',
        { maxRedirects: 0 }
      )

      // THEN: Both answer 404
      expect(asked.status()).toBe(404)
      expect(callback.status()).toBe(404)

      // THEN: No token was stored, the account stands, and the scheduled door is
      // still open to it
      const tokens = await executeQuery(
        `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
        [user.id]
      )
      expect(tokens.rows).toHaveLength(0)
      const users = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [user.id])
      expect(users.rows).toHaveLength(1)

      // THEN: No deletion link reached the user
      await expectNoDeletionLinkMailedTo(mailpit, request, address)
    }
  )

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-009: with no email transport the door answers 404 and stores nothing',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: An app on an instance with no SMTP server configured (the
      // fixture wires Mailpit by default, so its absence is explicit)
      await startServerWithSchema(
        { name: 'immediate-delete-no-mail-app', auth: BASE_AUTH },
        { env: { SMTP_HOST: '' } }
      )
      const { user } = await createAuthenticatedUser({
        email: 'no-mail-user@example.com',
        password: 'NoMailPassword123!',
        name: 'Aline Mercier',
      })

      // WHEN: The user asks to delete the account
      const asked = await request.post('/api/auth/delete-user', { data: {} })

      // THEN: The door answers as if it did not exist
      expect(asked.status()).toBe(404)

      // THEN: No token was stored and the account and session stand
      const tokens = await executeQuery(
        `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
        [user.id]
      )
      expect(tokens.rows).toHaveLength(0)
      const session = await request.get('/api/auth/get-session')
      expect((await session.json())?.user?.id).toBe(user.id)
    }
  )

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-010: an anonymous deletion request is refused with 401',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema }) => {
      // GIVEN: An app with the door open by default, and no session
      await startServerWithSchema({ name: 'immediate-delete-anonymous-app', auth: BASE_AUTH })

      // WHEN: An anonymous client asks to delete "the" account
      const response = await request.post('/api/auth/delete-user', { data: {} })

      // THEN: It is refused before anything else is decided
      expect(response.status()).toBe(401)
    }
  )

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-011: a link followed by another signed-in account is refused with 404 and erases no one',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, mailpit }) => {
      // GIVEN: A user who asked to delete her account and received the link
      await startServerWithSchema({ name: 'immediate-delete-wrong-owner-app', auth: BASE_AUTH })
      const ownerAddress = mailpit.email('owner.link')
      const { user: owner } = await createAuthenticatedUser({
        email: ownerAddress,
        password: 'OwnerPassword123!',
        name: 'Manon Girard',
      })
      const asked = await request.post('/api/auth/delete-user', { data: {} })
      expect(asked.status()).toBe(200)
      const link = await expectDeletionLinkMailedTo(mailpit, ownerAddress)

      // GIVEN: Somebody else is now signed in on this client
      const { user: other } = await createAuthenticatedUser({
        email: mailpit.email('other.account'),
        password: 'OtherPassword123!',
        name: 'Bastien Lefèvre',
      })

      // WHEN: That other account follows the owner's link
      const confirmed = await request.get(link, { maxRedirects: 0 })

      // THEN: The link is refused without saying whose it was
      expect(confirmed.status()).toBe(404)

      // THEN: Neither account is erased
      const users = await executeQuery('SELECT id FROM auth.user WHERE id IN ($1, $2)', [
        owner.id,
        other.id,
      ])
      expect(users.rows).toHaveLength(2)
    }
  )

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-012: every outstanding deletion link goes with the account it was mailed for',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery, mailpit }) => {
      // GIVEN: A user who asked twice, so two links are outstanding
      await startServerWithSchema({ name: 'immediate-delete-two-links-app', auth: BASE_AUTH })
      const address = mailpit.email('twice.asked')
      const { user } = await createAuthenticatedUser({
        email: address,
        password: 'TwicePassword123!',
        name: 'Yasmine Haddad',
      })
      expect((await request.post('/api/auth/delete-user', { data: {} })).status()).toBe(200)
      expect((await request.post('/api/auth/delete-user', { data: {} })).status()).toBe(200)
      const before = await executeQuery(
        `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
        [user.id]
      )
      expect(before.rows).toHaveLength(2)

      // WHEN: She follows one of them
      const link = await expectDeletionLinkMailedTo(mailpit, address)
      const confirmed = await request.get(link, { maxRedirects: 0 })
      expect(confirmed.status()).toBe(302)

      // THEN: No deletion token holding her id survives the erasure
      const after = await executeQuery(
        `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
        [user.id]
      )
      expect(after.rows).toHaveLength(0)
    }
  )

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-013: the scheduled door refuses the last admin with 409 and schedules nothing',
    { tag: ['@spec', '@domain:api'] },
    async ({ request, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: An app whose only admin is signed in
      await startServerWithSchema({ name: 'scheduled-delete-last-admin-app', auth: BASE_AUTH })
      const { user: admin } = await createAuthenticatedAdmin({
        email: 'only.admin@example.com',
        password: 'OnlyAdminPass123!',
        name: 'Élodie Bernard',
      })

      // WHEN: She schedules her own erasure
      const response = await request.post('/api/account/delete', {
        headers: { 'Content-Type': 'application/json' },
        data: { confirm: true },
      })

      // THEN: She is refused with the same rail as the immediate door
      expect(response.status()).toBe(409)
      expect((await response.json()).message).toBe(
        "Cannot remove the last remaining admin. Promote another user to 'admin' first."
      )

      // THEN: Nothing is scheduled and her session is not revoked
      const users = await executeQuery('SELECT "scheduledErasureAt" FROM auth.user WHERE id = $1', [
        admin.id,
      ])
      expect(users.rows[0].scheduledErasureAt).toBeNull()
      const session = await request.get('/api/auth/get-session')
      expect((await session.json())?.user?.id).toBe(admin.id)
    }
  )

  // ============================================================================
  // @regression test
  // ============================================================================

  test(
    'API-ACCOUNT-IMMEDIATE-DELETE-REGRESSION: a user deletes her account by mailed link, the last admin cannot, and a closed door stays closed',
    { tag: ['@regression', '@domain:api'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      createAuthenticatedAdmin,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: An app with an authorship-tracking table and the door open by default
      await startServerWithSchema({
        name: 'immediate-delete-regression-app',
        auth: BASE_AUTH,
        tables: [
          {
            id: 1,
            name: 'projects',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text', required: true },
              { id: 2, name: 'created_by', type: 'created-by' },
            ],
          },
        ],
      })

      await test.step('API-ACCOUNT-IMMEDIATE-DELETE-010: an anonymous deletion request is refused with 401', async () => {
        const response = await request.post('/api/auth/delete-user', { data: {} })
        expect(response.status()).toBe(401)
      })

      const address = mailpit.email('reg.leaver')
      const { user: leaver } = await createAuthenticatedUser({
        email: address,
        password: 'LeaverPassword123!',
        name: 'Inès Moreau',
      })
      expect(
        (
          await request.post('/api/tables/1/records', {
            data: { fields: { title: 'Quarterly inventory' } },
          })
        ).status()
      ).toBe(201)

      await test.step('API-ACCOUNT-IMMEDIATE-DELETE-007: a wrong password is refused with 400, and nothing is mailed, stored or ended', async () => {
        const response = await request.post('/api/auth/delete-user', {
          data: { password: 'NotHerPassword999!' },
        })
        expect(response.status()).toBe(400)
        const tokens = await executeQuery(
          `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
          [leaver.id]
        )
        expect(tokens.rows).toHaveLength(0)
        await expectNoDeletionLinkMailedTo(mailpit, request, address)
      })

      let link = ''

      await test.step('API-ACCOUNT-IMMEDIATE-DELETE-001: a deletion request mails a confirmation link to the account and changes nothing yet', async () => {
        expect((await request.post('/api/auth/delete-user', { data: {} })).status()).toBe(200)
        const response = await request.post('/api/auth/delete-user', {
          data: { callbackURL: '/goodbye' },
        })
        expect(response.status()).toBe(200)
        expect(await response.json()).toEqual({
          success: true,
          message: 'Verification email sent',
        })
        link = await expectDeletionLinkMailedTo(mailpit, address)
        const users = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [leaver.id])
        expect(users.rows).toHaveLength(1)
      })

      await test.step('API-ACCOUNT-IMMEDIATE-DELETE-004: a request that stands writes an account.deletion.requested entry, which stays on the trail without the address after the erasure', async () => {
        const requested = await executeQuery(
          `SELECT actor_id FROM system.audit_log WHERE action = $1 AND resource_id = $2`,
          ['account.deletion.requested', leaver.id]
        )
        expect(requested.rows.length).toBeGreaterThanOrEqual(1)
        expect(requested.rows[0].actor_id).toBe(leaver.id)
      })

      await test.step('API-ACCOUNT-IMMEDIATE-DELETE-002: following the link erases the account with the same sweep as the scheduled purge and lands on the callback URL', async () => {
        const confirmed = await request.get(link, { maxRedirects: 0 })
        expect(confirmed.status()).toBe(302)
        const users = await executeQuery('SELECT id FROM auth.user WHERE id = $1', [leaver.id])
        expect(users.rows).toHaveLength(0)
        const records = await executeQuery(`SELECT id FROM projects WHERE title = $1`, [
          'Quarterly inventory',
        ])
        expect(records.rows).toHaveLength(0)
        const purged = await executeQuery(
          `SELECT id FROM system.audit_log WHERE action = $1 AND metadata->>'erasedEmail' = $2`,
          ['account.deletion.purged', address]
        )
        expect(purged.rows).toHaveLength(1)
        const requested = await executeQuery(
          `SELECT actor_email FROM system.audit_log WHERE action = $1 AND actor_email = $2`,
          ['account.deletion.requested', address]
        )
        expect(requested.rows).toHaveLength(0)
      })

      await test.step('API-ACCOUNT-IMMEDIATE-DELETE-012: every outstanding deletion link goes with the account it was mailed for', async () => {
        const tokens = await executeQuery(
          `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
          [leaver.id]
        )
        expect(tokens.rows).toHaveLength(0)
      })

      await test.step('API-ACCOUNT-IMMEDIATE-DELETE-003: after the erasure the credentials no longer sign in and the browser holds no session', async () => {
        const session = await request.get('/api/auth/get-session')
        expect(await session.json()).toBeNull()
        const signIn = await request.post('/api/auth/sign-in/email', {
          data: { email: address, password: 'LeaverPassword123!' },
        })
        expect(signIn.status()).toBe(401)
      })

      await test.step('API-ACCOUNT-IMMEDIATE-DELETE-011: a link followed by another signed-in account is refused with 404 and erases no one', async () => {
        const ownerAddress = mailpit.email('reg.owner')
        const { user: owner } = await createAuthenticatedUser({
          email: ownerAddress,
          password: 'OwnerPassword123!',
          name: 'Manon Girard',
        })
        expect((await request.post('/api/auth/delete-user', { data: {} })).status()).toBe(200)
        const ownerLink = await expectDeletionLinkMailedTo(mailpit, ownerAddress)
        const { user: other } = await createAuthenticatedUser({
          email: mailpit.email('reg.other'),
          password: 'OtherPassword123!',
          name: 'Bastien Lefèvre',
        })
        const confirmed = await request.get(ownerLink, { maxRedirects: 0 })
        expect(confirmed.status()).toBe(404)
        const users = await executeQuery('SELECT id FROM auth.user WHERE id IN ($1, $2)', [
          owner.id,
          other.id,
        ])
        expect(users.rows).toHaveLength(2)
      })

      const adminAddress = mailpit.email('reg.sole.admin')
      const { user: colleague } = await createAuthenticatedAdmin({
        email: mailpit.email('reg.colleague'),
        password: 'ColleaguePass123!',
        name: 'Olivier Martin',
      })
      const { user: admin } = await createAuthenticatedAdmin({
        email: adminAddress,
        password: 'AdminPassword123!',
        name: 'Sophie Laurent',
      })

      await test.step('API-ACCOUNT-IMMEDIATE-DELETE-006: a link followed after the other admins were demoted is refused with 409 and erases nothing', async () => {
        expect((await request.post('/api/auth/delete-user', { data: {} })).status()).toBe(200)
        const adminLink = await expectDeletionLinkMailedTo(mailpit, adminAddress)
        const demoted = await request.post('/api/auth/admin/set-role', {
          data: { userId: colleague.id, role: 'member' },
        })
        expect(demoted.status()).toBe(200)
        const confirmed = await request.get(adminLink, { maxRedirects: 0 })
        expect(confirmed.status()).toBe(409)
        const users = await executeQuery('SELECT role FROM auth.user WHERE id = $1', [admin.id])
        expect(users.rows[0].role).toBe('admin')
      })

      await test.step('API-ACCOUNT-IMMEDIATE-DELETE-005: the last admin who can sign in is refused with 409, and nothing is mailed, stored or ended', async () => {
        await executeQuery(`DELETE FROM auth.verification WHERE identifier LIKE 'delete-account-%'`)
        const response = await request.post('/api/auth/delete-user', { data: {} })
        expect(response.status()).toBe(409)
        const tokens = await executeQuery(
          `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
          [admin.id]
        )
        expect(tokens.rows).toHaveLength(0)
        const session = await request.get('/api/auth/get-session')
        expect((await session.json())?.user?.id).toBe(admin.id)
      })

      await test.step('API-ACCOUNT-IMMEDIATE-DELETE-013: the scheduled door refuses the last admin with 409 and schedules nothing', async () => {
        const response = await request.post('/api/account/delete', {
          headers: { 'Content-Type': 'application/json' },
          data: { confirm: true },
        })
        expect(response.status()).toBe(409)
        const users = await executeQuery(
          'SELECT "scheduledErasureAt" FROM auth.user WHERE id = $1',
          [admin.id]
        )
        expect(users.rows[0].scheduledErasureAt).toBeNull()
      })

      await test.step('API-ACCOUNT-IMMEDIATE-DELETE-008: with immediateAccountDeletion false the door answers 404 as if it did not exist, and mails nothing', async () => {
        await startServerWithSchema({
          name: 'immediate-delete-regression-closed-app',
          auth: { ...BASE_AUTH, immediateAccountDeletion: false },
        })
        const closedAddress = mailpit.email('reg.closed')
        await createAuthenticatedUser({
          email: closedAddress,
          password: 'ClosedPassword123!',
          name: 'Julien Roux',
        })
        expect((await request.post('/api/auth/delete-user', { data: {} })).status()).toBe(404)
        await expectNoDeletionLinkMailedTo(mailpit, request, closedAddress)
      })

      await test.step('API-ACCOUNT-IMMEDIATE-DELETE-009: with no email transport the door answers 404 and stores nothing', async () => {
        await startServerWithSchema(
          { name: 'immediate-delete-regression-no-mail-app', auth: BASE_AUTH },
          { env: { SMTP_HOST: '' } }
        )
        const { user } = await createAuthenticatedUser({
          email: 'reg-no-mail@example.com',
          password: 'NoMailPassword123!',
          name: 'Aline Mercier',
        })
        expect((await request.post('/api/auth/delete-user', { data: {} })).status()).toBe(404)
        const tokens = await executeQuery(
          `SELECT identifier FROM auth.verification WHERE identifier LIKE 'delete-account-%' AND value = $1`,
          [user.id]
        )
        expect(tokens.rows).toHaveLength(0)
      })
    }
  )
})
