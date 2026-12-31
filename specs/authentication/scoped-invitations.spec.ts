/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, userAccessInsert } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Authentication — Scoped (tenant) invitations
 *
 * Source: docs/user-stories/as-developer/authentication/scoped-invitations.md
 * User Story: US-AUTH-SCOPED-INVITATIONS
 * Decision: DEC-102
 *
 * ## Design asserted here (DEC-102)
 *
 *   - `POST /api/auth/admin/invite-user` admits when the caller is admin-equivalent OR the caller's
 *     role declares the invite grant AND the invited role's `level` is at or below the caller's
 *     own.
 *   - **The tenant is a `auth.scopeTables` row, NOT a Better Auth organization.**
 *     The tenant primitive is `system.user_access` + `$currentUser.assignments.*`, which scopes
 *     reads. The invitee inherits the inviter's grants.
 *   - Denials are **404**, never 403 (S1 anti-enumeration).
 *
 * ## The config these specs boot
 *
 * The grant is `auth.roles[].canInvite`, a real optional AppSchema property.
 * The config below type-checks against AppSchema, so a rename of `canInvite` fails this file at
 * compile time.
 */

/**
 * `canInvite: true` is the invite grant. It admits a non-admin-equivalent role to
 * `POST /api/auth/admin/invite-user` and NOTHING else — it does not lift the
 * `level` ceiling and does not cross tenants.
 */
const scopedInviteAuth = {
  // `as const` on the ARRAY, not on the member: `strategies` is a non-empty
  // tuple in AppSchema, and a plain array does not satisfy it.
  strategies: [{ type: 'emailAndPassword' }] as const,
  roles: [
    { name: 'engineer', level: 80 },
    { name: 'customer-admin', level: 40, canInvite: true },
    { name: 'customer-member', level: 20 },
  ],
  scopeTables: ['clients'],
}

/** The scope table the tenant is expressed in. */
const clientsTable = {
  name: 'clients',
  primaryKey: { type: 'text' as const, field: 'id' as const },
  fields: [{ name: 'name', type: 'single-line-text' as const }],
}

/**
 * Scoped data. Readable only where `client_id` is in the caller's `clients`
 * assignments — the shipped row-level guard, unchanged. This is what makes
 * "scoped to their own tenant" an observable claim rather than a label.
 */
const ticketsTable = {
  name: 'tickets',
  primaryKey: { type: 'text' as const, field: 'id' as const },
  fields: [
    { name: 'title', type: 'single-line-text' as const },
    { name: 'client_id', type: 'single-line-text' as const },
  ],
  permissions: {
    read: ['customer-admin', 'customer-member', 'engineer'] as readonly string[],
  },
  rowLevelPermissions: {
    read: {
      when: {
        field: 'client_id',
        operator: 'in' as const,
        value: '$currentUser.assignments.clients',
      },
    },
  },
}

const scopedInviteApp = {
  name: 'scoped-invite-app',
  auth: scopedInviteAuth,
  tables: [clientsTable, ticketsTable],
}

/** Two tenants and one ticket each, so "sees only mine" cannot pass on an empty table. */
const SEED_TENANTS = [
  "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
  "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme bug', 'c1'), ('t2', 'Globex bug', 'c2')",
]

/** Ticket titles visible to the caller, in row order. */
const ticketTitles = (body: unknown): readonly string[] =>
  (body as { records: { fields: { title: string } }[] }).records.map((r) => r.fields.title)

const BOOTSTRAP = {
  email: 'bootstrap@example.com',
  password: 'SecurePass123!',
  name: 'Bootstrap',
}
const TENANT_ADMIN = { email: 'admin@acme.test', password: 'AdminPass2026!', name: 'Acme Admin' }
const TENANT_MEMBER = {
  email: 'ground@acme.test',
  password: 'GroundPass2026!',
  name: 'Ground User',
}

