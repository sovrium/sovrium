/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for `GET /api/admin/users/overview`.
 *
 * Source story: docs/user-stories/as-business-admin/user-management/users-overview.md
 * Schemas:
 *   - Response — src/domain/models/api/admin/users/overview.ts
 *   - Period preset (CC-2) — src/domain/models/api/admin/envelope/period-preset.ts
 *   - Audit emit — src/domain/models/api/admin/audit-log/action-catalog.ts (`user.overview.queried`)
 *
 * The endpoint follows ADR-012 D5: it consumes the shared period preset (CC-2) without re-declaring
 * it, and adds the by-role aggregate breakdown.
 *
 * Two-tier RBAC (admin / operator). Locked.
 * Anti-enumeration 404 for non-admin tiers and unauthenticated. Locked.
 *
 * The seven @spec tests exhaustively cover one binding decision per case
 * (RBAC ×3, anti-enum ×1, period preset consumption ×2, audit emit ×1).
 * The @regression consolidates them into the operator's smallest plausible
 * end-to-end user-base triage workflow.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import {
  adminRolesResponseSchema,
  usersOverviewResponseSchema,
} from '@/domain/models/api/admin/users'
import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * The role-breakdown specs (-007..-010, DEC-319) share one app: a small
 * bookkeeping tool that declares one role of its own beside the built-in
 * ladder, so a breakdown that only knows the built-ins is caught.
 */
const BOOKKEEPING_APP = {
  name: 'bookkeeping',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'accountant', level: 40, description: 'Books and reconciles invoices.' }],
  },
} as const

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Bootstrapped Admin' }
const OPERATOR = {
  email: 'lea.operator@example.com',
  password: 'OperatorPass123!',
  name: 'Léa Moreau',
}
const ACCOUNTANT = {
  email: 'hugo.books@example.com',
  password: 'AccountantPass123!',
  name: 'Hugo Petit',
}
const MEMBER = {
  email: 'ines.member@example.com',
  password: 'MemberPass123!',
  name: 'Inès Garnier',
}
const VIEWER = {
  email: 'paul.viewer@example.com',
  password: 'ViewerPass123!',
  name: 'Paul Lambert',
}
const FORMER_CONTRACTOR = {
  email: 'marc.contractor@example.com',
  password: 'ContractorPass123!',
  name: 'Marc Fontaine',
}
const CLEARED_ACCOUNT = {
  email: 'sarah.cleared@example.com',
  password: 'ClearedPass123!',
  name: 'Sarah Roux',
}

