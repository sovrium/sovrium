/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E Tests for the BOUNDED READ of the admin Utilisateurs directory —
 * `GET /api/admin/users` honouring `?page` / `?limit` / `?sort` / `?format=csv`.
 *
 * Source: src/presentation/api/admin/users-routes.ts
 *
 * SPLIT OUT of `specs/admin/dashboard/data-users.spec.ts`, which owns the
 * directory SURFACE (the Consoles-as-Config conversion) and the directory
 * ENDPOINT's identity contract (who may read it, and what a row carries). The
 * query-parameter contract asserted here is a story of its own.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminUsersDirectoryResponseSchema } from '@/domain/models/api/admin/users'
import { items, usersDirectory } from '@/specs/admin/_items'
import { test, expect } from '@/specs/fixtures'
import { seedDirectoryAccounts } from '@/specs/fixtures/auth-accounts'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }
const ENDUSER = { email: 'enduser@example.com', password: 'UserPass123!', name: 'App User' }

/**
 * The auth-enabled app whose dashboard auto-mounts (ADR-021) — the SURFACE
 * fixture, used by the pager spec that drives `/_admin/users` in the browser.
 * The same as the `usersApp` in `data-users.spec.ts` so the two files exercise the same
 * app shape.
 */
const usersApp = {
  name: 'admin-dashboard-data-users-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/** The ENDPOINT fixture — the same shape, distinct app name. */
const adminTierApp = {
  name: 'admin-dashboard-users-endpoint-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
} as const

/**
 * The Users directory's accounts as drawn: a table row per account from the
 * `sm` breakpoint up, an item below it (DEC-1689 point 6), each carrying the
 * account's id.
 */
const accountItems = (page: Page): Locator => items(usersDirectory(page))

/** Three accounts whose names and e-mails deliberately do not share substrings. */
const SEARCH_ACCOUNTS = [
  { email: 'a.okonkwo@example.com', password: 'UserPass123!', name: 'Adaeze Okonkwo' },
  { email: 'b.lindqvist@example.com', password: 'UserPass123!', name: 'Bjorn Lindqvist' },
  { email: 'c.matsumoto@example.com', password: 'UserPass123!', name: 'Chiyo Matsumoto' },
] as const
/**
 * PAGINATION, EXPORT AND SORT — what the directory's controls ask of `GET
 * /api/admin/users`.
 *
 * The Users surface declares a page size of 25 and a toolbar with search, export and
 * sort; the island renders the matching controls and sends the parameters.
 * `manualPagination` and `manualSorting` stop the island from slicing or sorting
 * client-side, so the ENDPOINT has to honour `page`, `limit`, `sort` and `format=csv`:
 *
 * - PAGER: an endpoint that ignored `page` would let the pager relabel itself over an
 *   unchanged body.
 *
 * - EXPORT: the toolbar navigates the browser to `/api/admin/users?format=csv`, so the
 *   answer has to be a CSV download rather than JSON in the tab.
 *
 * - SORT: a column-header click re-queries, and has to get a different order back.
 *
 * WHAT THE NEIGHBOURING SPECS DO NOT SAY. `-011` asserts the directory returns every
 * account against a two-account fixture, where a page size of 25 is indistinguishable
 * from no paging at all. And `-SYSTEM-ACTION-004` asserts the export by waiting on the
 * REQUEST URL and never reading the RESPONSE. This batch reads the effect.
 */
/**
 * 30 accounts — comfortably above the 25 page size, which is the only population
 * where a broken pager is distinguishable from a working one.
 *
 * Seeded DIRECTLY into the auth table, not through `signUp`. `/api/auth/sign-up/email`
 * is capped at 20 requests per window, so a 30-account loop 429s on the 21st
 * every time — deterministically, and identically when the spec runs alone. The
 * full rationale and the two rejected alternatives are on `seedDirectoryAccounts`.
 *
 * These rows are directory-shaped and cannot sign in (no credential row); every
 * assertion below is read-side, which is exactly the case the helper is for.
 */
const PAGING_ACCOUNT_COUNT = 30

test.describe('US-ADMIN-DASHBOARD-DATA-USERS-PAGING: the directory paginates, exports and sorts for real', () => {
  test(
    'ADMIN-DASHBOARD-DATA-USERS-026: GET /api/admin/users honours ?page and ?limit — a page carries at most `limit` rows and page 2 differs from page 1',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: 30 seeded accounts plus the operator — 31 rows over a 25 page size
      await startServerWithSchema(adminTierApp, { adminBootstrap: ADMIN })
      await seedDirectoryAccounts(executeQuery, PAGING_ACCOUNT_COUNT, { prefix: 'paging' })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // POSITIVE CONTROL, and it is load-bearing. Every assertion below is
      // satisfied by a directory holding ONE row: "at most 10" and "the two
      // pages do not overlap" are both trivially true of a single admin account
      // and an empty page 2. So the seed reaching the ENDPOINT — not merely the
      // database — has to be proven before the paging assertions mean anything.
      const all = await page.request.get('/api/admin/users?limit=200')
      const allBody = decodeOrThrow(adminUsersDirectoryResponseSchema)(await all.json())
      expect(allBody.users.length).toBeGreaterThan(PAGING_ACCOUNT_COUNT)

      // WHEN: the operator reads the first page of 10
      const first = await page.request.get('/api/admin/users?page=1&limit=10')
      expect(first.status()).toBe(200)
      const firstBody = decodeOrThrow(adminUsersDirectoryResponseSchema)(await first.json())

      // THEN: the page carries EXACTLY `limit` rows. Exactly, not "at most" —
      // with 31 accounts in the directory a correct implementation fills the
      // page, and `<=` would also accept the whole-directory-in-one-response
      // behaviour this test exists to reject.
      expect(firstBody.users).toHaveLength(10)

      // WHEN: the operator turns to page 2
      const second = await page.request.get('/api/admin/users?page=2&limit=10')
      expect(second.status()).toBe(200)
      const secondBody = decodeOrThrow(adminUsersDirectoryResponseSchema)(await second.json())

      // THEN: page 2 is a full, DIFFERENT slice — no row appears on both pages.
      expect(secondBody.users).toHaveLength(10)
      const firstIds = new Set(firstBody.users.map((u) => u.id))
      const overlap = secondBody.users.filter((u) => firstIds.has(u.id))
      expect(overlap).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-027: the directory pager never claims a range it did not paint — 30+ accounts render one page of rows, not the whole population',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: 30 seeded accounts + the operator on the directory page, whose
      // surface declares pagination { pageSize: 25 }
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await seedDirectoryAccounts(executeQuery, PAGING_ACCOUNT_COUNT, { prefix: 'paging' })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')
      await expect(page.locator('[data-component-type="data-table"]')).toBeVisible()

      // POSITIVE CONTROL: the directory really holds more than one page, so
      // "paints at most 25 rows" below is a statement about paging rather than
      // one that a near-empty directory would satisfy on its own.
      const all = await page.request.get('/api/admin/users?limit=200')
      expect(
        decodeOrThrow(adminUsersDirectoryResponseSchema)(await all.json()).users.length
      ).toBeGreaterThan(25)

      // WHEN: the first page settles (one table row per account from the `sm`
      // breakpoint up, one item below it: DEC-1689 point 6)
      const accounts = accountItems(page)
      await expect(accounts.first()).toBeVisible()

      // THEN: the list paints at most one page of accounts. A pager that says
      // "1–25 of 31" above 31 painted accounts is not a cosmetic slip: it tells
      // the operator the list is complete when it is, and tells them it is paged
      // when it is not — both readings are wrong at once.
      const painted = await accounts.count()
      expect(painted).toBeLessThanOrEqual(25)

      // AND: turning the page actually changes what is painted. Capturing the
      // first account before and after is what separates a real page turn from
      // a relabelled pager over an unchanged body.
      const firstAccountBefore = await accounts.first().getAttribute('data-row-id')
      await page.getByRole('button', { name: /Next/i }).click()
      await expect(accounts.first()).not.toHaveAttribute('data-row-id', firstAccountBefore!)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-028: GET /api/admin/users?format=csv answers text/csv with a download filename — not the JSON body the browser navigated to',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: an operator and one app user, so the export has real content
      await startServerWithSchema(adminTierApp, { adminBootstrap: ADMIN })
      await signUp(ENDUSER)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the export URL the toolbar navigates to is fetched
      const res = await page.request.get('/api/admin/users?format=csv')

      // THEN: it is a CSV download. `-SYSTEM-ACTION-004` already proves the
      // browser ASKS for `format=csv`; this proves something CSV comes back.
      // Without a Content-Disposition the browser renders the payload in the tab
      // instead of saving it, and the whole console navigates away to a page of raw
      // JSON.
      expect(res.status()).toBe(200)
      expect(res.headers()['content-type']).toMatch(/text\/csv/)
      expect(res.headers()['content-disposition']).toMatch(/attachment/)
      expect(res.headers()['content-disposition']).toMatch(/filename=/)

      // AND: the body is a CSV table — a header row naming the projected columns,
      // and a row per account.
      const body = await res.text()
      expect(body).toMatch(/^[^\n]*\bemail\b/i)
      expect(body).toContain(ENDUSER.email)
    }
  )

  test(
    'ADMIN-DASHBOARD-DATA-USERS-029: GET /api/admin/users?sort=email:desc reverses the row order — a column-header sort is not inert',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp }) => {
      // GIVEN: three accounts whose e-mails sort unambiguously
      await startServerWithSchema(adminTierApp, { adminBootstrap: ADMIN })
      for (const account of SEARCH_ACCOUNTS) await signUp(account)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator sorts ascending, then descending — the exact
      // `field:direction` param the grid's column header emits
      // (`buildSortParam`, `islands/hooks/use-records-query.ts:75`)
      const asc = await page.request.get('/api/admin/users?sort=email:asc')
      const desc = await page.request.get('/api/admin/users?sort=email:desc')
      expect(asc.status()).toBe(200)
      expect(desc.status()).toBe(200)

      const ascEmails = decodeOrThrow(adminUsersDirectoryResponseSchema)(
        await asc.json()
      ).users.map((u) => u.email)
      const descEmails = decodeOrThrow(adminUsersDirectoryResponseSchema)(
        await desc.json()
      ).users.map((u) => u.email)

      // THEN: ascending is genuinely ascending, and descending is its reverse.
      // Two identical bodies would mean a sort arrow over an unchanged list.
      expect(ascEmails).toEqual([...ascEmails].sort())
      expect(descEmails).toEqual([...ascEmails].reverse())
    }
  )

  // -- REGRESSION-3 (@regression) — the bounded read: paging, CSV export and sort. --
  test(
    'ADMIN-DASHBOARD-DATA-USERS-REGRESSION-3: an operator pages through a directory larger than one page, sorts it, and exports it as a real CSV download',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      await startServerWithSchema(usersApp, { adminBootstrap: ADMIN })
      await seedDirectoryAccounts(executeQuery, PAGING_ACCOUNT_COUNT, { prefix: 'paging' })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-026: ?page / ?limit slice the directory into disjoint pages', async () => {
        const first = decodeOrThrow(adminUsersDirectoryResponseSchema)(
          await (await page.request.get('/api/admin/users?page=1&limit=10')).json()
        )
        const second = decodeOrThrow(adminUsersDirectoryResponseSchema)(
          await (await page.request.get('/api/admin/users?page=2&limit=10')).json()
        )
        expect(first.users).toHaveLength(10)
        expect(second.users).toHaveLength(10)
        const firstIds = new Set(first.users.map((u) => u.id))
        expect(second.users.filter((u) => firstIds.has(u.id))).toEqual([])
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-027: the list paints one page of accounts, and Next repaints it', async () => {
        await page.goto('/_admin/users')
        const accounts = accountItems(page)
        await expect(accounts.first()).toBeVisible()
        expect(await accounts.count()).toBeLessThanOrEqual(25)
        const before = await accounts.first().getAttribute('data-row-id')
        await page.getByRole('button', { name: /Next/i }).click()
        await expect(accounts.first()).not.toHaveAttribute('data-row-id', before!)
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-029: ?sort=email:desc reverses the order', async () => {
        // `limit=200` is load-bearing here, and its absence is a trap worth
        // naming: this directory holds 31 accounts, so an UNPAGED request
        // returns the first 25 of each ordering — and the first 25 ascending is
        // not the reverse of the first 25 descending. Comparing two default
        // pages fails against a CORRECT implementation. Sorting is a whole-set
        // property, so the comparison has to see the whole set.
        const asc = decodeOrThrow(adminUsersDirectoryResponseSchema)(
          await (await page.request.get('/api/admin/users?sort=email:asc&limit=200')).json()
        ).users.map((u) => u.email)
        const desc = decodeOrThrow(adminUsersDirectoryResponseSchema)(
          await (await page.request.get('/api/admin/users?sort=email:desc&limit=200')).json()
        ).users.map((u) => u.email)
        expect(asc.length).toBeGreaterThan(PAGING_ACCOUNT_COUNT)
        expect(asc).toEqual([...asc].sort())
        expect(desc).toEqual([...asc].reverse())
      })

      await test.step('ADMIN-DASHBOARD-DATA-USERS-028: ?format=csv is a CSV attachment, not JSON', async () => {
        const res = await page.request.get('/api/admin/users?format=csv')
        expect(res.headers()['content-type']).toMatch(/text\/csv/)
        expect(res.headers()['content-disposition']).toMatch(/attachment/)
        expect(await res.text()).toMatch(/^[^\n]*\bemail\b/i)
      })
    }
  )
})