test.describe('US-AUTH-SCOPED-INVITATIONS: A non-admin role can invite users scoped to its own tenant', () => {
  test(
    'API-AUTH-SCOPED-INVITE-001: a granted role invites an end-user who lands inside the inviter tenant',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      createAuthenticatedAdmin,
      adminCreateUser,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: two tenants, and a customer-admin assigned to ONE of them.
      await startServerWithSchema(scopedInviteApp)
      await createAuthenticatedAdmin(BOOTSTRAP)
      const tenantAdmin = await adminCreateUser({ ...TENANT_ADMIN, role: 'customer-admin' })
      await executeQuery([
        ...SEED_TENANTS,
        userAccessInsert('postgres', {
          userId: tenantAdmin.user.id,
          tableSlug: 'clients',
          recordIds: ['c1'],
          role: 'customer-admin',
        }),
      ])

      await signIn({ email: TENANT_ADMIN.email, password: TENANT_ADMIN.password })

      // Positive control: the inviter's own scope is real and NARROW — they see
      // the Acme ticket and not the Globex one. Without this, the invitee's
      // identical view below could mean "scoping works" or "the guard filters
      // everything to one arbitrary row".
      const ownView = await page.request.get('/api/tables/tickets/records')
      expect(ownView.status()).toBe(200)
      expect(ticketTitles(await ownView.json())).toEqual(['Acme bug'])

      // WHEN: the customer-admin invites an end-user at a role AT OR BELOW its
      // own level.
      const invite = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: mailpit.email('newcomer'), name: 'Newcomer', role: 'customer-member' },
      })
      expect(invite.status()).toBe(200)
      expect((await invite.json()).invitationSent).toBe(true)

      // AND: the invitee accepts.
      const email = await mailpit.waitForEmail((m) =>
        m.To.some((t) => t.Address === mailpit.email('newcomer'))
      )
      const inviteUrl = email.Text.match(/\/accept-invitation\?token=[A-Za-z0-9_-]+/)?.[0]
      expect(inviteUrl).toBeDefined()
      await page.request.post('/api/auth/sign-out')
      await page.context().clearCookies()
      await page.goto(inviteUrl!)
      await page.getByLabel('Password', { exact: true }).fill('NewcomerPass2026!')
      await page.getByLabel('Confirm password').fill('NewcomerPass2026!')
      await page.getByRole('button', { name: 'Accept invitation' }).click()
      await expect(page).not.toHaveURL(/\/accept-invitation/)

      // THEN: they arrive INSIDE the inviter's tenant — same scoped view, and
      // the other tenant's row stays invisible. This is the "scoped" in scoped
      // invitations: without the inherited grant the invitee would see NOTHING (no assignments),
      // and with a broken guard they would see both rows. Only the tenant binding produces exactly
      // `['t1']`.
      const session = await page.request.get('/api/auth/get-session')
      expect((await session.json())?.user?.email).toBe(mailpit.email('newcomer'))

      const inviteeView = await page.request.get('/api/tables/tickets/records')
      expect(inviteeView.status()).toBe(200)
      expect(ticketTitles(await inviteeView.json())).toEqual(['Acme bug'])
    }
  )

  test(
    'API-AUTH-SCOPED-INVITE-002: a granted role cannot invite ABOVE its own level',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      startServerWithSchema,
      signIn,
      createAuthenticatedAdmin,
      adminCreateUser,
      executeQuery,
    }) => {
      // GIVEN: a signed-in customer-admin holding the invite grant.
      await startServerWithSchema(scopedInviteApp)
      await createAuthenticatedAdmin(BOOTSTRAP)
      const tenantAdmin = await adminCreateUser({ ...TENANT_ADMIN, role: 'customer-admin' })
      await executeQuery([
        ...SEED_TENANTS,
        userAccessInsert('postgres', {
          userId: tenantAdmin.user.id,
          tableSlug: 'clients',
          recordIds: ['c1'],
          role: 'customer-admin',
        }),
      ])
      await signIn({ email: TENANT_ADMIN.email, password: TENANT_ADMIN.password })

      // Positive control, and the whole reason this test is not vacuous: the
      // SAME caller in the SAME session CAN invite at-or-below its own level.
      // Without it, the 404 for the escalation attempt would be indistinguishable from the blanket
      // 404 a caller without the grant receives for every invite — a negative guarded by a gate
      // that denies everything proves nothing about the gate under test.
      const permitted = await request.post('/api/auth/admin/invite-user', {
        data: { email: 'peer@acme.test', name: 'Peer', role: 'customer-member' },
      })
      expect(permitted.status()).toBe(200)

      // WHEN: the same caller invites at a role ABOVE its own (`engineer`, 80 >
      // 40 — and the app's TOP role, so this is the maximal escalation).
      const escalate = await request.post('/api/auth/admin/invite-user', {
        data: { email: 'boss@acme.test', name: 'Boss', role: 'engineer' },
      })

      // THEN: denied 404 (S1 — never 403). A scoped invitation never grants more
      // than the inviter holds, or the grant is a privilege-escalation primitive:
      // one customer-admin could mint an app-wide top-role account.
      expect(escalate.status()).toBe(404)

      // AND: nothing was minted. A 404 response that still created the user or
      // sent the mail would be a denial in the status line only.
      const asAdmin = await request.post('/api/auth/sign-in/email', {
        data: { email: BOOTSTRAP.email, password: BOOTSTRAP.password },
      })
      expect(asAdmin.status()).toBe(200)
      const pending = await request.get('/api/admin/invitations')
      expect(pending.status()).toBe(200)
      const items = ((await pending.json()) as { items: { email: string }[] }).items
      expect(items.map((i) => i.email)).toContain('peer@acme.test')
      expect(items.map((i) => i.email)).not.toContain('boss@acme.test')
    }
  )

  test(
    'API-AUTH-SCOPED-INVITE-003: a role WITHOUT the invite grant cannot invite anyone (404 anti-enumeration)',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      startServerWithSchema,
      signIn,
      createAuthenticatedAdmin,
      adminCreateUser,
      executeQuery,
    }) => {
      // GIVEN: a granted customer-admin AND an ungranted customer-member, both
      // assigned to the same tenant — so the ONLY difference between them is the
      // grant, not their scope.
      await startServerWithSchema(scopedInviteApp)
      await createAuthenticatedAdmin(BOOTSTRAP)
      const tenantAdmin = await adminCreateUser({ ...TENANT_ADMIN, role: 'customer-admin' })
      const tenantMember = await adminCreateUser({ ...TENANT_MEMBER, role: 'customer-member' })
      await executeQuery([
        ...SEED_TENANTS,
        userAccessInsert('postgres', {
          userId: tenantAdmin.user.id,
          tableSlug: 'clients',
          recordIds: ['c1'],
          role: 'customer-admin',
        }),
        userAccessInsert('postgres', {
          userId: tenantMember.user.id,
          tableSlug: 'clients',
          recordIds: ['c1'],
          role: 'customer-member',
        }),
      ])

      // Positive control: the granted role succeeds on this exact endpoint with
      // this exact body shape. Without it, a totally broken invite route would
      // satisfy the refusal below.
      await signIn({ email: TENANT_ADMIN.email, password: TENANT_ADMIN.password })
      const granted = await request.post('/api/auth/admin/invite-user', {
        data: { email: 'invited@acme.test', name: 'Invited', role: 'customer-member' },
      })
      expect(granted.status()).toBe(200)

      // WHEN: the ungranted end-user attempts the same invitation.
      await signIn({ email: TENANT_MEMBER.email, password: TENANT_MEMBER.password })
      const refused = await request.post('/api/auth/admin/invite-user', {
        data: { email: 'rogue@acme.test', name: 'Rogue', role: 'customer-member' },
      })

      // THEN: denied. The grant is opt-in per role and this role does not hold
      // it. Denial is 404 (never 403) per S1 anti-enumeration.
      expect(refused.status()).toBe(404)
    }
  )

  test(
    'API-AUTH-SCOPED-INVITE-004: an inviter holding grants under two roles on one scope table passes the invitee ONE grant over that table, under the invited role, naming the union of their records',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      startServerWithSchema,
      signIn,
      createAuthenticatedAdmin,
      adminCreateUser,
      executeQuery,
    }) => {
      // GIVEN: a customer-admin who manages Acme and also follows Initech as a
      // plain member — two grants over `clients`, one per role
      await startServerWithSchema(scopedInviteApp)
      await createAuthenticatedAdmin(BOOTSTRAP)
      const tenantAdmin = await adminCreateUser({ ...TENANT_ADMIN, role: 'customer-admin' })
      await executeQuery([
        ...SEED_TENANTS,
        "INSERT INTO clients (id, name) VALUES ('c3', 'Initech')",
        userAccessInsert('postgres', {
          userId: tenantAdmin.user.id,
          tableSlug: 'clients',
          recordIds: ['c1'],
          role: 'customer-admin',
        }),
        userAccessInsert('postgres', {
          userId: tenantAdmin.user.id,
          tableSlug: 'clients',
          recordIds: ['c3'],
          role: 'customer-member',
        }),
      ])
      await signIn({ email: TENANT_ADMIN.email, password: TENANT_ADMIN.password })

      // WHEN: she invites a colleague as a customer-member
      const invite = await request.post('/api/auth/admin/invite-user', {
        data: { email: 'crew@acme.test', name: 'Crew Lead', role: 'customer-member' },
      })
      expect(invite.status()).toBe(200)

      // THEN: the colleague holds exactly one grant over `clients` — the invited
      // role, never the inviter's, naming both clients the inviter reaches and
      // nothing beyond them
      await signIn({ email: BOOTSTRAP.email, password: BOOTSTRAP.password })
      const listed = await request.get(
        `/api/tables/user_access/records?user_email=${encodeURIComponent('crew@acme.test')}&table_slug=clients`
      )
      expect(listed.status()).toBe(200)
      const { records } = (await listed.json()) as {
        records: ReadonlyArray<{ fields: { role: string; record_ids: string[] } }>
      }
      expect(
        records.map((record) => [record.fields.role, record.fields.record_ids.toSorted()])
      ).toEqual([['customer-member', ['c1', 'c3']]])

      // AND (control): the inviter keeps both of her own grants, unchanged — the
      // invitation copied her reach, it did not merge hers
      const own = await request.get(
        `/api/tables/user_access/records?user_id=${tenantAdmin.user.id}&table_slug=clients`
      )
      const ownGrants = (await own.json()) as {
        records: ReadonlyArray<{ fields: { role: string; record_ids: string[] } }>
      }
      expect(
        ownGrants.records
          .map((record) => [record.fields.role, record.fields.record_ids])
          .toSorted(([a], [b]) => String(a).localeCompare(String(b)))
      ).toEqual([
        ['customer-admin', ['c1']],
        ['customer-member', ['c3']],
      ])
    }
  )

  test(
    'API-AUTH-SCOPED-INVITE-005: an invitation to an address whose account signs in by a mailed link is refused with 422, as one to an account with a password is, and no invitation, mail or grant reaches that account',
    { tag: ['@spec', '@domain:auth'] },
    async ({
      request,
      page,
      browser,
      startServerWithSchema,
      signIn,
      createAuthenticatedAdmin,
      adminCreateUser,
      executeQuery,
      mailpit,
    }) => {
      // GIVEN: the tenant app also signs people in by a mailed link; Acme's
      // customer-admin, and Léa, who already signs in that way and holds no password
      await startServerWithSchema({
        ...scopedInviteApp,
        auth: {
          ...scopedInviteAuth,
          allowSignUp: true,
          strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }] as const,
        },
      })
      await createAuthenticatedAdmin(BOOTSTRAP)
      const tenantAdmin = await adminCreateUser({ ...TENANT_ADMIN, role: 'customer-admin' })
      await executeQuery([
        ...SEED_TENANTS,
        userAccessInsert('postgres', {
          userId: tenantAdmin.user.id,
          tableSlug: 'clients',
          recordIds: ['c1'],
          role: 'customer-admin',
        }),
      ])
      const lea = mailpit.email('lea')
      await page.goto('/')
      const leaBrowser = await browser.newContext({ baseURL: new URL(page.url()).origin })
      const asked = await leaBrowser.request.post('/api/auth/sign-in/magic-link', {
        data: { email: lea, callbackURL: '/' },
      })
      expect(asked.status()).toBe(200)
      const signInMail = await mailpit.waitForEmail(
        (m) => m.To.some((to) => to.Address === lea) && /sign in/i.test(m.Subject)
      )
      const token = (signInMail.HTML || signInMail.Text).match(/token=([^"&\s]+)/)?.[1]
      await leaBrowser.request.get(`/api/auth/magic-link/verify?token=${token ?? ''}`)
      const leaSession = (await (await leaBrowser.request.get('/api/auth/get-session')).json()) as {
        readonly user?: { readonly id: string }
      } | null
      const leaId = leaSession?.user?.id
      expect(leaId, 'Léa signed in by her mailed link').toBeDefined()
      await signIn({ email: TENANT_ADMIN.email, password: TENANT_ADMIN.password })

      // WHEN: the customer-admin invites Léa's address
      const invite = await request.post('/api/auth/admin/invite-user', {
        data: { email: lea, name: 'Léa Fontaine', role: 'customer-member' },
      })

      // THEN: it is refused as an invitation to an account with a password is
      expect(invite.status()).toBe(422)

      // AND: Léa's account holds no grant, and no invitation was mailed to her
      const grants = await executeQuery(
        'SELECT count(*)::int AS n FROM system.user_access WHERE user_id = $1',
        [leaId]
      )
      expect((grants.rows[0] as { readonly n: number }).n).toBe(0)
      const invitations = (await mailpit.searchMessages(`to:${lea}`)).filter((m) =>
        /you are invited/i.test(m.Subject)
      )
      expect(invitations).toHaveLength(0)

      // AND (control): a new address is still invited
      const fresh = await request.post('/api/auth/admin/invite-user', {
        data: { email: mailpit.email('marius'), name: 'Marius Petit', role: 'customer-member' },
      })
      expect(fresh.status()).toBe(200)
    }
  )

  // ==========================================================================
  // REGRESSION TEST (@regression)
  // ==========================================================================
  test(
    'API-AUTH-SCOPED-INVITE-REGRESSION: a granted role invites into its own tenant without escalation while ungranted roles stay denied',
    { tag: ['@regression', '@domain:auth'] },
    async ({
      page,
      browser,
      startServerWithSchema,
      signIn,
      createAuthenticatedAdmin,
      adminCreateUser,
      executeQuery,
      mailpit,
    }) => {
      const state: { inviteUrl: string; tenantAdminId: string } = {
        inviteUrl: '',
        tenantAdminId: '',
      }

      await test.step('Setup: two tenants, a granted customer-admin and an ungranted customer-member', async () => {
        await startServerWithSchema(scopedInviteApp)
        await createAuthenticatedAdmin(BOOTSTRAP)
        const tenantAdmin = await adminCreateUser({ ...TENANT_ADMIN, role: 'customer-admin' })
        const tenantMember = await adminCreateUser({ ...TENANT_MEMBER, role: 'customer-member' })
        state.tenantAdminId = tenantAdmin.user.id
        await executeQuery([
          ...SEED_TENANTS,
          userAccessInsert('postgres', {
            userId: tenantAdmin.user.id,
            tableSlug: 'clients',
            recordIds: ['c1'],
            role: 'customer-admin',
          }),
          userAccessInsert('postgres', {
            userId: tenantMember.user.id,
            tableSlug: 'clients',
            recordIds: ['c1'],
            role: 'customer-member',
          }),
        ])
      })

      await test.step('API-AUTH-SCOPED-INVITE-001: the granted role invites at-or-below its level', async () => {
        await signIn({ email: TENANT_ADMIN.email, password: TENANT_ADMIN.password })
        const ownView = await page.request.get('/api/tables/tickets/records')
        expect(ticketTitles(await ownView.json())).toEqual(['Acme bug'])

        const invite = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: mailpit.email('newcomer'), name: 'Newcomer', role: 'customer-member' },
        })
        expect(invite.status()).toBe(200)
        const email = await mailpit.waitForEmail((m) =>
          m.To.some((t) => t.Address === mailpit.email('newcomer'))
        )
        state.inviteUrl = email.Text.match(/\/accept-invitation\?token=[A-Za-z0-9_-]+/)?.[0] ?? ''
        expect(state.inviteUrl).not.toBe('')
      })

      await test.step('API-AUTH-SCOPED-INVITE-002: the same caller cannot escalate above its own level', async () => {
        const escalate = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: 'boss@acme.test', name: 'Boss', role: 'engineer' },
        })
        expect(escalate.status()).toBe(404)
      })

      await test.step('API-AUTH-SCOPED-INVITE-003: the ungranted role is denied', async () => {
        await signIn({ email: TENANT_MEMBER.email, password: TENANT_MEMBER.password })
        const refused = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: 'rogue@acme.test', name: 'Rogue', role: 'customer-member' },
        })
        expect(refused.status()).toBe(404)
      })

      await test.step('API-AUTH-SCOPED-INVITE-001: the invitee lands inside the inviter tenant', async () => {
        await page.request.post('/api/auth/sign-out')
        await page.context().clearCookies()
        await page.goto(state.inviteUrl)
        await page.getByLabel('Password', { exact: true }).fill('NewcomerPass2026!')
        await page.getByLabel('Confirm password').fill('NewcomerPass2026!')
        await page.getByRole('button', { name: 'Accept invitation' }).click()
        await expect(page).not.toHaveURL(/\/accept-invitation/)

        const inviteeView = await page.request.get('/api/tables/tickets/records')
        expect(inviteeView.status()).toBe(200)
        expect(ticketTitles(await inviteeView.json())).toEqual(['Acme bug'])
      })

      await test.step('API-AUTH-SCOPED-INVITE-004: an inviter holding two roles on one table passes one grant naming the union', async () => {
        await executeQuery([
          "INSERT INTO clients (id, name) VALUES ('c3', 'Initech')",
          userAccessInsert('postgres', {
            userId: state.tenantAdminId,
            tableSlug: 'clients',
            recordIds: ['c3'],
            role: 'customer-member',
          }),
        ])
        await signIn({ email: TENANT_ADMIN.email, password: TENANT_ADMIN.password })
        const invite = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: 'crew@acme.test', name: 'Crew Lead', role: 'customer-member' },
        })
        expect(invite.status()).toBe(200)
        await signIn({ email: BOOTSTRAP.email, password: BOOTSTRAP.password })
        const listed = await page.request.get(
          `/api/tables/user_access/records?user_email=${encodeURIComponent('crew@acme.test')}&table_slug=clients`
        )
        const { records } = (await listed.json()) as {
          records: ReadonlyArray<{ fields: { role: string; record_ids: string[] } }>
        }
        expect(records.map((record) => [record.fields.role, record.fields.record_ids])).toEqual([
          ['customer-member', ['c1', 'c3']],
        ])
      })

      await test.step('API-AUTH-SCOPED-INVITE-005: an address whose account signs in by a mailed link is refused with 422 and gets no grant', async () => {
        await startServerWithSchema(
          {
            ...scopedInviteApp,
            auth: {
              ...scopedInviteAuth,
              allowSignUp: true,
              strategies: [{ type: 'emailAndPassword' }, { type: 'magicLink' }] as const,
            },
          },
          { freshDatabase: true }
        )
        await createAuthenticatedAdmin(BOOTSTRAP)
        const tenantAdmin = await adminCreateUser({ ...TENANT_ADMIN, role: 'customer-admin' })
        await executeQuery([
          ...SEED_TENANTS,
          userAccessInsert('postgres', {
            userId: tenantAdmin.user.id,
            tableSlug: 'clients',
            recordIds: ['c1'],
            role: 'customer-admin',
          }),
        ])
        const lea = mailpit.email('lea-regression')
        await page.goto('/')
        const leaBrowser = await browser.newContext({ baseURL: new URL(page.url()).origin })
        await leaBrowser.request.post('/api/auth/sign-in/magic-link', {
          data: { email: lea, callbackURL: '/' },
        })
        const signInMail = await mailpit.waitForEmail(
          (m) => m.To.some((to) => to.Address === lea) && /sign in/i.test(m.Subject)
        )
        const token = (signInMail.HTML || signInMail.Text).match(/token=([^"&\s]+)/)?.[1]
        await leaBrowser.request.get(`/api/auth/magic-link/verify?token=${token ?? ''}`)
        const leaSession = (await (
          await leaBrowser.request.get('/api/auth/get-session')
        ).json()) as {
          readonly user?: { readonly id: string }
        } | null
        await leaBrowser.close()
        // The grant count below is about her account: it must exist.
        expect(leaSession?.user?.id).toBeTruthy()

        await signIn({ email: TENANT_ADMIN.email, password: TENANT_ADMIN.password })
        const invite = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: lea, name: 'Léa Fontaine', role: 'customer-member' },
        })
        expect(invite.status()).toBe(422)
        const grants = await executeQuery(
          'SELECT count(*)::int AS n FROM system.user_access WHERE user_id = $1',
          [leaSession?.user?.id]
        )
        expect((grants.rows[0] as { readonly n: number }).n).toBe(0)
      })
    }
  )
})