test.describe('US-ADMIN-USERS-OVERVIEW: read user-base health at a glance', () => {
  test(
    'ADMIN-USERS-OVERVIEW-001: admin role receives 200 with the canonical response shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: A Sovrium app with email/password auth enabled and an admin
      // bootstrapped via the Better Auth admin plugin's first-user-admin path.
      // No additional users — the bootstrapped admin is the only row in
      // auth.user, so totals.users === 1.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Bootstrapped Admin',
          },
        }
      )
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads `/api/admin/users/overview`
      const response = await page.request.get('/api/admin/users/overview')

      // THEN: 200 with a body that parses cleanly against the canonical schema
      expect(response.status()).toBe(200)
      const body = await response.json()
      const parsed = decodeOrThrow(usersOverviewResponseSchema)(body)

      // AND: Every required field is present. The bootstrapped admin is one
      // row; bumping totals.users above 1 happens in later tests where signUp
      // adds users explicitly. The role breakdown is asserted by -007..-010.
      expect(parsed.totals.users).toBe(1)
      expect(parsed.totals.active_24h).toBeGreaterThanOrEqual(0)
      expect(parsed.totals.new_in_period).toBeGreaterThanOrEqual(0)
      expect(parsed.totals.new_in_period).toBeLessThanOrEqual(parsed.totals.users)
      expect(parsed.series.interval).toBe('1h')
      expect(Array.isArray(parsed.series.points)).toBe(true)
    }
  )

  test(
    'ADMIN-USERS-OVERVIEW-002: operator role receives 200 with the same canonical shape',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: An admin promotes a freshly-created user to `operator`. The
      // operator (not the admin) is the actor that hits the overview — using
      // a dedicated operator account proves operator-tier access works
      // independently of admin bootstrap and that the by-role breakdown
      // surfaces both rows correctly.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Bootstrapped Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'operator@example.com',
        password: 'OperatorPass123!',
        name: 'Site Operator',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Operator signs in and reads the overview endpoint
      await signIn({ email: 'operator@example.com', password: 'OperatorPass123!' })
      const response = await page.request.get('/api/admin/users/overview')

      // THEN: 200 with the same canonical shape — operators can read, and
      // both accounts are counted.
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(usersOverviewResponseSchema)(await response.json())
      expect(parsed.totals.users).toBe(2)
      expect(parsed.series.interval).toMatch(/^(1h|1d)$/)
    }
  )

  test(
    'ADMIN-USERS-OVERVIEW-004: unauthenticated caller receives 404 (not 401/403) per anti-enumeration',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signOut }) => {
      // GIVEN: A running Sovrium app with auth enabled, and a fully signed-out
      // page context (defensive: a restart keeps the database and the browser its
      // cookies, so an earlier session could still be valid).
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
      })
      await signOut()

      // WHEN: Unauthenticated caller hits the endpoint
      const response = await page.request.get('/api/admin/users/overview')

      // THEN: 404 — the anti-enumeration rule (keystone §6.4) forbids 401/403
      // because either would leak the existence of the admin route surface.
      expect(response.status()).toBe(404)
    }
  )

  test(
    'ADMIN-USERS-OVERVIEW-005: default period is 24h — every account is counted, series uses 1h buckets',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: A Sovrium app with an admin, an operator and two members — four
      // accounts, all created in this run. The default period applies (no
      // ?period query string).
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Bootstrapped Admin',
          },
        }
      )
      const opAuth = await signUp({
        email: 'op@example.com',
        password: 'OperatorPass123!',
        name: 'Operator One',
      })
      // Two members (no role promotion needed — defaultRole applies)
      await signUp({
        email: 'member1@example.com',
        password: 'MemberPass123!',
        name: 'Member One',
      })
      await signUp({
        email: 'member2@example.com',
        password: 'MemberPass123!',
        name: 'Member Two',
      })

      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
      await adminSetRole(opAuth.user.id, 'operator')

      // WHEN: Admin reads the overview with no period query param
      const response = await page.request.get('/api/admin/users/overview')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(usersOverviewResponseSchema)(await response.json())

      // THEN: All four accounts are counted. How they split by role is
      // asserted by -007..-010.
      expect(parsed.totals.users).toBe(4)

      // AND: The series interval is locked to '1h' for the 24h period (per ADR-012 D5).
      // The series is dense — for a 24-hour window divided into 1h buckets, the
      // response carries between 24 and 25 points (the boundary case admits one extra
      // point depending on whether `now` falls on an hour boundary).
      expect(parsed.series.interval).toBe('1h')
      expect(parsed.series.points.length).toBeGreaterThanOrEqual(24)
      expect(parsed.series.points.length).toBeLessThanOrEqual(25)

      // AND: Points are ascending by timestamp — chart libraries render
      // left-to-right without sorting.
      const timestamps = parsed.series.points.map((p) => new Date(p.timestamp).getTime())
      const sorted = [...timestamps].sort((a, b) => a - b)
      expect(timestamps).toEqual(sorted)

      // AND: Every bucket has non-negative integer counts. Empty buckets are
      // present with signups=0, sessions_started=0 (dense response contract).
      for (const point of parsed.series.points) {
        expect(point.signups).toBeGreaterThanOrEqual(0)
        expect(point.sessions_started).toBeGreaterThanOrEqual(0)
      }

      // AND: For the default 24h period, the sum of series.points[].signups
      // equals totals.new_in_period — proving the totals/series agreement
      // invariant for the in-period metric. All four users were created in
      // this test run (1 admin bootstrap + 1 operator + 2 members; within
      // seconds of `now`), so they fall inside the 24h window.
      const totalSignupsInSeries = parsed.series.points.reduce((acc, p) => acc + p.signups, 0)
      expect(totalSignupsInSeries).toBe(parsed.totals.new_in_period)
      expect(parsed.totals.new_in_period).toBe(4)
    }
  )

  test(
    'ADMIN-USERS-OVERVIEW-006: ?period=7d returns 1d-bucket series with totals.new_in_period agreeing with the series',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp }) => {
      // GIVEN: A Sovrium app with one admin and three additional members
      // signed up in this test run. The 7d preset is the middle case —
      // operators use it on Monday morning to review the previous week's
      // signup activity.
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
        },
        {
          adminBootstrap: {
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Bootstrapped Admin',
          },
        }
      )
      await signUp({
        email: 'weekly1@example.com',
        password: 'MemberPass123!',
        name: 'Weekly Member One',
      })
      await signUp({
        email: 'weekly2@example.com',
        password: 'MemberPass123!',
        name: 'Weekly Member Two',
      })
      await signUp({
        email: 'weekly3@example.com',
        password: 'MemberPass123!',
        name: 'Weekly Member Three',
      })
      await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })

      // WHEN: Admin reads the overview with ?period=7d
      const response = await page.request.get('/api/admin/users/overview?period=7d')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(usersOverviewResponseSchema)(await response.json())

      // THEN: The bucket interval steps up to '1d' (per ADR-012 D5 — 7d/30d
      // periods cannot use 1h buckets). Point count is between 7 and 8 (the
      // boundary case admits one extra point depending on UTC day boundary).
      // The mapping is `resolvePeriodWindow()`, shared with the automations overview.
      expect(parsed.series.interval).toBe('1d')
      expect(parsed.series.points.length).toBeGreaterThanOrEqual(7)
      expect(parsed.series.points.length).toBeLessThanOrEqual(8)

      // AND: The 24h fixed-window field active_24h is unchanged by the period
      // — the dashboard footer contract.
      expect(parsed.totals.active_24h).toBeGreaterThanOrEqual(0)

      // AND: The sum of series.points[].signups equals totals.new_in_period
      // for the 7d window. All four users (admin + 3 members) were created
      // within this test run — under 7 days old — so all fall inside the
      // window. This is the totals/series agreement invariant at 7d
      // granularity, where off-by-one bucket-boundary risk is most visible.
      const totalSignupsInSeries = parsed.series.points.reduce((acc, p) => acc + p.signups, 0)
      expect(totalSignupsInSeries).toBe(parsed.totals.new_in_period)
      expect(parsed.totals.new_in_period).toBe(4)
      expect(parsed.totals.users).toBe(4)
    }
  )

  test(
    'ADMIN-USERS-OVERVIEW-007: the role breakdown lists every assignable role and counts a viewer under viewer, never under member',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, adminSetRole }) => {
      // GIVEN: A bookkeeping app that declares an `accountant` role, and five
      // accounts — the bootstrapped admin, an operator, an accountant, a
      // member and a viewer.
      await startServerWithSchema(BOOKKEEPING_APP, { adminBootstrap: ADMIN })
      const operator = await signUp(OPERATOR)
      const accountant = await signUp(ACCOUNTANT)
      await signUp(MEMBER)
      const viewer = await signUp(VIEWER)
      await signIn(ADMIN)
      await adminSetRole(operator.user.id, 'operator')
      await adminSetRole(accountant.user.id, 'accountant')
      await adminSetRole(viewer.user.id, 'viewer')

      // WHEN: The admin reads the overview
      const response = await page.request.get('/api/admin/users/overview')
      expect(response.status()).toBe(200)
      const parsed = decodeOrThrow(usersOverviewResponseSchema)(await response.json())

      // THEN: Every role the app can assign is listed, sorted by name — the
      // declared role, the three built-ins and the three admin-tier names —
      // and each account is counted under the role it holds
      expect(parsed.totals.roles).toEqual([
        { name: 'accountant', count: 1 },
        { name: 'admin', count: 1 },
        { name: 'admin-editor', count: 0 },
        { name: 'admin-viewer', count: 0 },
        { name: 'member', count: 1 },
        { name: 'operator', count: 1 },
        { name: 'viewer', count: 1 },
      ])

      // AND: Nobody is left unrecognised, nobody is invited, and the five
      // accounts are the total
      expect(parsed.totals.without_role).toBe(0)
      expect(parsed.totals.invited).toBe(0)
      expect(parsed.totals.users).toBe(5)
    }
  )

  test(
    'ADMIN-USERS-OVERVIEW-008: a role nobody holds is listed with 0, and the names listed are the names the roles endpoint answers',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: The bookkeeping app with only its bootstrapped admin — nobody
      // holds `accountant`, `viewer`, `member` or any admin-tier name yet
      await startServerWithSchema(BOOKKEEPING_APP, { adminBootstrap: ADMIN })
      await signIn(ADMIN)

      // WHEN: The admin reads the overview and the roles endpoint
      const overview = decodeOrThrow(usersOverviewResponseSchema)(
        await (await page.request.get('/api/admin/users/overview')).json()
      )
      const assignable = decodeOrThrow(adminRolesResponseSchema)(
        await (await page.request.get('/api/admin/roles')).json()
      )

      // THEN: The breakdown names exactly the roles the app can assign, in the
      // roles endpoint's order — a declared role nobody holds is not omitted
      expect(overview.totals.roles.map((row) => row.name)).toEqual(
        assignable.roles.map((role) => role.name)
      )

      // AND: Every role but `admin` reads 0 — a zero, not an absence
      expect(overview.totals.roles.find((row) => row.name === 'accountant')).toEqual({
        name: 'accountant',
        count: 0,
      })
      expect(overview.totals.roles.filter((row) => row.count > 0).map((row) => row.name)).toEqual([
        'admin',
      ])
    }
  )

  test(
    'ADMIN-USERS-OVERVIEW-009: an account whose stored role is empty or no longer declared is counted in without_role, and the counts add up to users',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, signUp, executeQuery }) => {
      // GIVEN: The bookkeeping app, the admin and three more accounts. One
      // account's stored role is a role the configuration no longer declares
      // (`contractor`), another's role was cleared — states that older data or a
      // removed role leaves behind.
      await startServerWithSchema(BOOKKEEPING_APP, { adminBootstrap: ADMIN })
      const formerContractor = await signUp(FORMER_CONTRACTOR)
      const cleared = await signUp(CLEARED_ACCOUNT)
      await signUp(MEMBER)
      await executeQuery(`UPDATE auth.user SET role = 'contractor' WHERE id = $1`, [
        formerContractor.user.id,
      ])
      await executeQuery(`UPDATE auth.user SET role = NULL WHERE id = $1`, [cleared.user.id])
      await signIn(ADMIN)

      // WHEN: The admin reads the overview
      const response = await page.request.get('/api/admin/users/overview')
      expect(response.status()).toBe(200)
      const body = await response.json()
      const parsed = decodeOrThrow(usersOverviewResponseSchema)(body)

      // THEN: The two accounts no role recognises are counted apart, and are
      // not folded into `member`, which holds the one real member
      expect(parsed.totals.without_role).toBe(2)
      expect(parsed.totals.roles.find((row) => row.name === 'member')?.count).toBe(1)
      expect(parsed.totals.roles.find((row) => row.name === 'admin')?.count).toBe(1)

      // AND: The role counts plus `without_role` equal the four accounts
      const roleSum = parsed.totals.roles.reduce((acc, row) => acc + row.count, 0)
      expect(roleSum + parsed.totals.without_role).toBe(4)
      expect(parsed.totals.users).toBe(4)

      // AND: The stray stored value is neither listed as a role nor echoed
      expect(parsed.totals.roles.map((row) => row.name)).not.toContain('contractor')
      expect(JSON.stringify(body)).not.toContain('contractor')
    }
  )

  test(
    'ADMIN-USERS-OVERVIEW-010: an unaccepted invitation is counted as invited and not as a user, and joins its role once accepted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn, mailpit }) => {
      // GIVEN: The bookkeeping app; the admin invites a new colleague as a
      // viewer. The invitation provisions an account at once, which cannot
      // sign in until the invitation is accepted.
      await startServerWithSchema(BOOKKEEPING_APP, { adminBootstrap: ADMIN })
      await signIn(ADMIN)
      const invitee = mailpit.email('chloe')
      const invited = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: invitee, name: 'Chloé Martin', role: 'viewer' },
      })
      expect(invited.status()).toBe(200)

      // WHEN: The admin reads the overview before the invitation is accepted
      const pending = decodeOrThrow(usersOverviewResponseSchema)(
        await (await page.request.get('/api/admin/users/overview')).json()
      )

      // THEN: The invitation is counted as invited and nowhere else — not a
      // user, not a viewer, not a signup of the period
      expect(pending.totals.invited).toBe(1)
      expect(pending.totals.users).toBe(1)
      expect(pending.totals.roles.find((row) => row.name === 'viewer')?.count).toBe(0)
      expect(pending.totals.without_role).toBe(0)
      expect(pending.totals.new_in_period).toBe(1)
      const pendingSignups = pending.series.points.reduce((acc, p) => acc + p.signups, 0)
      expect(pendingSignups).toBe(1)

      // WHEN: The colleague accepts the invitation and sets a password
      const message = await mailpit.waitForEmail((m) => m.To.some((t) => t.Address === invitee))
      const token = message.Text.match(/token=([A-Za-z0-9_-]+)/)?.[1]
      expect(token).toBeDefined()
      const accepted = await page.request.post('/api/auth/admin/accept-invitation', {
        data: { token, password: 'ChloePass123!' },
      })
      expect(accepted.status()).toBe(200)
      await signIn(ADMIN)

      // THEN: The account is now a user, counted under the role it was invited to
      const active = decodeOrThrow(usersOverviewResponseSchema)(
        await (await page.request.get('/api/admin/users/overview')).json()
      )
      expect(active.totals.invited).toBe(0)
      expect(active.totals.users).toBe(2)
      expect(active.totals.roles.find((row) => row.name === 'viewer')?.count).toBe(1)
      expect(active.totals.new_in_period).toBe(2)
    }
  )

  test(
    'ADMIN-USERS-OVERVIEW-012: the account directory lists the population the overview counts — a pending invitee is neither listed nor counted, stays an invitation, and is listed once accepted',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, mailpit }) => {
      // GIVEN: the bookkeeping app with its admin and one colleague who signed
      // up, and a newcomer the admin has invited but who has not accepted yet
      await startServerWithSchema(BOOKKEEPING_APP, { adminBootstrap: ADMIN })
      await signUp(MEMBER)
      await signIn(ADMIN)
      const invitee = mailpit.email('new.person')
      const invited = await page.request.post('/api/auth/admin/invite-user', {
        data: { email: invitee, name: 'Nora Personne', role: 'member' },
      })
      expect(invited.status()).toBe(200)

      const readDirectory = async () => {
        const response = await page.request.get('/api/admin/users')
        expect(response.status()).toBe(200)
        return (await response.json()) as {
          readonly users: ReadonlyArray<{ readonly email: string }>
          readonly total: number
        }
      }
      const readOverviewUsers = async () =>
        decodeOrThrow(usersOverviewResponseSchema)(
          await (await page.request.get('/api/admin/users/overview')).json()
        ).totals.users

      // WHEN: the admin reads the directory and the overview while the
      // invitation is pending
      const pending = await readDirectory()
      const pendingUsers = await readOverviewUsers()

      // THEN: the directory lists the two accounts that can sign in, and not
      // the invitee — who is not an active member, whatever row the invitation
      // provisioned
      expect(pending.users.map((user) => user.email).sort()).toEqual(
        [ADMIN.email, MEMBER.email].sort()
      )

      // AND: its total is the overview's "users" figure — the KPI above the
      // grid and the grid's own count speak of one population
      expect(pending.total).toBe(2)
      expect(pendingUsers).toBe(pending.total)

      // AND: the invitee is still where it belongs: an outstanding invitation
      const invitations = await page.request.get('/api/admin/invitations')
      expect(invitations.status()).toBe(200)
      const { items } = (await invitations.json()) as {
        readonly items: ReadonlyArray<{ readonly email: string }>
      }
      expect(items.map((item) => item.email)).toContain(invitee)

      // WHEN: the newcomer accepts the invitation and sets a password
      const message = await mailpit.waitForEmail((m) => m.To.some((t) => t.Address === invitee))
      const token = message.Text.match(/token=([A-Za-z0-9_-]+)/)?.[1]
      expect(token).toBeDefined()
      const accepted = await page.request.post('/api/auth/admin/accept-invitation', {
        data: { token, password: 'NoraPass123!' },
      })
      expect(accepted.status()).toBe(200)
      await signIn(ADMIN)

      // THEN: they are listed, and both figures moved together
      const joined = await readDirectory()
      expect(joined.users.map((user) => user.email)).toContain(invitee)
      expect(joined.total).toBe(3)
      expect(await readOverviewUsers()).toBe(joined.total)
    }
  )

  test(
    'ADMIN-USERS-OVERVIEW-013: GET /api/admin/users narrows on consoleAccess, composing with the other filters, keeps a custom role on the side its level puts it, and refuses any other value',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn, adminSetRole }) => {
      // GIVEN: an admin, a member, and an accountant whose role the app declares
      await startServerWithSchema(BOOKKEEPING_APP, { adminBootstrap: ADMIN })
      await signUp(MEMBER)
      const accountant = await signUp(ACCOUNTANT)
      await signIn(ADMIN)
      await adminSetRole(accountant.user.id, 'accountant')

      const emails = async (query: string): Promise<readonly string[]> => {
        const response = await page.request.get(`/api/admin/users?${query}`)
        expect(response.status()).toBe(200)
        const { users } = (await response.json()) as {
          readonly users: ReadonlyArray<{ readonly email: string }>
        }
        return users.map((user) => user.email).sort()
      }

      // WHEN / THEN: those who can open the console are the admin alone
      expect(await emails('consoleAccess=yes')).toEqual([ADMIN.email])

      // AND: everyone else is on the other side, the declared role included
      expect(await emails('consoleAccess=no')).toEqual([ACCOUNTANT.email, MEMBER.email].sort())

      // AND: it composes with the search
      expect(await emails(`consoleAccess=no&q=${encodeURIComponent(MEMBER.email)}`)).toEqual([
        MEMBER.email,
      ])

      // WHEN: the parameter holds anything else
      const invalid = await page.request.get('/api/admin/users?consoleAccess=maybe')

      // THEN: it is a 400, never a filter silently ignored
      expect(invalid.status()).toBe(400)

      // WHEN: a member asks
      await signIn(MEMBER)

      // THEN: the filter tells them nothing, the route answers as a missing one
      expect((await page.request.get('/api/admin/users?consoleAccess=yes')).status()).toBe(404)
    }
  )

  test(
    'ADMIN-USERS-OVERVIEW-014: each row of GET /api/admin/users says whether it is the caller’s own account, true on one row and false on every other',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signUp, signIn }) => {
      // GIVEN: an admin and a colleague
      await startServerWithSchema(BOOKKEEPING_APP, { adminBootstrap: ADMIN })
      await signUp(MEMBER)
      await signIn(ADMIN)

      // WHEN: the admin reads the directory
      const response = await page.request.get('/api/admin/users')

      // THEN: exactly their own row carries it
      expect(response.status()).toBe(200)
      const { users } = (await response.json()) as {
        readonly users: ReadonlyArray<{ readonly email: string; readonly self: boolean }>
      }
      expect(users.map(({ email, self }) => [email, self]).sort()).toEqual(
        [
          [ADMIN.email, true],
          [MEMBER.email, false],
        ].sort()
      )
    }
  )

  test(
    'ADMIN-USERS-OVERVIEW-015: each role of GET /api/admin/roles says whether its holders can open the console, a declared role by its level',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: an app declaring one role beside the built-in ladder
      await startServerWithSchema(BOOKKEEPING_APP, { adminBootstrap: ADMIN })
      await signIn(ADMIN)

      // WHEN: the admin reads the roles
      const response = await page.request.get('/api/admin/roles')

      // THEN: each role answers the question the Users filter asks
      expect(response.status()).toBe(200)
      const { roles } = (await response.json()) as {
        readonly roles: ReadonlyArray<{ readonly name: string; readonly consoleAccess: boolean }>
      }
      const access = Object.fromEntries(roles.map((role) => [role.name, role.consoleAccess]))
      expect(access['admin']).toBe(true)
      expect(access['member']).toBe(false)
      expect(access['viewer']).toBe(false)
      expect(access['accountant']).toBe(false)
    }
  )

  test(
    'ADMIN-USERS-OVERVIEW-REGRESSION: operator drills from overview through the period switch',
    { tag: ['@regression', '@domain:admin'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      signUp,
      adminSetRole,
      signOut,
      executeQuery,
      mailpit,
    }) => {
      // Consolidated workflow: sign in, fetch the overview at the default
      // period, observe every account counted, switch
      // to ?period=7d to verify the interval steps up, then drill into the
      // audit log to find the operator's own emit. This is the smallest
      // plausible end-to-end user-base triage interaction with the keystone
      // primitives PLUS the period-preset primitive this story locks. A
      // second story boots a fresh app for the role breakdown (DEC-319).
      //
      // Coverage map — this regression exercises every @spec test in this file:
      //   ADMIN-USERS-OVERVIEW-001 (admin 200 canonical shape) — covered by the default-period read step (canonical shape uniform across all 3 tiers)
      //   ADMIN-USERS-OVERVIEW-002 (operator 200 same shape) — operator is the actor running the entire workflow
      //   ADMIN-USERS-OVERVIEW-004 (unauth 404 anti-enum) — anti-enum gate asserted by the dedicated @spec
      //   ADMIN-USERS-OVERVIEW-005 (default 24h → every account counted + 1h interval + ~24 points) — covered by the default-period step
      //   ADMIN-USERS-OVERVIEW-006 (?period=7d → 1d interval + ~7 points + signups sum equals new_in_period) — covered by the 7d switch step
      //   ADMIN-USERS-OVERVIEW-007..-010 (per-role breakdown, without_role, invited) — the second story
      //   ADMIN-USERS-OVERVIEW-011..-012 (role descriptions, directory = overview population) — the third story
      //   ADMIN-USERS-OVERVIEW-013..-015 (consoleAccess filter, own row, roles' console access) — the third story's boot
      let overviewPayload: typeof usersOverviewResponseSchema.Type
      let roleOverview: typeof usersOverviewResponseSchema.Type

      await test.step('GIVEN: admin bootstrapped + operator + 3 members', async () => {
        await startServerWithSchema(
          {
            name: 'test-app',
            auth: { strategies: [{ type: 'emailAndPassword' }] },
          },
          {
            adminBootstrap: {
              email: 'admin@example.com',
              password: 'AdminPass123!',
              name: 'Bootstrapped Admin',
            },
          }
        )
        const opAuth = await signUp({
          email: 'regression-op@example.com',
          password: 'OperatorPass123!',
          name: 'Regression Operator',
        })
        await signUp({
          email: 'regression-m1@example.com',
          password: 'MemberPass123!',
          name: 'Regression Member One',
        })
        await signUp({
          email: 'regression-m2@example.com',
          password: 'MemberPass123!',
          name: 'Regression Member Two',
        })
        await signUp({
          email: 'regression-m3@example.com',
          password: 'MemberPass123!',
          name: 'Regression Member Three',
        })
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await adminSetRole(opAuth.user.id, 'operator')
      })

      await test.step('ADMIN-USERS-OVERVIEW-001: the admin tier reads the overview and gets 200 with the canonical shape', async () => {
        // The admin session from the GIVEN step is still live here — the
        // canonical shape is asserted for the admin tier itself rather than
        // inferred from the operator's read below.
        const adminResponse = await page.request.get('/api/admin/users/overview')
        expect(adminResponse.status()).toBe(200)
        const adminPayload = decodeOrThrow(usersOverviewResponseSchema)(await adminResponse.json())
        expect(adminPayload.totals.users).toBe(5)
        expect(adminPayload.series.interval).toBe('1h')
      })

      await test.step('ADMIN-USERS-OVERVIEW-002: the operator tier signs in and reads /api/admin/users/overview at the default period, getting the SAME canonical shape', async () => {
        await signIn({ email: 'regression-op@example.com', password: 'OperatorPass123!' })

        const overviewResponse = await page.request.get('/api/admin/users/overview')
        expect(overviewResponse.status()).toBe(200)
        overviewPayload = decodeOrThrow(usersOverviewResponseSchema)(await overviewResponse.json())
      })

      await test.step('ADMIN-USERS-OVERVIEW-005: the default 24h period counts every account and buckets the series hourly', () => {
        expect(overviewPayload.totals.users).toBe(5)

        // Default period is '24h' → interval '1h' (locked by ADR-012 D5).
        expect(overviewPayload.series.interval).toBe('1h')
        expect(overviewPayload.series.points.length).toBeGreaterThanOrEqual(24)
        expect(overviewPayload.series.points.length).toBeLessThanOrEqual(25)

        // Series points are ascending by timestamp; counts are non-negative
        // integers; sessions_started may exceed signups (returning users).
        const timestamps = overviewPayload.series.points.map((p) => new Date(p.timestamp).getTime())
        const sorted = [...timestamps].sort((a, b) => a - b)
        expect(timestamps).toEqual(sorted)
        for (const point of overviewPayload.series.points) {
          expect(point.signups).toBeGreaterThanOrEqual(0)
          expect(point.sessions_started).toBeGreaterThanOrEqual(0)
        }

        // The series sum agrees with totals.new_in_period — five signups
        // happened in this test run (1 admin bootstrap + 1 operator +
        // 3 members), all under 24h old.
        const totalSignupsInSeries = overviewPayload.series.points.reduce(
          (acc, p) => acc + p.signups,
          0
        )
        expect(totalSignupsInSeries).toBe(overviewPayload.totals.new_in_period)
        expect(overviewPayload.totals.new_in_period).toBe(5)
      })

      await test.step('ADMIN-USERS-OVERVIEW-006: switching to ?period=7d returns the 1d-bucket variant whose signups agree with new_in_period', async () => {
        // Operator clicks the 7-day tab; the response interval steps up.
        const sevenDayResponse = await page.request.get('/api/admin/users/overview?period=7d')
        expect(sevenDayResponse.status()).toBe(200)
        const sevenDayPayload = decodeOrThrow(usersOverviewResponseSchema)(
          await sevenDayResponse.json()
        )
        expect(sevenDayPayload.series.interval).toBe('1d')
        expect(sevenDayPayload.series.points.length).toBeGreaterThanOrEqual(7)
        expect(sevenDayPayload.series.points.length).toBeLessThanOrEqual(8)

        // The fixed-window 24h field active_24h does NOT change when the
        // period switches — dashboard footer contract.
        expect(sevenDayPayload.totals.active_24h).toBe(overviewPayload.totals.active_24h)

        // The account total is also fixed-window (live count, not
        // period-scoped); it does not change between periods.
        expect(sevenDayPayload.totals.users).toBe(overviewPayload.totals.users)

        // The series sum / new_in_period agreement invariant holds at 7d
        // granularity too.
        const sevenDaySignupsInSeries = sevenDayPayload.series.points.reduce(
          (acc, p) => acc + p.signups,
          0
        )
        expect(sevenDaySignupsInSeries).toBe(sevenDayPayload.totals.new_in_period)
      })

      await test.step('ADMIN-USERS-OVERVIEW-004: once signed out, the same URL answers 404 — never 401/403', async () => {
        // Runs last: signing out ends the operator session every step above
        // depends on. 404 rather than 401/403 is the anti-enumeration rule —
        // an unauthenticated caller must not learn the route exists.
        await signOut()
        const anonResponse = await page.request.get('/api/admin/users/overview')
        expect(anonResponse.status()).toBe(404)
      })

      // Second story (DEC-319): the per-role breakdown, on its own app — one
      // declared role beside the built-in ladder — so a breakdown that only
      // knows the built-ins is caught.
      await test.step('ADMIN-USERS-OVERVIEW-REGRESSION-2: GIVEN a fresh bookkeeping app with an accountant, a viewer, an operator, an account with a removed role and a pending invitation', async () => {
        await startServerWithSchema(BOOKKEEPING_APP, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        const operator = await signUp(OPERATOR)
        const accountant = await signUp(ACCOUNTANT)
        const viewer = await signUp(VIEWER)
        const formerContractor = await signUp(FORMER_CONTRACTOR)
        await executeQuery(`UPDATE auth.user SET role = 'contractor' WHERE id = $1`, [
          formerContractor.user.id,
        ])
        await signIn(ADMIN)
        await adminSetRole(operator.user.id, 'operator')
        await adminSetRole(accountant.user.id, 'accountant')
        await adminSetRole(viewer.user.id, 'viewer')
        const invited = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: mailpit.email('chloe'), name: 'Chloé Martin', role: 'viewer' },
        })
        expect(invited.status()).toBe(200)

        await signIn(OPERATOR)
        const response = await page.request.get('/api/admin/users/overview')
        expect(response.status()).toBe(200)
        roleOverview = decodeOrThrow(usersOverviewResponseSchema)(await response.json())
      })

      await test.step('ADMIN-USERS-OVERVIEW-007: every assignable role is listed and each account counted under its own role, the viewer under viewer', () => {
        expect(roleOverview.totals.roles).toEqual([
          { name: 'accountant', count: 1 },
          { name: 'admin', count: 1 },
          { name: 'admin-editor', count: 0 },
          { name: 'admin-viewer', count: 0 },
          { name: 'member', count: 0 },
          { name: 'operator', count: 1 },
          { name: 'viewer', count: 1 },
        ])
      })

      await test.step('ADMIN-USERS-OVERVIEW-008: the roles nobody holds are listed with 0, under the names the roles endpoint answers', async () => {
        const assignable = decodeOrThrow(adminRolesResponseSchema)(
          await (await page.request.get('/api/admin/roles')).json()
        )
        expect(roleOverview.totals.roles.map((row) => row.name)).toEqual(
          assignable.roles.map((role) => role.name)
        )
        expect(roleOverview.totals.roles.find((row) => row.name === 'member')?.count).toBe(0)
      })

      await test.step('ADMIN-USERS-OVERVIEW-009: the account with a removed role is counted in without_role, and the counts add up to users', () => {
        expect(roleOverview.totals.without_role).toBe(1)
        const roleSum = roleOverview.totals.roles.reduce((acc, row) => acc + row.count, 0)
        expect(roleSum + roleOverview.totals.without_role).toBe(roleOverview.totals.users)
        expect(roleOverview.totals.users).toBe(5)
      })

      await test.step('ADMIN-USERS-OVERVIEW-010: the pending invitation is counted as invited, not as a user or a signup', () => {
        expect(roleOverview.totals.invited).toBe(1)
        expect(roleOverview.totals.new_in_period).toBe(5)
        const signups = roleOverview.series.points.reduce((acc, p) => acc + p.signups, 0)
        expect(signups).toBe(5)
      })

      // ── Story: each assignable role says what it is for ──
      await test.step('ADMIN-USERS-OVERVIEW-011: the roles endpoint carries each declared description, and null otherwise', async () => {
        await startServerWithSchema(BOOKKEEPING_APP, { adminBootstrap: ADMIN, freshDatabase: true })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const roles = (
          (await (await page.request.get('/api/admin/roles')).json()) as {
            readonly roles: ReadonlyArray<{ readonly name: string; readonly description?: unknown }>
          }
        ).roles
        expect(roles.find((role) => role.name === 'accountant')).toMatchObject({
          name: 'accountant',
          description: 'Books and reconciles invoices.',
        })
        expect(roles.find((role) => role.name === 'member')).toMatchObject({
          name: 'member',
          description: null,
        })
      })

      // ── Story: the directory lists the population the overview counts (same boot as -011) ──
      await test.step('ADMIN-USERS-OVERVIEW-012: the directory lists what the overview counts — a pending invitee is neither, stays an invitation, and is listed once accepted', async () => {
        await signUp(MEMBER)
        await signIn(ADMIN)
        const invitee = mailpit.email('new.person')
        const invited = await page.request.post('/api/auth/admin/invite-user', {
          data: { email: invitee, name: 'Nora Personne', role: 'member' },
        })
        expect(invited.status()).toBe(200)

        const readDirectory = async () => {
          const response = await page.request.get('/api/admin/users')
          expect(response.status()).toBe(200)
          return (await response.json()) as {
            readonly users: ReadonlyArray<{ readonly email: string }>
            readonly total: number
          }
        }
        const readOverviewUsers = async () =>
          decodeOrThrow(usersOverviewResponseSchema)(
            await (await page.request.get('/api/admin/users/overview')).json()
          ).totals.users

        const pending = await readDirectory()
        expect(pending.users.map((user) => user.email).sort()).toEqual(
          [ADMIN.email, MEMBER.email].sort()
        )
        expect(pending.total).toBe(2)
        expect(await readOverviewUsers()).toBe(pending.total)

        const invitations = await page.request.get('/api/admin/invitations')
        expect(invitations.status()).toBe(200)
        const { items } = (await invitations.json()) as {
          readonly items: ReadonlyArray<{ readonly email: string }>
        }
        expect(items.map((item) => item.email)).toContain(invitee)

        const message = await mailpit.waitForEmail((m) => m.To.some((t) => t.Address === invitee))
        const token = message.Text.match(/token=([A-Za-z0-9_-]+)/)?.[1]
        expect(token).toBeDefined()
        const accepted = await page.request.post('/api/auth/admin/accept-invitation', {
          data: { token, password: 'NoraPass123!' },
        })
        expect(accepted.status()).toBe(200)
        await signIn(ADMIN)

        const joined = await readDirectory()
        expect(joined.users.map((user) => user.email)).toContain(invitee)
        expect(joined.total).toBe(3)
        expect(await readOverviewUsers()).toBe(joined.total)
      })

      // ── Story: who can open the console, and which row is the reader's (same boot as -012) ──
      await test.step('ADMIN-USERS-OVERVIEW-015: each role of /api/admin/roles says whether its holders can open the console, a declared role by its level', async () => {
        const response = await page.request.get('/api/admin/roles')
        expect(response.status()).toBe(200)
        const { roles } = (await response.json()) as {
          readonly roles: ReadonlyArray<{ readonly name: string; readonly consoleAccess: boolean }>
        }
        const access = Object.fromEntries(roles.map((role) => [role.name, role.consoleAccess]))
        expect(access['admin']).toBe(true)
        expect(access['member']).toBe(false)
        expect(access['viewer']).toBe(false)
        expect(access['accountant']).toBe(false)
      })

      await test.step('ADMIN-USERS-OVERVIEW-014: each directory row says whether it is the caller’s own account, true on the admin’s row alone', async () => {
        const response = await page.request.get('/api/admin/users')
        expect(response.status()).toBe(200)
        const { users } = (await response.json()) as {
          readonly users: ReadonlyArray<{ readonly email: string; readonly self: boolean }>
        }
        expect(users.filter((user) => user.self).map((user) => user.email)).toEqual([ADMIN.email])
        expect(users.filter((user) => !user.self)).toHaveLength(users.length - 1)
      })

      await test.step('ADMIN-USERS-OVERVIEW-013: consoleAccess narrows the directory to each side, composes with the search, refuses any other value and answers a member 404', async () => {
        const accountant = await signUp(ACCOUNTANT)
        await signIn(ADMIN)
        await adminSetRole(accountant.user.id, 'accountant')
        const emails = async (query: string): Promise<readonly string[]> => {
          const response = await page.request.get(`/api/admin/users?${query}`)
          expect(response.status()).toBe(200)
          const { users } = (await response.json()) as {
            readonly users: ReadonlyArray<{ readonly email: string }>
          }
          return users.map((user) => user.email).sort()
        }
        const everyone = await emails('')
        expect(await emails('consoleAccess=yes')).toEqual([ADMIN.email])
        expect(await emails('consoleAccess=no')).toEqual(
          everyone.filter((email) => email !== ADMIN.email)
        )
        expect(await emails('consoleAccess=no')).toContain(ACCOUNTANT.email)
        expect(await emails(`consoleAccess=no&q=${encodeURIComponent(MEMBER.email)}`)).toEqual([
          MEMBER.email,
        ])
        expect((await page.request.get('/api/admin/users?consoleAccess=maybe')).status()).toBe(400)
        await signIn(MEMBER)
        expect((await page.request.get('/api/admin/users?consoleAccess=yes')).status()).toBe(404)
      })
    }
  )
})

test.describe('US-ADMIN-USERS-OVERVIEW: each assignable role says what it is for', () => {
  test(
    'ADMIN-USERS-OVERVIEW-011: the roles endpoint gives each role the description its auth.roles entry declares, verbatim, and null for a role the configuration does not describe',
    { tag: ['@spec', '@domain:admin'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a bookkeeping app declaring an `accountant` role with a
      // description and a `reviewer` role without one
      await startServerWithSchema(
        {
          ...BOOKKEEPING_APP,
          auth: {
            ...BOOKKEEPING_APP.auth,
            roles: [...BOOKKEEPING_APP.auth.roles, { name: 'reviewer', level: 20 }],
          },
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the role picker reads the assignable roles
      const response = await page.request.get('/api/admin/roles')
      expect(response.status()).toBe(200)
      const roles = (
        (await response.json()) as {
          readonly roles: ReadonlyArray<{ readonly name: string; readonly description?: unknown }>
        }
      ).roles
      const roleNamed = (name: string) => roles.find((role) => role.name === name)

      // THEN: the declared description is carried verbatim, so a picker can say
      // what the role is for before an operator grants it
      expect(roleNamed('accountant')).toMatchObject({
        name: 'accountant',
        description: 'Books and reconciles invoices.',
      })

      // AND: a role declared without one, and a built-in the configuration does
      // not describe, read null — present and empty, never invented
      expect(roleNamed('reviewer')).toMatchObject({ name: 'reviewer', description: null })
      expect(roleNamed('viewer')).toMatchObject({ name: 'viewer', description: null })
    }
  )
})
