/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { recordAggregateAnswers } from '@/specs/helpers/aggregate-reads'
import type { ExecuteQueryFn } from '@/specs/fixtures'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for PUBLIC (anonymous) read of a `read: all` table.
 *
 * Source story: docs/user-stories/as-developer/tables/permissions/public-anonymous-read.md
 *   → US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ
 * Decision: DEC-059
 *
 * `permissions.read: 'all'` is documented as "Everyone (including unauthenticated
 * users)", and `hasReadPermission` grants it for any role. An anonymous GET on a table whose
 * resolved `read` is `'all'` reaches the read
 * handler, so a public `table` (events list, blog index) draws its rows for
 * anonymous visitors. Scope is tight — reads only, opt-in per table; non-public
 * tables and writes answer 401.
 *
 * Requests run WITHOUT any `createAuthenticated*` fixture, so `page` / `request`
 * are anonymous.
 */

// One app: a PUBLIC `events` table (read: all) + a PRIVATE `private_notes` table
// (read: [admin]) + a public `/` page whose table binds the events table.
const publicReadApp = {
  name: 'public-read-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'events',
      // Public read: the / page lists events without sign-in; writes stay with the team.
      permissions: {
        read: 'all' as const,
        create: ['admin'] as readonly string[],
        update: ['admin'] as readonly string[],
        delete: ['admin'] as readonly string[],
      },
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'event_date', type: 'date' as const },
      ],
    },
    {
      name: 'private_notes',
      // NOT public — anonymous must still be 401'd (anti-enumeration preserved).
      permissions: { read: ['admin'] as readonly string[] },
      fields: [{ name: 'body', type: 'single-line-text' as const }],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Upcoming events', description: 'Public events list' },
      components: [
        {
          type: 'table' as const,
          dataSource: {
            table: 'events',
            sort: [{ field: 'event_date', direction: 'asc' as const }],
          },
          columns: [{ field: 'name' }, { field: 'event_date' }],
          emptyMessage: 'Nothing scheduled right now.',
        },
      ],
    },
  ],
} as const

test.describe('US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ: public anonymous read of a read:all table', () => {
  // ==========================================================================
  // @spec tests
  // ==========================================================================

  test(
    'APP-TABLES-PUBLIC-READ-001: anonymous GET list on a read:all table returns 200 with the rows',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a read:all `events` table with two rows, and NO authenticated session
      await startServerWithSchema(publicReadApp)
      await executeQuery(
        `INSERT INTO events (name, event_date) VALUES ('Launch party', '2026-02-01'), ('Workshop', '2026-03-15')`
      )

      // WHEN: an anonymous visitor lists the records
      const response = await request.get('/api/tables/events/records')

      // THEN: the read:all grant admits the anonymous caller (200, not 401), and the
      // rows come back — the documented "all = everyone incl. unauthenticated".
      expect(response.status()).toBe(200)
      const body = await response.json()
      const rows = (body.records ?? body.data ?? body.rows ?? body) as ReadonlyArray<{
        readonly fields: { readonly name: string }
      }>
      const names = rows.map((r) => r.fields.name)
      expect(names).toContain('Launch party')
      expect(names).toContain('Workshop')
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-002: anonymous GET single record on a read:all table returns 200',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a read:all `events` table with one row whose id we capture
      await startServerWithSchema(publicReadApp)
      const inserted = await executeQuery(
        `INSERT INTO events (name, event_date) VALUES ('Launch party', '2026-02-01') RETURNING id`
      )
      const id = inserted.rows[0].id

      // WHEN: an anonymous visitor reads that single record
      const response = await request.get(`/api/tables/events/records/${id}`)

      // THEN: the single-record read is also public (200)
      expect(response.status()).toBe(200)
      const record = await response.json()
      expect(JSON.stringify(record)).toContain('Launch party')
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-003: anonymous GET on a table WITHOUT a public read grant still returns 401',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the same app, whose `private_notes` table is read:[admin] (not public)
      await startServerWithSchema(publicReadApp)
      await executeQuery(`INSERT INTO private_notes (body) VALUES ('internal only')`)

      // WHEN: an anonymous visitor tries to read the private table
      const response = await request.get('/api/tables/private_notes/records')

      // THEN: public read is opt-in — a non-`all` table still 401s the anonymous caller.
      expect(response.status()).toBe(401)
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-004: anonymous WRITE on a read:all table with no public create grant still returns 401',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the `events` table is read:all but create:[admin] only
      await startServerWithSchema(publicReadApp)

      // WHEN: an anonymous visitor tries to CREATE a record
      const response = await request.post('/api/tables/events/records', {
        data: { name: 'Rogue event', event_date: '2026-04-01' },
      })

      // THEN: the public-read carve-out is READS ONLY — anonymous writes stay 401.
      expect(response.status()).toBe(401)
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-005: a public table bound to a read:all table renders rows for an anonymous visitor with no error banner',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the public `/` page with a table on the read:all events table
      await startServerWithSchema(publicReadApp)
      await executeQuery(
        `INSERT INTO events (name, event_date) VALUES ('Launch party', '2026-02-01'), ('Workshop', '2026-03-15')`
      )

      // WHEN: an anonymous visitor opens the public page
      await page.goto('/')
      await expect(page.locator('[data-island="table"]')).toBeVisible()

      // THEN: the rows render and the island shows NO load-failure banner.
      await expect(page.getByText('Launch party')).toBeVisible()
      await expect(page.getByText('Workshop')).toBeVisible()

      // `role="alert"` is the DURABLE half — it is the banner's structure and
      // survives every rewording. The copy assertion below is the specific half,
      // and it names WHICH banner must be absent, so a future regression that renders some other
      // alert here fails on the line above with a legible diff.
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect(page.getByText(/This data could not be loaded/i)).toHaveCount(0)
    }
  )

  // ==========================================================================
  // @regression — one end-to-end pass over the public-read contract
  // ==========================================================================

  test(
    'APP-TABLES-PUBLIC-READ-REGRESSION: anonymous reads a read:all table, is denied writes + private tables, and the public table renders cleanly',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      startServerWithSchema,
      page,
      request,
      executeQuery,
      createAuthenticatedUser,
      signOut,
    }) => {
      test.setTimeout(90_000)

      await startServerWithSchema(publicReadApp)
      const inserted = await executeQuery(
        `INSERT INTO events (name, event_date) VALUES ('Launch party', '2026-02-01') RETURNING id`
      )
      const id = inserted.rows[0].id
      await executeQuery(`INSERT INTO private_notes (body) VALUES ('internal only')`)

      await test.step('APP-TABLES-PUBLIC-READ-001: anonymous list returns 200 with rows', async () => {
        const response = await request.get('/api/tables/events/records')
        expect(response.status()).toBe(200)
        expect(JSON.stringify(await response.json())).toContain('Launch party')
      })

      await test.step('APP-TABLES-PUBLIC-READ-002: anonymous single-record read returns 200', async () => {
        const response = await request.get(`/api/tables/events/records/${id}`)
        expect(response.status()).toBe(200)
      })

      await test.step('APP-TABLES-PUBLIC-READ-003: anonymous read of a private table stays 401', async () => {
        const response = await request.get('/api/tables/private_notes/records')
        expect(response.status()).toBe(401)
      })

      await test.step('APP-TABLES-PUBLIC-READ-004: anonymous write to the read:all table stays 401', async () => {
        const response = await request.post('/api/tables/events/records', {
          data: { name: 'Rogue event', event_date: '2026-04-01' },
        })
        expect(response.status()).toBe(401)
      })

      await test.step('APP-TABLES-PUBLIC-READ-005: the public table renders rows with no error banner', async () => {
        await page.goto('/')
        await expect(page.getByText('Launch party')).toBeVisible()
        await expect(page.getByRole('alert')).toHaveCount(0)
      })

      await test.step('APP-TABLES-PUBLIC-READ-006: anonymous includeDeleted is refused as the trash is', async () => {
        const trash = await request.get('/api/tables/events/records?deleted=true')
        expect(trash.status()).toBe(401)
        const withDeleted = await request.get('/api/tables/events/records?includeDeleted=true')
        expect(withDeleted.status()).toBe(401)
        expect(await withDeleted.json()).toEqual(await trash.json())
      })

      // ── Story: APP-TABLES-PUBLIC-READ-REGRESSION-2 ──
      {
        await test.step('APP-TABLES-PUBLIC-READ-REGRESSION-2: a visitor is judged on the rules a table inherits', async () => {
          await startServerWithSchema(inheritedNoticeboardApp, { freshDatabase: true })
          await executeQuery(
            `INSERT INTO notices (id, headline) VALUES (100, 'Pay review dates moved')`
          )
        })

        await test.step('APP-TABLES-PUBLIC-READ-007: an overridden read and create refuse the visitor', async () => {
          expect((await request.get('/api/tables/notices/records')).status()).toBe(401)
          expect((await request.get('/api/tables/notices/records/100')).status()).toBe(401)
          const created = await request.post('/api/tables/notices/records', {
            data: { fields: { headline: 'Free lunch for visitors' } },
          })
          expect(created.status()).toBe(401)
          const stored = await executeQuery(
            `SELECT COUNT(*)::int AS count FROM notices WHERE headline = 'Free lunch for visitors'`
          )
          expect(stored.count).toBe(0)
        })
      }

      // ── Story: APP-TABLES-PUBLIC-READ-REGRESSION-3 ──
      {
        await test.step('APP-TABLES-PUBLIC-READ-REGRESSION-3: a visitor reads a public directory whose phone line is for signed-in readers', async () => {
          await startServerWithSchema(partnerDirectoryApp, { freshDatabase: true })
          await executeQuery(
            `INSERT INTO partners (id, company, direct_phone) VALUES (100, 'Atelier Durand', '+33 1 99 00 11 22')`
          )
        })

        await test.step('APP-TABLES-PUBLIC-READ-008: a visitor never receives the field kept to signed-in readers, a signed-in reader does', async () => {
          await createAuthenticatedUser({ email: 'lea@partners.example', name: 'Léa Petit' })
          expect(await (await request.get('/api/tables/partners/records/100')).text()).toContain(
            '+33 1 99 00 11 22'
          )
          await signOut()
          const single = await request.get('/api/tables/partners/records/100')
          expect(single.status()).toBe(200)
          const singleText = await single.text()
          expect(singleText).toContain('Atelier Durand')
          expect(singleText).not.toContain('+33 1 99 00 11 22')
          const created = await request.post('/api/tables/partners/records', {
            data: { fields: { company: 'Studio Bernard', direct_phone: '+33 4 65 71 33 44' } },
          })
          expect(created.status()).toBe(201)
          expect(await created.text()).not.toContain('+33 4 65 71 33 44')
        })

        await test.step('APP-TABLES-PUBLIC-READ-031: the page a visitor is served names no column she may not read', async () => {
          // A reboot: this directory's phone line is written by admins only.
          await startServerWithSchema(partnerDirectoryPageApp, { freshDatabase: true })
          await executeQuery(
            `INSERT INTO partners (id, company, direct_phone) VALUES (100, 'Atelier Durand', '+33 1 99 00 11 22')`
          )
          await createAuthenticatedUser({ email: 'lea@partners.example', name: 'Léa Petit' })
          expect(await (await request.get('/partners')).text()).toContain('direct_phone')
          await signOut()
          const served = await request.get('/partners')
          expect(served.status()).toBe(200)
          const html = await served.text()
          expect(html).toContain('company')
          expect(html).not.toContain('direct_phone')
          expect(html).not.toContain('+33 1 99 00 11 22')
        })
      }

      // ── Story: APP-TABLES-PUBLIC-READ-REGRESSION-4 ──
      {
        await test.step('APP-TABLES-PUBLIC-READ-REGRESSION-4: a visitor reads the figures of a public table, and none she may not read', async () => {
          await startServerWithSchema(charityImpactApp, { freshDatabase: true })
          await executeQuery(DONATIONS_SQL)
          await executeQuery(
            `INSERT INTO finance_ledger (account, balance) VALUES ('Reserve fund', 182400)`
          )
        })

        await test.step('APP-TABLES-PUBLIC-READ-009: the KPI and the chart show the visitor the confirmed figures', async () => {
          await page.goto('/impact')
          await expect(
            page
              .locator('[data-component="kpi"]')
              .filter({ hasText: 'Raised so far' })
              .locator('[data-role="kpi-value"]')
          ).toHaveText('4,250')
          await expect(page.locator('[data-component="chart"] svg')).toContainText('School meals')
          await expect(page.getByRole('alert')).toHaveCount(0)
        })

        await test.step('APP-TABLES-PUBLIC-READ-010: the row rule narrows the visitor’s figures and groups', async () => {
          const byCampaign = await request.get('/api/tables/donations/aggregate', {
            params: { groupBy: 'campaign', aggregate: 'amount:sum' },
          })
          expect(byCampaign.status()).toBe(200)
          const groups = ((await byCampaign.json()) as ImpactFigures).groups ?? []
          expect(
            Object.fromEntries(groups.map((g) => [g.name ?? '', Number(g.aggregations?.sum)]))
          ).toEqual({ 'Clean water': 3250, 'School meals': 1000 })
        })

        await test.step('APP-TABLES-PUBLIC-READ-011: a field kept to signed-in readers is a 404 to the visitor, not to a reader', async () => {
          await createAuthenticatedUser({ email: 'ines@charity.example', name: 'Inès Morel' })
          const signedIn = await request.get('/api/tables/donations/aggregate', {
            params: { aggregate: 'tax_relief:sum' },
          })
          expect(signedIn.status()).toBe(200)
          await signOut()
          const summed = await request.get('/api/tables/donations/aggregate', {
            params: { aggregate: 'tax_relief:sum' },
          })
          expect(summed.status()).toBe(404)
          const grouped = await request.get('/api/tables/donations/aggregate', {
            params: { groupBy: 'donor_name' },
          })
          expect(grouped.status()).toBe(404)
        })

        await test.step('APP-TABLES-PUBLIC-READ-012: a staff-only table answers as a missing one', async () => {
          const ledger = await request.get('/api/tables/finance_ledger/aggregate')
          const missing = await request.get('/api/tables/payroll_archive/aggregate')
          expect(ledger.status()).toBe(401)
          expect(await ledger.json()).toEqual(await missing.json())
        })

        await test.step('APP-TABLES-PUBLIC-READ-013: deleted records stay out of the visitor’s figures', async () => {
          const includeDeleted = await request.get('/api/tables/donations/aggregate', {
            params: { aggregate: 'amount:sum', includeDeleted: 'true' },
          })
          expect(includeDeleted.status()).toBe(401)
        })
      }

      // ── Story: APP-TABLES-PUBLIC-READ-REGRESSION-5 ──
      {
        await test.step('APP-TABLES-PUBLIC-READ-REGRESSION-5: on an app with no auth, a visitor holds only what a table opens with all', async () => {
          await startServerWithSchema(villageHallApp, { freshDatabase: true })
          await executeQuery(VILLAGE_HALL_SQL)
        })

        await test.step('APP-TABLES-PUBLIC-READ-014: a table that does not open read to everyone answers as a missing one', async () => {
          const open = await request.get('/api/tables/announcements/records')
          expect(open.status()).toBe(200)
          expect(await open.text()).toContain('Jumble sale on Saturday')
          for (const [closedPath, missingPath] of [
            ['/api/tables/volunteers/records', '/api/tables/hall_bookkeeping/records'],
            ['/api/tables/volunteers/records/100', '/api/tables/hall_bookkeeping/records/100'],
            [
              '/api/tables/volunteers/aggregate?aggregate=full_name:count',
              '/api/tables/hall_bookkeeping/aggregate?aggregate=full_name:count',
            ],
          ] as const) {
            const closed = await request.get(closedPath)
            const missing = await request.get(missingPath)
            expect(closed.status()).toBe(404)
            expect(await closed.json()).toEqual(await missing.json())
            expect(await closed.text()).not.toContain('07700 900123')
          }
        })

        await test.step('APP-TABLES-PUBLIC-READ-015: a write the table does not open with all answers 404, one it opens is stored', async () => {
          const edit = await request.patch('/api/tables/announcements/records/100', {
            data: { title: 'Jumble sale cancelled' },
          })
          const enrol = await request.post('/api/tables/volunteers/records', {
            data: { full_name: 'Rogue entry', phone: '000' },
          })
          expect(edit.status()).toBe(404)
          expect(enrol.status()).toBe(404)
          const notice = await executeQuery(`SELECT title FROM announcements WHERE id = 100`)
          expect(notice.rows[0].title).toBe('Jumble sale on Saturday')
          const booking = await request.post('/api/tables/booking_requests/records', {
            data: { contact_name: 'Tom Okafor', preferred_date: '2026-12-19' },
          })
          const restock = await request.patch('/api/tables/hall_inventory/records/100', {
            data: { quantity: 72 },
          })
          expect(booking.status()).toBe(201)
          expect(restock.status()).toBe(200)
          expect((await request.get('/api/tables/booking_requests/records')).status()).toBe(404)
        })

        await test.step('APP-TABLES-PUBLIC-READ-016: authenticated admits nobody when nobody can sign in', async () => {
          const read = await request.get('/api/tables/treasurer_notes/records')
          const write = await request.post('/api/tables/treasurer_notes/records', {
            data: { body: 'Roof fund emptied' },
          })
          expect(read.status()).toBe(404)
          expect(write.status()).toBe(404)
        })

        await test.step('APP-TABLES-PUBLIC-READ-017: a page shows the read:all table and none of a closed one', async () => {
          await page.goto('/')
          await expect(page.getByText('Jumble sale on Saturday')).toBeVisible()
          const rota = await page.goto('/volunteers')
          await expect(page.getByRole('heading', { name: 'Our volunteers' })).toBeVisible()
          expect(await rota?.text()).not.toContain('Margaret Ellis')
          await expect(page.locator('[data-island="table"]')).toHaveCount(0)
          const volunteer = await page.goto('/volunteers/100')
          expect(volunteer?.status()).toBe(404)
          expect(await volunteer?.text()).not.toContain('07700 900123')
        })

        await test.step('APP-TABLES-PUBLIC-READ-018: the list of tables names only the tables that open read to everyone', async () => {
          const response = await request.get('/api/tables')
          expect(response.status()).toBe(200)
          const body = (await response.json()) as
            | ReadonlyArray<{ readonly name: string }>
            | { readonly tables: ReadonlyArray<{ readonly name: string }> }
          const listed = (
            Array.isArray(body) ? body : (body as { tables: { name: string }[] }).tables
          )
            .map((table) => table.name)
            .toSorted()
          expect(listed).toEqual(['announcements', 'hall_inventory'])
        })
      }

      // ── Story: APP-TABLES-PUBLIC-READ-REGRESSION-6 ──
      {
        await test.step('APP-TABLES-PUBLIC-READ-REGRESSION-6: on an app with no auth, a table’s read rule holds on every read path', async () => {
          await startServerWithSchema(studioBriefsApp, { freshDatabase: true })
          await executeQuery(STUDIO_BRIEFS_SQL)
        })

        await test.step('APP-TABLES-PUBLIC-READ-024: the islands, the sitemap and the export show only the admitted rows', async () => {
          await page.goto('/board')
          await expect(page.locator('#brief-grid').getByText('Website refresh')).toBeVisible()
          await expect(page.locator('#brief-gallery').getByText('Website refresh')).toBeVisible()
          await expect(page.locator('#brief-board').getByText('Website refresh')).toBeVisible()
          await expect(page.locator('#brief-chart')).toContainText('published')
          await expect(page.getByText(DRAFT_BRIEF)).toHaveCount(0)
          await expect(page.locator('#brief-chart')).not.toContainText('draft')
          const sitemap = await (await request.get('/sitemap.xml')).text()
          expect(sitemap).toContain('/b/website')
          expect(sitemap).not.toContain('/b/zine')
          const csv = await (await request.get('/api/tables/briefs/export')).text()
          expect(csv).toContain('Website refresh')
          expect(csv).not.toContain(DRAFT_BRIEF)
        })

        await test.step('APP-TABLES-PUBLIC-READ-019: a list drawn by its children or its item template carries only the admitted rows', async () => {
          expect(await apiBriefTitles(request)).toEqual([...PUBLISHED_BRIEFS].toSorted())
          const response = await page.goto('/briefs')
          const html = (await response?.text()) ?? ''
          await expect(page.locator('#brief-titles .brief-title')).toHaveText([...PUBLISHED_BRIEFS])
          for (const title of PUBLISHED_BRIEFS) {
            await expect(page.locator('#brief-index').getByText(title)).toBeVisible()
          }
          expect(html).not.toContain(DRAFT_BRIEF)
          await expect(page.getByText(DRAFT_BRIEF)).toHaveCount(0)
        })

        await test.step('APP-TABLES-PUBLIC-READ-020: a list nested in each row draws only the admitted rows', async () => {
          const response = await page.goto('/teams')
          const html = (await response?.text()) ?? ''
          const teamRow = (team: string) =>
            page.locator('#team-briefs .team-row').filter({ hasText: `Team ${team}` })
          await expect(teamRow('Brand').locator('.team-brief')).toHaveText([
            'Website refresh',
            'Spring campaign',
          ])
          await expect(teamRow('Product').locator('.team-brief')).toHaveText(['Annual report'])
          expect(html).not.toContain(DRAFT_BRIEF)
        })

        await test.step('APP-TABLES-PUBLIC-READ-021: the record and collection pages of an excluded row answer 404', async () => {
          expect((await request.get('/api/tables/briefs/records/104')).status()).toBe(404)
          expect((await page.goto('/briefs/101'))?.status()).toBe(200)
          expect((await page.goto('/b/website'))?.status()).toBe(200)
          const draft = await page.goto('/briefs/104')
          expect(draft?.status()).toBe(404)
          expect((await draft?.text()) ?? '').not.toContain(DRAFT_BRIEF)
          const draftPost = await page.goto('/b/zine')
          expect(draftPost?.status()).toBe(404)
          expect((await draftPost?.text()) ?? '').not.toContain(DRAFT_BRIEF)
        })

        await test.step('APP-TABLES-PUBLIC-READ-022: the KPI the server draws is the figure of the admitted rows', async () => {
          const figures = await request.get('/api/tables/briefs/aggregate?aggregate=points:sum')
          expect(await figures.json()).toMatchObject({ aggregations: { sum: 10 } })
          const html = (await (await page.goto('/figures'))?.text()) ?? ''
          expect(/data-role="kpi-value"[^>]*>([^<]*)</.exec(html)?.[1]?.trim()).toBe('10')
          await expect(page.locator('#brief-points [data-role="kpi-value"]')).toHaveText('10')
        })

        await test.step('APP-TABLES-PUBLIC-READ-023: the RSS feed carries only the admitted rows', async () => {
          const xml = await (await request.get('/feed.xml')).text()
          for (const title of PUBLISHED_BRIEFS) expect(xml).toContain(`<title>${title}</title>`)
          expect(xml).not.toContain(DRAFT_BRIEF)
          expect(xml).not.toContain('/b/zine')
        })

        await test.step('APP-TABLES-PUBLIC-READ-025: the search palette finds an admitted row and never an excluded one', async () => {
          const found = await request.get('/api/command-search?q=Website')
          expect(await found.text()).toContain('Website refresh')
          expect(await (await request.get('/api/command-search?q=Zine')).json()).toEqual([])
        })

        await test.step('APP-TABLES-PUBLIC-READ-026: a rule naming the signed-in person admits no row to a visitor', async () => {
          const list = await request.get('/api/tables/staff_memos/records')
          expect(((await list.json()) as { records: unknown[] }).records).toEqual([])
          const html = (await (await page.goto('/memos'))?.text()) ?? ''
          expect(html).not.toContain('Your salary review is on Friday')
          await expect(page.locator('#staff-memos .memo')).toHaveCount(0)
        })

        await test.step('APP-TABLES-PUBLIC-READ-027: a field kept to signed-in readers reaches no visitor', async () => {
          const singleText = await (await request.get('/api/tables/briefs/records/101')).text()
          expect(singleText).toContain('Website refresh')
          expect(singleText).not.toContain('4800')
          expect(await (await request.get('/api/tables/briefs/records')).text()).not.toContain(
            '4800'
          )
          const html = (await (await page.goto('/fees'))?.text()) ?? ''
          await expect(page.locator('#brief-fees .brief-fee')).toHaveCount(3)
          for (const fee of ['4800', '6200', '3100']) expect(html).not.toContain(fee)
        })

        await test.step('APP-TABLES-PUBLIC-READ-028: a page leaves out a value copied from a record or field the visitor may not read', async () => {
          expect((await apiDeliverableTitles(request))['Cover artwork']).toBeUndefined()
          const listHtml = (await (await page.goto('/deliverables'))?.text()) ?? ''
          await expect(page.locator('#deliverable-list .deliverable-brief')).toHaveText([
            'Website refresh',
            'Annual report',
          ])
          expect(listHtml).not.toContain(DRAFT_BRIEF)
          for (const fee of ['4800', '3100', '9900']) expect(listHtml).not.toContain(fee)
          expect((await (await page.goto('/deliverables/202'))?.text()) ?? '').not.toContain(
            DRAFT_BRIEF
          )
          const coverHtml = (await (await page.goto('/d/cover'))?.text()) ?? ''
          await expect(page.locator('.previous')).toHaveText('Website refresh')
          expect(coverHtml).not.toContain(DRAFT_BRIEF)
          expect((await (await page.goto('/d/homepage'))?.text()) ?? '').not.toContain(DRAFT_BRIEF)
          await expect(page).toHaveTitle('Website refresh')
          const xml = await (await request.get('/deliverables.xml')).text()
          expect(xml).toContain('<title>Website refresh</title>')
          expect(xml).not.toContain(DRAFT_BRIEF)
        })

        await test.step('APP-TABLES-PUBLIC-READ-029: a hosted form offers only the admitted records and refuses an excluded link as a missing one', async () => {
          await page.goto('/forms/enquiry')
          expect((await offeredBriefs(page)).toSorted()).toEqual([...PUBLISHED_BRIEFS].toSorted())
          await page.goto('/enquire')
          expect((await offeredBriefs(page)).toSorted()).toEqual([...PUBLISHED_BRIEFS].toSorted())
          expect((await sendEnquiry(request, '101')).status()).toBe(201)
          const missing = await sendEnquiry(request, '99999')
          const excluded = await sendEnquiry(request, '104')
          expect(missing.status()).toBe(400)
          expect(excluded.status()).toBe(missing.status())
          expect(await excluded.json()).toEqual(await missing.json())
        })

        await test.step('APP-TABLES-PUBLIC-READ-030: a taken value is named only when the visitor may read it', async () => {
          const readable = await sendReferral(request, 'SPRING24', 'noa.petit@client.example')
          expect(readable.status()).toBe(400)
          expect(((await readable.json()) as { fieldErrors: unknown }).fieldErrors).toEqual([
            { name: 'code', message: 'Code is already in use' },
          ])
          for (const answer of [
            await sendReferral(request, 'ZINE24', 'noa.petit@client.example'),
            await sendReferral(request, 'AUTUMN24', 'ines.duval@client.example'),
          ]) {
            expect(answer.status()).toBe(422)
            expect(await answer.json()).toEqual(GENERIC_SUBMISSION_REFUSAL)
          }
        })
      }

      for (const databaseEngine of ['postgres', 'sqlite'] as const) {
        await test.step(`APP-TABLES-PUBLIC-READ-032: on an app with no auth, a page names only what its visitor may read (${databaseEngine})`, async () => {
          await startServerWithSchema(allotmentApp, {
            ...onDatabase(databaseEngine),
            freshDatabase: true,
          })
          await executeQuery(ALLOTMENTS_SQL)
          await expectPagesNameWhatAVisitorReads(page)
        })

        await test.step(`APP-TABLES-PUBLIC-READ-033: she fills in a field she may write and not read (${databaseEngine})`, async () => {
          await expectAVisitorLeavesAWord(page, executeQuery)
        })

        await test.step(`APP-TABLES-PUBLIC-READ-034: a page offers her only the fields she may write (${databaseEngine})`, async () => {
          await startServerWithSchema(toolLibraryApp, {
            ...onDatabase(databaseEngine),
            freshDatabase: true,
          })
          await executeQuery(TOOL_LIBRARY_SQL)
          await expectPageOffersOnlyWhatAVisitorWrites(page, executeQuery)
        })
      }
    }
  )
})

test.describe('US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ: the trash stays closed to a visitor', () => {
  test(
    'APP-TABLES-PUBLIC-READ-006: an anonymous list asking for deleted records is refused as an anonymous read of the trash is, and no deleted record reaches the visitor',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the public events, one of them cancelled and deleted, and NO session
      await startServerWithSchema(publicReadApp)
      await executeQuery(
        `INSERT INTO events (name, event_date) VALUES ('Launch party', '2026-02-01'), ('Cancelled gala', '2026-04-10')`
      )
      await executeQuery(
        `UPDATE events SET deleted_at = CURRENT_TIMESTAMP WHERE name = 'Cancelled gala'`
      )

      // AND (control): the plain list serves the live event only, and the trash answers 401
      const live = await request.get('/api/tables/events/records')
      expect(live.status()).toBe(200)
      expect(await live.text()).not.toContain('Cancelled gala')
      const trash = await request.get('/api/tables/events/records?deleted=true')
      expect(trash.status()).toBe(401)

      // WHEN: the visitor asks the list to include deleted records
      const withDeleted = await request.get('/api/tables/events/records?includeDeleted=true')

      // THEN: it is refused exactly as the trash is, and the deleted event is not served
      expect(withDeleted.status()).toBe(401)
      expect(await withDeleted.json()).toEqual(await trash.json())
    }
  )
})

/**
 * A staff noticeboard whose notices take their rules from the staff handbook:
 * the notices table's own block still reads `read: 'all'` and `create: 'all'`,
 * but it inherits the handbook and overrides both to signed-in callers. A
 * visitor is judged on the rules once inheritance and the override apply.
 */
const inheritedNoticeboardApp = {
  name: 'staff-noticeboard',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'staff_handbook',
      permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
      fields: [{ name: 'chapter', type: 'single-line-text' as const }],
    },
    {
      name: 'notices',
      permissions: {
        read: 'all' as const,
        create: 'all' as const,
        inherit: 'staff_handbook',
        override: { read: 'authenticated' as const, create: 'authenticated' as const },
      },
      fields: [{ name: 'headline', type: 'single-line-text' as const }],
    },
    {
      name: 'opening_hours',
      permissions: { read: 'all' as const },
      fields: [{ name: 'day', type: 'single-line-text' as const }],
    },
  ],
} as const

test.describe('US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ: a visitor is judged on the rules a table inherits', () => {
  test(
    'APP-TABLES-PUBLIC-READ-007: a visitor is refused the records of a table whose override keeps them to signed-in callers, even though its own block says all, and her record is not stored',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: a staff notice and the public opening hours, and NO session
      await startServerWithSchema(inheritedNoticeboardApp)
      await executeQuery(
        `INSERT INTO notices (id, headline) VALUES (100, 'Pay review dates moved')`
      )
      await executeQuery(`INSERT INTO opening_hours (day) VALUES ('Monday 9:00 to 17:00')`)

      // AND (control): a table whose resolved read is all serves the visitor
      const hours = await request.get('/api/tables/opening_hours/records')
      expect(hours.status()).toBe(200)
      expect(await hours.text()).toContain('Monday 9:00 to 17:00')

      // WHEN: the visitor lists the notices, reads one, and posts one
      const list = await request.get('/api/tables/notices/records')
      const single = await request.get('/api/tables/notices/records/100')
      const created = await request.post('/api/tables/notices/records', {
        data: { fields: { headline: 'Free lunch for visitors' } },
      })

      // THEN: each is refused for want of a session, and no notice reaches her
      expect.soft(list.status()).toBe(401)
      expect.soft(await list.text()).not.toContain('Pay review dates moved')
      expect.soft(single.status()).toBe(401)
      expect.soft(await single.text()).not.toContain('Pay review dates moved')
      expect.soft(created.status()).toBe(401)

      // AND: nothing is written
      const stored = await executeQuery(
        `SELECT COUNT(*)::int AS count FROM notices WHERE headline = 'Free lunch for visitors'`
      )
      expect.soft(stored.count).toBe(0)
    }
  )
})

/**
 * A public partner directory: everyone may read it and suggest a listing, but
 * each partner's direct phone line is declared for signed-in readers only. A
 * visitor never signs in, so she never holds the `authenticated` grant — the
 * table opening to everyone does not open the fields kept to signed-in readers.
 */
const partnerDirectoryApp = {
  name: 'partner-directory',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'partners',
      permissions: {
        read: 'all' as const,
        create: 'all' as const,
        fields: [{ field: 'direct_phone', read: 'authenticated' as const, write: 'all' as const }],
      },
      fields: [
        { name: 'company', type: 'single-line-text' as const },
        { name: 'direct_phone', type: 'single-line-text' as const },
      ],
    },
  ],
} as const

/**
 * The same directory with a public page (`APP-TABLES-PUBLIC-READ-031`): two
 * grids over the partners, one with every column and one with two chosen
 * columns, and a list whose rows carry the phone line as their body. The direct
 * phone line is read by signed-in readers and written by admins, so a visitor
 * may neither read nor write it.
 *
 * Nothing the page hands her names that column.
 */
const partnerDirectoryPageApp = {
  name: 'partner-directory',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'partners',
      permissions: {
        read: 'all' as const,
        fields: [
          { field: 'direct_phone', read: 'authenticated' as const, write: ['admin'] as const },
        ],
      },
      fields: [
        { name: 'company', type: 'single-line-text' as const },
        { name: 'direct_phone', type: 'single-line-text' as const },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'partners',
      path: '/partners',
      meta: { lang: 'en-GB', title: 'Our partners', description: 'The partner directory' },
      components: [
        { type: 'table' as const, dataSource: { table: 'partners' } },
        {
          type: 'table' as const,
          dataSource: { table: 'partners' },
          columns: [{ field: 'company' }, { field: 'direct_phone' }],
        },
        {
          type: 'list' as const,
          dataSource: { table: 'partners' },
          listDisplay: {
            itemTemplate: { title: '$record.company', body: '$record.direct_phone' },
          },
        },
      ],
    },
  ],
} as const

test.describe('US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ: a visitor never reads a field kept to signed-in readers', () => {
  test(
    'APP-TABLES-PUBLIC-READ-008: a visitor reading or creating records on a public table never receives a field declared for signed-in readers, while a signed-in reader does',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser, signOut }) => {
      // GIVEN: a public partner directory whose direct phone line is for
      // signed-in readers only, with one listed partner
      await startServerWithSchema(partnerDirectoryApp)
      await executeQuery(
        `INSERT INTO partners (id, company, direct_phone) VALUES (100, 'Atelier Durand', '+33 1 99 00 11 22')`
      )

      // AND (positive control): a signed-in reader sees the phone line, so the
      // field rule really grants it to sessions and the value is really stored
      await createAuthenticatedUser({ email: 'lea@partners.example', name: 'Léa Petit' })
      const signedIn = await request.get('/api/tables/partners/records/100')
      expect(signedIn.status()).toBe(200)
      expect(await signedIn.text()).toContain('+33 1 99 00 11 22')
      await signOut()

      // WHEN: a visitor lists the directory, opens the listing, and suggests a
      // new partner with its phone line
      const list = await request.get('/api/tables/partners/records')
      const single = await request.get('/api/tables/partners/records/100')
      const created = await request.post('/api/tables/partners/records', {
        data: { fields: { company: 'Studio Bernard', direct_phone: '+33 4 65 71 33 44' } },
      })

      // THEN: the public reads succeed and carry the company, never the phone line
      expect(list.status()).toBe(200)
      const listText = await list.text()
      expect(listText).toContain('Atelier Durand')
      expect.soft(listText).not.toContain('+33 1 99 00 11 22')
      expect.soft(listText).not.toContain('direct_phone')
      expect(single.status()).toBe(200)
      const singleText = await single.text()
      expect(singleText).toContain('Atelier Durand')
      expect.soft(singleText).not.toContain('+33 1 99 00 11 22')
      expect.soft(singleText).not.toContain('direct_phone')

      // AND: her suggestion is stored, but the echo does not hand the phone line back
      expect(created.status()).toBe(201)
      const createdText = await created.text()
      expect(createdText).toContain('Studio Bernard')
      expect.soft(createdText).not.toContain('+33 4 65 71 33 44')
      expect.soft(createdText).not.toContain('direct_phone')
      const stored = await executeQuery(
        `SELECT direct_phone FROM partners WHERE company = 'Studio Bernard'`
      )
      expect(stored.rows).toEqual([{ direct_phone: '+33 4 65 71 33 44' }])
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-031: the page a visitor is served names no column she may not read in what it hands its grids and its list, while a signed-in reader’s page names it and each is served only the values she may read',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser, signOut }) => {
      // GIVEN: the public partner directory page, two grids over the partners
      //        (every column, and two chosen columns) and a list printing their
      //        direct phone line, which only signed-in readers read and only
      //        admins write
      await startServerWithSchema(partnerDirectoryPageApp)
      await executeQuery(
        `INSERT INTO partners (id, company, direct_phone) VALUES (100, 'Atelier Durand', '+33 1 99 00 11 22')`
      )

      // AND (control): a signed-in reader's page names the column, so it is
      //      really drawn for those who may read it
      await createAuthenticatedUser({ email: 'lea@partners.example', name: 'Léa Petit' })
      const signedIn = await (await request.get('/partners')).text()
      expect(signedIn).toContain('direct_phone')
      await signOut()

      // WHEN: a visitor is served the same page
      const served = await request.get('/partners')
      const html = await served.text()

      // THEN: the page is served, its grids bound to the partners (the control)
      expect(served.status()).toBe(200)
      expect(html).toContain('company')

      // AND: nothing it hands them names the phone line, in a field list, a
      //      field's type, a permission flag or the address of a read
      expect(html).not.toContain('direct_phone')

      // AND: no value reaches her either
      expect(html).not.toContain('+33 1 99 00 11 22')
    }
  )
})

/**
 * A charity's public impact page (`APP-TABLES-PUBLIC-READ-009` … `-013`).
 *
 * The KPI and the chart on a public page read their figures from `GET /api/tables/:t/aggregate`,
 * which answers a visitor under exactly the rules the record reads follow: only a table whose
 * resolved `read` is `'all'`; the table's row rule narrows the figures as it narrows the rows; a
 * field kept to signed-in readers can be neither summed, grouped by nor filtered on; and a request
 * for deleted records is refused as the trash is.
 *
 * Donations are public once confirmed (a row rule on `status`); each donor's
 * name and tax relief are kept to signed-in readers. The finance ledger is
 * staff-only.
 */
const charityImpactApp = {
  name: 'charity-impact',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'donations',
      permissions: {
        read: 'all' as const,
        create: ['admin'] as readonly string[],
        fields: [
          { field: 'donor_name', read: 'authenticated' as const },
          { field: 'tax_relief', read: 'authenticated' as const },
        ],
      },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'Confirmed' } },
      },
      fields: [
        { name: 'campaign', type: 'single-line-text' as const },
        { name: 'amount', type: 'decimal' as const },
        {
          name: 'status',
          type: 'single-select' as const,
          options: ['Pending', 'Confirmed'],
        },
        { name: 'donor_name', type: 'single-line-text' as const },
        { name: 'tax_relief', type: 'decimal' as const },
      ],
    },
    {
      name: 'finance_ledger',
      permissions: { read: ['admin'] as readonly string[] },
      fields: [
        { name: 'account', type: 'single-line-text' as const },
        { name: 'balance', type: 'decimal' as const },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'impact',
      path: '/impact',
      meta: { lang: 'en-US', title: 'Our impact', description: 'What your gifts have done' },
      components: [
        {
          type: 'kpi' as const,
          label: 'Raised so far',
          dataSource: { table: 'donations' },
          kpiAggregate: { function: 'sum' as const, field: 'amount' },
          kpiFormat: { type: 'number' as const, options: { maximumFractionDigits: '0' } },
        },
        {
          type: 'chart' as const,
          dataSource: { table: 'donations' },
          chartType: 'bar' as const,
          xAxis: { field: 'campaign' },
          chartAggregate: { function: 'sum' as const, field: 'amount', groupBy: 'campaign' },
        },
      ],
    },
  ],
} as const

/**
 * Five donations: three confirmed (4,250 in all, over two campaigns), one
 * pending and one confirmed then deleted. A figure that counts the pending
 * gift or the deleted one is a figure the visitor may not read.
 */
const DONATIONS_SQL = [
  `INSERT INTO donations (id, campaign, amount, status, donor_name, tax_relief) VALUES
     (100, 'Clean water', 2500, 'Confirmed', 'Hélène Marchand', 1650),
     (101, 'Clean water', 750, 'Confirmed', 'Karim Benali', 495),
     (102, 'School meals', 1000, 'Confirmed', 'Sofia Lindqvist', 660),
     (103, 'School meals', 9000, 'Pending', 'Unverified pledge', 5940),
     (104, 'Clean water', 3000, 'Confirmed', 'Refunded donor', 1980)`,
  `UPDATE donations SET deleted_at = CURRENT_TIMESTAMP WHERE id = 104`,
]

interface ImpactFigures {
  readonly aggregations?: Readonly<Record<string, unknown>>
  readonly groups?: readonly {
    readonly name: string | null
    readonly count: number
    readonly aggregations?: Readonly<Record<string, unknown>>
  }[]
}

test.describe('US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ: a visitor reads the figures of a public table', () => {
  test(
    'APP-TABLES-PUBLIC-READ-009: a KPI and a chart on a public page show a signed-out visitor the figures of a read:all table, with no error',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the charity's public impact page, three confirmed donations
      // worth 4,250, and a visitor who never signs in
      await startServerWithSchema(charityImpactApp)
      await executeQuery(DONATIONS_SQL)
      // Every aggregate read of the donations, by either door, and its answer
      const figureReads = recordAggregateAnswers(page, 'donations')

      // WHEN: she opens the impact page
      await page.goto('/impact')

      // THEN: the KPI reads the confirmed total
      await expect(
        page
          .locator('[data-component="kpi"]')
          .filter({ hasText: 'Raised so far' })
          .locator('[data-role="kpi-value"]')
      ).toHaveText('4,250')

      // AND: the chart draws one bar per campaign
      const chart = page.locator('[data-component="chart"] svg')
      await expect(chart).toContainText('Clean water')
      await expect(chart).toContainText('School meals')

      // AND: no widget failed, and every figure the browser read was answered.
      // The chart reads in the browser whether or not the server drew the
      // KPI's figure, so at least one read is always there to check.
      await expect(page.getByRole('alert')).toHaveCount(0)
      await expect.poll(async () => (await figureReads.statuses()).length).toBeGreaterThan(0)
      expect((await figureReads.statuses()).every((status) => status === 200)).toBe(true)

      // AND: no read the browser received reveals more than her rules show: every
      // total in every answer is a confirmed figure (4,250 in all, 3,250 for clean
      // water, 1,000 for school meals), never one counting the pending pledge of
      // 9,000 or the deleted gift of 3,000
      const totals = (await figureReads.answers()).flatMap(({ body }) => {
        const figures = body as {
          readonly aggregations?: { readonly sum?: unknown }
          readonly groups?: readonly { readonly aggregations?: { readonly sum?: unknown } }[]
        }
        return [
          figures.aggregations?.sum,
          ...(figures.groups ?? []).map((g) => g.aggregations?.sum),
        ]
          .filter((sum) => sum !== undefined && sum !== null)
          .map(Number)
      })
      expect(totals).toEqual(expect.arrayContaining([3250, 1000]))
      expect(
        totals.every((total) => [4250, 3250, 1000].includes(total)),
        String(totals)
      ).toBe(true)
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-010: a visitor’s aggregate read of a read:all table counts only the rows its row rule shows her, grouped the same way',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: three confirmed donations, one pending pledge of 9,000 and one
      // deleted gift of 3,000, and NO session
      await startServerWithSchema(charityImpactApp)
      await executeQuery(DONATIONS_SQL)

      // WHEN: the visitor asks for the total and the count
      const total = await request.get('/api/tables/donations/aggregate', {
        params: { aggregate: 'amount:count,amount:sum' },
      })

      // THEN: the figures cover the three confirmed live donations only
      expect(total.status()).toBe(200)
      const totalBody: ImpactFigures = await total.json()
      expect(Number(totalBody.aggregations?.count)).toBe(3)
      expect(Number(totalBody.aggregations?.sum)).toBe(4250)

      // WHEN: she asks for one total per campaign
      const byCampaign = await request.get('/api/tables/donations/aggregate', {
        params: { groupBy: 'campaign', aggregate: 'amount:sum' },
      })

      // THEN: each campaign is summed over its confirmed live donations — the
      // pending pledge never swells School meals, the deleted gift never swells
      // Clean water
      expect(byCampaign.status()).toBe(200)
      const groups = ((await byCampaign.json()) as ImpactFigures).groups ?? []
      expect(
        Object.fromEntries(groups.map((g) => [g.name ?? '', Number(g.aggregations?.sum)]))
      ).toEqual({ 'Clean water': 3250, 'School meals': 1000 })
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-011: a visitor cannot sum, group by or filter on a field kept to signed-in readers — each is answered 404 — while a signed-in reader can',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser, signOut }) => {
      // GIVEN: the donations, whose donor names and tax relief are kept to
      // signed-in readers
      await startServerWithSchema(charityImpactApp)
      await executeQuery(DONATIONS_SQL)

      // AND (positive control): a signed-in volunteer sums the tax relief, so
      // the field is aggregable and its values are stored
      await createAuthenticatedUser({ email: 'ines@charity.example', name: 'Inès Morel' })
      const signedIn = await request.get('/api/tables/donations/aggregate', {
        params: { aggregate: 'tax_relief:sum' },
      })
      expect(signedIn.status()).toBe(200)
      expect(Number(((await signedIn.json()) as ImpactFigures).aggregations?.sum)).toBe(2805)
      await signOut()

      // AND (control): the visitor's own figures on a public field are answered
      const publicFigure = await request.get('/api/tables/donations/aggregate', {
        params: { aggregate: 'amount:sum' },
      })
      expect(publicFigure.status()).toBe(200)

      // WHEN: the visitor sums the tax relief
      const summed = await request.get('/api/tables/donations/aggregate', {
        params: { aggregate: 'tax_relief:sum' },
      })
      // WHEN: she groups by donor name — each group name IS a donor
      const grouped = await request.get('/api/tables/donations/aggregate', {
        params: { groupBy: 'donor_name' },
      })
      // WHEN: she counts the donations of one named donor — a count per guess
      const filtered = await request.get('/api/tables/donations/aggregate', {
        params: {
          filter: JSON.stringify({
            and: [{ field: 'donor_name', operator: 'equals', value: 'Hélène Marchand' }],
          }),
        },
      })

      // THEN: each is refused as a field that does not exist, and no hidden
      // value reaches her
      for (const refused of [summed, grouped, filtered]) {
        expect(refused.status()).toBe(404)
        const text = await refused.text()
        expect(text).not.toContain('Hélène Marchand')
        expect(text).not.toContain('2805')
      }
    }
  )

  // It guards against opening every table.
  test(
    'APP-TABLES-PUBLIC-READ-012: a visitor’s aggregate read of a table not open to everyone is answered exactly as one of a table that does not exist, and carries no figure',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the staff-only finance ledger holding a balance, and NO session
      await startServerWithSchema(charityImpactApp)
      await executeQuery(DONATIONS_SQL)
      await executeQuery(
        `INSERT INTO finance_ledger (account, balance) VALUES ('Reserve fund', 182400)`
      )

      // AND (control): the public donations answer her figures, so the refusal
      // below is the ledger's grant and not a closed route
      const open = await request.get('/api/tables/donations/aggregate')
      expect(open.status()).toBe(200)

      // WHEN: she asks for the ledger's balance, and for a table that does not exist
      const ledger = await request.get('/api/tables/finance_ledger/aggregate', {
        params: { aggregate: 'balance:sum' },
      })
      const missing = await request.get('/api/tables/payroll_archive/aggregate', {
        params: { aggregate: 'balance:sum' },
      })

      // THEN: both answers are the signed-out refusal, status and body alike
      expect(missing.status()).toBe(401)
      expect(ledger.status()).toBe(missing.status())
      expect(await ledger.json()).toEqual(await missing.json())
      expect(await ledger.text()).not.toContain('182400')
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-013: a visitor’s aggregate read asking for deleted records is refused as an anonymous read of the trash is, and the deleted gift is never counted',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the donations, one confirmed gift of 3,000 deleted after a refund
      await startServerWithSchema(charityImpactApp)
      await executeQuery(DONATIONS_SQL)

      // AND (control): her plain figures leave the deleted gift out, and the
      // trash answers her 401
      const live = await request.get('/api/tables/donations/aggregate', {
        params: { aggregate: 'amount:sum' },
      })
      expect(live.status()).toBe(200)
      expect(Number(((await live.json()) as ImpactFigures).aggregations?.sum)).toBe(4250)
      const trash = await request.get('/api/tables/donations/records?deleted=true')
      expect(trash.status()).toBe(401)

      // WHEN: she asks the figures to include deleted records, either way
      const includeDeleted = await request.get('/api/tables/donations/aggregate', {
        params: { aggregate: 'amount:sum', includeDeleted: 'true' },
      })
      const deleted = await request.get('/api/tables/donations/aggregate', {
        params: { aggregate: 'amount:sum', deleted: 'true' },
      })

      // THEN: both are refused exactly as the trash is, and no total reaches her
      for (const refused of [includeDeleted, deleted]) {
        expect(refused.status()).toBe(401)
        expect(await refused.json()).toEqual(await trash.json())
      }
    }
  )
})

// An app with NO `auth` block: a village hall's site, where nobody signs in.
// Only the tables that say `all` for an operation are open to a visitor for it;
// every other table, and every other operation, answers as a table that does
// not exist. `authenticated` admits nobody here, since nobody can sign in.
const villageHallApp = {
  name: 'village-hall-app',
  tables: [
    {
      // The noticeboard: anyone may read it, nobody may change it from the site
      name: 'announcements',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'title', type: 'single-line-text' as const },
        { name: 'posted_on', type: 'date' as const },
      ],
    },
    {
      // Booking requests: a visitor files one, nobody reads them back from the site
      name: 'booking_requests',
      permissions: { create: 'all' as const },
      fields: [
        { name: 'contact_name', type: 'single-line-text' as const },
        { name: 'preferred_date', type: 'date' as const },
      ],
    },
    {
      // The volunteer rota, with phone numbers: declares nothing, so it stays closed
      name: 'volunteers',
      fields: [
        { name: 'full_name', type: 'single-line-text' as const },
        { name: 'phone', type: 'single-line-text' as const },
      ],
    },
    {
      // The treasurer's notes: `authenticated` on an app nobody can sign in to
      name: 'treasurer_notes',
      permissions: {
        read: 'authenticated' as const,
        create: 'authenticated' as const,
        update: 'authenticated' as const,
        delete: 'authenticated' as const,
      },
      fields: [{ name: 'body', type: 'single-line-text' as const }],
    },
    {
      // The shared inventory: opened to everyone for every operation, on purpose
      name: 'hall_inventory',
      permissions: {
        read: 'all' as const,
        create: 'all' as const,
        update: 'all' as const,
        delete: 'all' as const,
      },
      fields: [
        { name: 'item', type: 'single-line-text' as const },
        { name: 'quantity', type: 'integer' as const },
      ],
    },
  ],
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Village hall', description: 'News from the hall' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'News from the hall' },
        {
          type: 'table' as const,
          dataSource: { table: 'announcements' },
          columns: [{ field: 'title' }, { field: 'posted_on' }],
        },
      ],
    },
    {
      id: 'rota',
      name: 'rota',
      path: '/volunteers',
      meta: { lang: 'en-US', title: 'Volunteers', description: 'Who is on the rota' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: 'Our volunteers' },
        {
          type: 'table' as const,
          dataSource: { table: 'volunteers' },
          columns: [{ field: 'full_name' }, { field: 'phone' }],
          emptyMessage: 'Nobody on the rota yet.',
        },
      ],
    },
    {
      id: 'volunteer',
      name: 'volunteer',
      path: '/volunteers/:id',
      meta: { lang: 'en-US', title: 'Volunteer', description: 'One volunteer' },
      dataSource: { table: 'volunteers', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.full_name' },
        { type: 'text' as const, element: 'p' as const, content: '$record.phone' },
      ],
    },
    {
      id: 'announcement',
      name: 'announcement',
      path: '/announcements/:id',
      meta: { lang: 'en-US', title: 'Announcement', description: 'One announcement' },
      dataSource: { table: 'announcements', mode: 'single' as const, param: 'id' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
  ],
} as const

const VILLAGE_HALL_SQL = [
  `INSERT INTO announcements (id, title, posted_on) VALUES (100, 'Jumble sale on Saturday', '2026-11-07')`,
  `INSERT INTO booking_requests (id, contact_name, preferred_date) VALUES (100, 'Priya Shah', '2026-12-12')`,
  `INSERT INTO volunteers (id, full_name, phone) VALUES (100, 'Margaret Ellis', '07700 900123')`,
  `INSERT INTO treasurer_notes (id, body) VALUES (100, 'Roof fund stands at 4,120')`,
  `INSERT INTO hall_inventory (id, item, quantity) VALUES (100, 'Folding chairs', 60)`,
]

test.describe('US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ: an app with no auth opens only what says all', () => {
  // ==========================================================================
  // An app with no `auth` block: only `all` opens an operation to a visitor
  // ==========================================================================

  test(
    'APP-TABLES-PUBLIC-READ-014: on an app with no auth, a visitor’s list, single read and figures of a table that does not open read to everyone are answered exactly as a table that does not exist, while a read:all table is served',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the village hall app, which declares no auth block, and one row per table
      await startServerWithSchema(villageHallApp)
      await executeQuery(VILLAGE_HALL_SQL)

      // AND (control): the noticeboard opens read to everyone, so she reads it
      const open = await request.get('/api/tables/announcements/records')
      expect(open.status()).toBe(200)
      expect(await open.text()).toContain('Jumble sale on Saturday')

      // WHEN: she lists, reads one record of, and sums the volunteer rota, which
      // declares no permissions, and does the same on a table that does not exist
      const pairs = [
        ['/api/tables/volunteers/records', '/api/tables/hall_bookkeeping/records'],
        ['/api/tables/volunteers/records/100', '/api/tables/hall_bookkeeping/records/100'],
        [
          '/api/tables/volunteers/aggregate?aggregate=full_name:count',
          '/api/tables/hall_bookkeeping/aggregate?aggregate=full_name:count',
        ],
      ] as const

      // THEN: each read of the rota answers 404 with the body of the missing table,
      // and the volunteer's phone number never leaves the server
      for (const [closedPath, missingPath] of pairs) {
        const closed = await request.get(closedPath)
        const missing = await request.get(missingPath)
        expect(missing.status()).toBe(404)
        expect(closed.status()).toBe(404)
        expect(await closed.json()).toEqual(await missing.json())
        expect(await closed.text()).not.toContain('07700 900123')
      }
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-015: on an app with no auth, a visitor’s create, update and delete on a table that does not open that operation to everyone answer 404 and change nothing, while a table opening them with all accepts each one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the village hall app with one row per table
      await startServerWithSchema(villageHallApp)
      await executeQuery(VILLAGE_HALL_SQL)

      // WHEN: she edits and deletes the noticeboard (read: all, nothing else)
      // and files a volunteer into the rota (no permissions declared)
      const edit = await request.patch('/api/tables/announcements/records/100', {
        data: { title: 'Jumble sale cancelled' },
      })
      const remove = await request.delete('/api/tables/announcements/records/100')
      const enrol = await request.post('/api/tables/volunteers/records', {
        data: { full_name: 'Rogue entry', phone: '000' },
      })

      // THEN: each is answered 404, and the stored rows are untouched
      expect(edit.status()).toBe(404)
      expect(remove.status()).toBe(404)
      expect(enrol.status()).toBe(404)
      const notice = await executeQuery(
        `SELECT title, deleted_at FROM announcements WHERE id = 100`
      )
      expect(notice.rows[0].title).toBe('Jumble sale on Saturday')
      expect(notice.rows[0].deleted_at).toBeNull()
      const rota = await executeQuery(`SELECT full_name FROM volunteers`)
      expect(rota.rows.map((row: { full_name: string }) => row.full_name)).toEqual([
        'Margaret Ellis',
      ])

      // WHEN: she files a booking request (create: all) and changes the inventory
      // (every operation: all)
      const booking = await request.post('/api/tables/booking_requests/records', {
        data: { contact_name: 'Tom Okafor', preferred_date: '2026-12-19' },
      })
      const restock = await request.patch('/api/tables/hall_inventory/records/100', {
        data: { quantity: 72 },
      })
      const added = await request.post('/api/tables/hall_inventory/records', {
        data: { item: 'Tea urn', quantity: 1 },
      })

      // THEN: each is accepted and stored
      expect(booking.status()).toBe(201)
      expect(restock.status()).toBe(200)
      expect(added.status()).toBe(201)
      const bookings = await executeQuery(
        `SELECT contact_name FROM booking_requests WHERE contact_name = 'Tom Okafor'`
      )
      expect(bookings.rows).toHaveLength(1)
      const chairs = await executeQuery(`SELECT quantity FROM hall_inventory WHERE id = 100`)
      expect(Number(chairs.rows[0].quantity)).toBe(72)

      // AND: filing a booking request does not open the requests to reading
      const requests = await request.get('/api/tables/booking_requests/records')
      expect(requests.status()).toBe(404)
      expect(await requests.text()).not.toContain('Priya Shah')
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-016: on an app with no auth, a table granting its operations to authenticated admits nobody, since nobody can sign in',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the treasurer's notes, every operation granted to `authenticated`
      await startServerWithSchema(villageHallApp)
      await executeQuery(VILLAGE_HALL_SQL)
      const missing = await request.get('/api/tables/hall_bookkeeping/records')
      expect(missing.status()).toBe(404)

      // WHEN: a visitor reads them and adds one
      const read = await request.get('/api/tables/treasurer_notes/records')
      const write = await request.post('/api/tables/treasurer_notes/records', {
        data: { body: 'Roof fund emptied' },
      })

      // THEN: both answer as a table that does not exist, and nothing is stored
      expect(read.status()).toBe(404)
      expect(await read.json()).toEqual(await missing.json())
      expect(write.status()).toBe(404)
      const notes = await executeQuery(`SELECT body FROM treasurer_notes`)
      expect(notes.rows.map((row: { body: string }) => row.body)).toEqual([
        'Roof fund stands at 4,120',
      ])
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-017: on an app with no auth, a server-rendered page shows a visitor the records of a read:all table and none of a table that does not open read to everyone, and a record page of that table answers 404',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the village hall app, its noticeboard and its volunteer rota seeded
      await startServerWithSchema(villageHallApp)
      await executeQuery(VILLAGE_HALL_SQL)

      // AND (control): the home page lists the noticeboard, and its record page shows one
      await page.goto('/')
      await expect(page.getByText('Jumble sale on Saturday')).toBeVisible()
      const notice = await page.goto('/announcements/100')
      expect(notice?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Jumble sale on Saturday' })).toBeVisible()

      // WHEN: she opens the rota page, whose table declares no permissions
      const rota = await page.goto('/volunteers')
      await expect(page.getByRole('heading', { name: 'Our volunteers' })).toBeVisible()
      // A grid the visitor may not read is drawn as a static table with no
      // island, as on an app with sign-in: nothing loads after the server's
      // answer, so the absences below cannot pass for the wrong reason
      await expect(page.getByRole('table')).toBeAttached()
      await expect(page.locator('[data-island="table"]')).toHaveCount(0)

      // THEN: the page draws none of the rota, on the server or after hydration
      expect(rota?.status()).toBe(200)
      expect(await rota?.text()).not.toContain('Margaret Ellis')
      await expect(page.getByText('Margaret Ellis')).toHaveCount(0)
      await expect(page.getByText('07700 900123')).toHaveCount(0)

      // WHEN: she opens the record page of one volunteer
      const volunteer = await page.goto('/volunteers/100')
      const volunteerHtml = await volunteer?.text()

      // THEN: it answers 404, exactly as a record that does not exist, and shows nothing of her
      const absent = await page.goto('/volunteers/999')
      expect(absent?.status()).toBe(404)
      expect(volunteer?.status()).toBe(404)
      expect(volunteerHtml).not.toContain('07700 900123')
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-018: on an app with no auth, the list of tables names only the tables that open read to everyone',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the village hall app, two of whose five tables open read to everyone
      await startServerWithSchema(villageHallApp)

      // WHEN: a visitor asks for the list of tables
      const response = await request.get('/api/tables')

      // THEN: it names the noticeboard and the inventory, and none of the others
      expect(response.status()).toBe(200)
      const body = (await response.json()) as
        | ReadonlyArray<{ readonly name: string }>
        | { readonly tables: ReadonlyArray<{ readonly name: string }> }
      const listed = (Array.isArray(body) ? body : (body as { tables: { name: string }[] }).tables)
        .map((table) => table.name)
        .toSorted()
      expect(listed).toEqual(['announcements', 'hall_inventory'])
    }
  )
})

// An app with NO `auth` block whose public table carries a row rule: a design
// studio's site, which publishes its briefs once they are signed off. The
// briefs table opens `read` to everyone and keeps every draft out with a rule
// naming no one, so the records API serves a visitor the three published
// briefs. Every page that draws the briefs must draw those three and never the
// draft: one answer on every read path.
//
// The draft is the only brief worth 40 points, the only one titled
// "Zine relaunch" and the only one whose slug is `zine`, so each surface has a
// value that is present when the rule is skipped and absent when it is kept.
const studioBriefsApp = {
  name: 'studio-briefs',
  tables: [
    {
      id: 1,
      name: 'teams',
      permissions: { read: 'all' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'briefs',
      permissions: {
        read: 'all' as const,
        // The fee agreed with the client: for the studio, never for the site
        fields: [{ field: 'fee', read: 'authenticated' as const }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'published' } },
      },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'status',
          type: 'single-select' as const,
          options: ['draft', 'published'],
        },
        {
          id: 3,
          name: 'team',
          type: 'relationship' as const,
          relatedTable: 'teams',
          relationType: 'many-to-one' as const,
        },
        { id: 4, name: 'points', type: 'integer' as const },
        { id: 5, name: 'slug', type: 'single-line-text' as const },
        { id: 6, name: 'fee', type: 'integer' as const },
      ],
    },
    {
      // Memos each addressed to one member of staff: a rule naming the reader,
      // on an app where nobody can sign in to be that reader
      id: 3,
      name: 'staff_memos',
      permissions: { read: 'all' as const },
      rowLevelPermissions: {
        read: {
          when: { field: 'addressee', operator: 'eq' as const, value: '$currentUser.email' },
        },
      },
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const },
        { id: 2, name: 'addressee', type: 'single-line-text' as const },
      ],
    },
    {
      // What the studio hands over for each brief, every one of them public.
      // Each copies its brief's title (its feed and page title) and its fee:
      // the title of a draft brief and every fee are not the site's to show
      id: 4,
      name: 'deliverables',
      permissions: { read: 'all' as const },
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'brief',
          type: 'relationship' as const,
          relatedTable: 'briefs',
          relationType: 'many-to-one' as const,
        },
        {
          id: 3,
          name: 'title',
          type: 'lookup' as const,
          relationshipField: 'brief',
          relatedField: 'title',
        },
        {
          id: 4,
          name: 'brief_fee',
          type: 'lookup' as const,
          relationshipField: 'brief',
          relatedField: 'fee',
        },
        { id: 5, name: 'slug', type: 'single-line-text' as const },
      ],
    },
    {
      // A prospect asks about a brief through the site's form; nobody reads these back
      id: 5,
      name: 'enquiries',
      fields: [
        { id: 1, name: 'sender', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'brief',
          type: 'relationship' as const,
          relatedTable: 'briefs',
          relationType: 'many-to-one' as const,
          displayField: 'title',
        },
      ],
    },
    {
      // Referral codes clients pass on: the site lists the confirmed ones, and
      // the contact behind each code is for the studio only
      id: 6,
      name: 'referrals',
      permissions: {
        read: 'all' as const,
        create: 'all' as const,
        fields: [{ field: 'contact', read: 'authenticated' as const }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'state', operator: 'eq' as const, value: 'confirmed' } },
      },
      fields: [
        { id: 1, name: 'code', type: 'single-line-text' as const, unique: true },
        {
          id: 2,
          name: 'state',
          type: 'single-select' as const,
          options: ['pending', 'confirmed'],
        },
        { id: 3, name: 'contact', type: 'email' as const, unique: true },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'enquiry',
      title: 'Ask about a brief',
      submitTo: { table: 'enquiries' },
      fields: [
        { kind: 'table-field' as const, column: 'sender', label: 'Your name', required: true },
        { kind: 'table-field' as const, column: 'brief', label: 'Brief', required: true },
      ],
    },
    {
      id: 2,
      name: 'refer',
      title: 'Pass on a referral',
      submitTo: { table: 'referrals' },
      fields: [
        { kind: 'table-field' as const, column: 'code', label: 'Code', required: true },
        { kind: 'table-field' as const, column: 'contact', label: 'Contact', required: true },
      ],
    },
  ],
  pages: [
    {
      name: 'briefs',
      path: '/briefs',
      meta: { lang: 'en-US', title: 'Briefs', description: 'Our published briefs' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'brief-titles' },
          dataSource: { table: 'briefs' },
          children: [
            {
              type: 'text' as const,
              props: { className: 'brief-title' },
              content: '$record.title',
            },
          ],
        },
        {
          type: 'list' as const,
          props: { id: 'brief-index' },
          dataSource: { table: 'briefs' },
          listDisplay: { itemTemplate: { title: '$record.title' } },
        },
      ],
    },
    {
      name: 'teams',
      path: '/teams',
      meta: { lang: 'en-US', title: 'Teams', description: 'Each team and its briefs' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'team-briefs' },
          dataSource: { table: 'teams' },
          children: [
            {
              type: 'container' as const,
              props: { className: 'team-row' },
              children: [
                { type: 'text' as const, content: 'Team $record.name' },
                {
                  type: 'list' as const,
                  props: { 'data-testid': 'team-brief-list' },
                  dataSource: {
                    table: 'briefs',
                    filter: [{ field: 'team', operator: 'eq', value: '$record.id' }],
                  },
                  children: [
                    {
                      type: 'text' as const,
                      props: { className: 'team-brief' },
                      content: '$record.title',
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'figures',
      path: '/figures',
      meta: { lang: 'en-US', title: 'Figures', description: 'The studio in numbers' },
      components: [
        {
          type: 'kpi' as const,
          props: { id: 'brief-points' },
          dataSource: { table: 'briefs' },
          label: 'Points published',
          kpiAggregate: { function: 'sum' as const, field: 'points' },
        },
      ],
    },
    {
      name: 'board',
      path: '/board',
      meta: { lang: 'en-US', title: 'Board', description: 'The briefs, four ways' },
      components: [
        { type: 'table' as const, props: { id: 'brief-grid' }, dataSource: { table: 'briefs' } },
        {
          type: 'gallery' as const,
          props: { id: 'brief-gallery' },
          dataSource: { table: 'briefs' },
          galleryCard: {
            children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.title' }],
          },
        },
        {
          type: 'kanban' as const,
          props: { id: 'brief-board' },
          dataSource: { table: 'briefs' },
          kanbanGroupBy: { field: 'status' },
          card: {
            children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.title' }],
          },
        },
        {
          type: 'chart' as const,
          props: { id: 'brief-chart' },
          dataSource: { table: 'briefs' },
          chartType: 'bar' as const,
          xAxis: { field: 'status' },
          chartAggregate: { function: 'count' as const, groupBy: 'status' },
        },
      ],
    },
    {
      name: 'brief',
      path: '/briefs/:id',
      meta: { lang: 'en-US', title: 'Brief', description: 'One brief' },
      dataSource: { table: 'briefs', mode: 'single' as const, param: 'id' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
    {
      name: 'brief-post',
      path: '/b/:slug',
      collection: { table: 'briefs', slugField: 'slug' },
      rss: true,
      meta: { title: '$record.title', description: 'A brief from the studio' },
      components: [{ type: 'text' as const, element: 'h1' as const, content: '$record.title' }],
    },
    {
      name: 'fees',
      path: '/fees',
      meta: { lang: 'en-US', title: 'Fees', description: 'Briefs and what they cost' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'brief-fees' },
          dataSource: { table: 'briefs' },
          children: [
            {
              // A line naming a field the reader may not read is not drawn at
              // all, so the title and the fee each have their own line
              type: 'container' as const,
              props: { className: 'brief-fee' },
              children: [
                { type: 'text' as const, content: '$record.title' },
                { type: 'text' as const, content: '$record.fee euros' },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'memos',
      path: '/memos',
      meta: { lang: 'en-US', title: 'Memos', description: 'Memos to staff' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'staff-memos' },
          dataSource: { table: 'staff_memos' },
          children: [
            { type: 'text' as const, props: { className: 'memo' }, content: '$record.subject' },
          ],
        },
      ],
    },
    {
      name: 'deliverables',
      path: '/deliverables',
      meta: { lang: 'en-US', title: 'Deliverables', description: 'What we hand over' },
      components: [
        {
          type: 'list' as const,
          props: { id: 'deliverable-list' },
          dataSource: { table: 'deliverables' },
          children: [
            {
              type: 'container' as const,
              props: { className: 'deliverable' },
              children: [
                { type: 'text' as const, content: '$record.name' },
                {
                  type: 'text' as const,
                  props: { className: 'deliverable-brief' },
                  content: '$record.title',
                },
                { type: 'text' as const, content: '$record.brief_fee euros' },
              ],
            },
          ],
        },
      ],
    },
    {
      name: 'deliverable',
      path: '/deliverables/:id',
      meta: { lang: 'en-US', title: 'Deliverable', description: 'One deliverable' },
      dataSource: { table: 'deliverables', mode: 'single' as const, param: 'id' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.name' },
        { type: 'text' as const, props: { className: 'for-brief' }, content: '$record.title' },
        { type: 'text' as const, content: '$record.brief_fee euros' },
      ],
    },
    {
      name: 'deliverable-post',
      path: '/d/:slug',
      collection: { table: 'deliverables', slugField: 'slug' },
      rss: { path: '/deliverables.xml', title: 'Deliverables' },
      meta: { title: '$record.title', description: 'Made for $record.title' },
      components: [
        { type: 'text' as const, element: 'h1' as const, content: '$record.name' },
        {
          type: 'text' as const,
          props: { className: 'previous' },
          content: '$collection.previous.title',
        },
        { type: 'text' as const, props: { className: 'next' }, content: '$collection.next.title' },
      ],
    },
    {
      name: 'enquire',
      path: '/enquire',
      meta: { lang: 'en-US', title: 'Enquire', description: 'Ask us about a brief' },
      components: [{ type: 'form' as const, formRef: 'enquiry' }],
    },
  ],
} as const

const STUDIO_BRIEFS_SQL = [
  `INSERT INTO teams (id, name) VALUES (1, 'Brand'), (2, 'Product')`,
  `INSERT INTO briefs (id, title, status, team, points, slug, fee) VALUES
     (101, 'Website refresh', 'published', 1, 3, 'website', 4800),
     (102, 'Spring campaign', 'published', 1, 5, 'spring', 6200),
     (103, 'Annual report', 'published', 2, 2, 'annual', 3100),
     (104, 'Zine relaunch', 'draft', 1, 40, 'zine', 9900)`,
  `INSERT INTO staff_memos (id, subject, addressee) VALUES
     (101, 'Your salary review is on Friday', 'lea.moreau@studio.example')`,
  `INSERT INTO deliverables (id, name, brief, slug) VALUES
     (201, 'Homepage mockup', 101, 'homepage'),
     (202, 'Cover artwork', 104, 'cover'),
     (203, 'Report layout', 103, 'layout')`,
  `INSERT INTO referrals (id, code, state, contact) VALUES
     (101, 'SPRING24', 'confirmed', 'ines.duval@client.example'),
     (102, 'ZINE24', 'pending', 'marc.leroy@client.example')`,
]

const PUBLISHED_BRIEFS = ['Website refresh', 'Spring campaign', 'Annual report'] as const
const DRAFT_BRIEF = 'Zine relaunch'

/** The titles the records API lists a visitor of the briefs table: the API control. */
async function apiBriefTitles(request: APIRequestContext): Promise<readonly string[]> {
  const response = await request.get('/api/tables/briefs/records')
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    readonly records: ReadonlyArray<{ readonly fields: { readonly title: string } }>
  }
  return body.records.map((record) => record.fields.title).toSorted()
}

/** The deliverables the records API lists a visitor, each with the brief title it copies. */
async function apiDeliverableTitles(
  request: APIRequestContext
): Promise<Readonly<Record<string, string | undefined>>> {
  const response = await request.get('/api/tables/deliverables/records')
  expect(response.status()).toBe(200)
  const body = (await response.json()) as {
    readonly records: ReadonlyArray<{
      readonly fields: {
        readonly name: string
        readonly title?: string
        readonly brief_fee?: number
      }
    }>
  }
  for (const record of body.records) expect(record.fields.brief_fee).toBeUndefined()
  return Object.fromEntries(body.records.map((record) => [record.fields.name, record.fields.title]))
}

/** The briefs a form's brief choice offers, read from its list as a visitor opens it. */
async function offeredBriefs(page: Page): Promise<readonly string[]> {
  const trigger = page.locator('[role="combobox"][data-name="brief"]')
  await trigger.click()
  const listbox = page.getByRole('listbox')
  await expect(listbox.getByRole('option').first()).toBeVisible()
  const labels = await listbox.getByRole('option').allInnerTexts()
  await page.keyboard.press('Escape')
  await expect(listbox).toBeHidden()
  return labels.map((label) => label.trim()).filter((label) => label.length > 0)
}

/** A visitor's enquiry about one brief, sent through the hosted form. */
const sendEnquiry = (request: APIRequestContext, brief: string) =>
  request.post('/api/forms/enquiry/submissions', { data: { sender: 'Probe', brief } })

/** A visitor's referral, sent through the hosted form. */
const sendReferral = (request: APIRequestContext, code: string, contact: string) =>
  request.post('/api/forms/refer/submissions', { data: { code, contact } })

/** What a form answers a submission it could not store, for a reason it names no field for. */
const GENERIC_SUBMISSION_REFUSAL = {
  error: 'submission_invalid',
  message: 'The submission could not be stored.',
}

test.describe('US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ: on an app with no auth, a page draws the rows the read rule admits', () => {
  test(
    'APP-TABLES-PUBLIC-READ-019: on an app with no auth, a list drawn from a table with a read rule, by its children or by its item template, carries only the rows the rule admits, in the page the server sends and after it loads, exactly as the records API lists them',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the studio's site, three published briefs and one draft
      await startServerWithSchema(studioBriefsApp)
      await executeQuery(STUDIO_BRIEFS_SQL)

      // AND (API control): the records API lists the visitor the three published briefs
      expect(await apiBriefTitles(request)).toEqual([...PUBLISHED_BRIEFS].toSorted())

      // WHEN: a visitor opens the briefs page
      const response = await page.goto('/briefs')
      const html = (await response?.text()) ?? ''

      // THEN (positive control): both lists draw every published brief
      expect(response?.status()).toBe(200)
      await expect(page.locator('#brief-titles .brief-title')).toHaveText([...PUBLISHED_BRIEFS])
      for (const title of PUBLISHED_BRIEFS) {
        await expect(page.locator('#brief-index').getByText(title)).toBeVisible()
      }

      // AND: the draft is in neither list, nor anywhere in the page the server sent
      expect(html).not.toContain(DRAFT_BRIEF)
      await expect(page.getByText(DRAFT_BRIEF)).toHaveCount(0)
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-020: on an app with no auth, a list nested in each row of another list draws only the rows the read rule admits in every row',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, executeQuery }) => {
      // GIVEN: the studio's site; Brand has two published briefs and the draft,
      // Product one published brief
      await startServerWithSchema(studioBriefsApp)
      await executeQuery(STUDIO_BRIEFS_SQL)

      // WHEN: a visitor opens the teams page, which lists each team's briefs in its row
      const response = await page.goto('/teams')
      const html = (await response?.text()) ?? ''
      const teamRow = (team: string) =>
        page.locator('#team-briefs .team-row').filter({ hasText: `Team ${team}` })

      // THEN (positive control): each row draws its team's published briefs
      await expect(teamRow('Brand').locator('.team-brief')).toHaveText([
        'Website refresh',
        'Spring campaign',
      ])
      await expect(teamRow('Product').locator('.team-brief')).toHaveText(['Annual report'])

      // AND: Brand's draft is drawn in no row, nor anywhere in the page the server sent
      expect(html).not.toContain(DRAFT_BRIEF)
      await expect(page.getByText(DRAFT_BRIEF)).toHaveCount(0)
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-021: on an app with no auth, the record page and the collection page of a row the read rule excludes answer 404, exactly as a record that does not exist, while an admitted row is shown',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the studio's site, its briefs seeded
      await startServerWithSchema(studioBriefsApp)
      await executeQuery(STUDIO_BRIEFS_SQL)

      // AND (API control): the records API answers the draft as a missing record
      const apiDraft = await request.get('/api/tables/briefs/records/104')
      const apiMissing = await request.get('/api/tables/briefs/records/999')
      expect(apiMissing.status()).toBe(404)
      expect(apiDraft.status()).toBe(404)

      // AND (positive control): a published brief opens on both pages
      const published = await page.goto('/briefs/101')
      expect(published?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Website refresh' })).toBeVisible()
      const post = await page.goto('/b/website')
      expect(post?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Website refresh' })).toBeVisible()

      // WHEN: a visitor opens the draft by its id and by its slug
      const draft = await page.goto('/briefs/104')
      const draftHtml = (await draft?.text()) ?? ''
      const draftPost = await page.goto('/b/zine')
      const draftPostHtml = (await draftPost?.text()) ?? ''

      // THEN: both answer 404, as a brief that does not exist does, and show nothing of it
      const missing = await page.goto('/briefs/999')
      expect(missing?.status()).toBe(404)
      const missingPost = await page.goto('/b/no-such-brief')
      expect(missingPost?.status()).toBe(404)
      expect(draft?.status()).toBe(404)
      expect(draftPost?.status()).toBe(404)
      expect(draftHtml).not.toContain(DRAFT_BRIEF)
      expect(draftPostHtml).not.toContain(DRAFT_BRIEF)
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-022: on an app with no auth, a KPI over a table with a read rule draws, in the page the server sends, the figure of the rows the rule admits, the figure the records API answers',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the studio's site; the published briefs are worth 3 + 5 + 2 points,
      // the draft 40
      await startServerWithSchema(studioBriefsApp)
      await executeQuery(STUDIO_BRIEFS_SQL)

      // AND (API control): the records API sums the visitor 10 points
      const figures = await request.get('/api/tables/briefs/aggregate?aggregate=points:sum')
      expect(figures.status()).toBe(200)
      expect(await figures.json()).toMatchObject({ aggregations: { sum: 10 } })

      // WHEN: a visitor opens the figures page
      const response = await page.goto('/figures')
      const html = (await response?.text()) ?? ''

      // THEN: the figure the server drew is 10, never the 50 the draft would make it
      const drawn = /data-role="kpi-value"[^>]*>([^<]*)</.exec(html)?.[1]?.trim()
      expect(drawn).toBe('10')

      // AND: the figure on the page once it loads is the same
      await expect(page.locator('#brief-points [data-role="kpi-value"]')).toHaveText('10')
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-023: on an app with no auth, the RSS feed of a collection over a table with a read rule carries only the rows the rule admits',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the studio's site, whose brief pages publish a feed
      await startServerWithSchema(studioBriefsApp)
      await executeQuery(STUDIO_BRIEFS_SQL)

      // WHEN: a feed reader fetches the feed
      const feed = await request.get('/feed.xml')
      const xml = await feed.text()

      // THEN (positive control): it carries an item per published brief
      expect(feed.status()).toBe(200)
      for (const title of PUBLISHED_BRIEFS) expect(xml).toContain(`<title>${title}</title>`)

      // AND: none for the draft, by title or by link
      expect(xml).not.toContain(DRAFT_BRIEF)
      expect(xml).not.toContain('/b/zine')
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-024: on an app with no auth, a grid, a gallery, a board and a chart over a table with a read rule, the sitemap and the CSV export show only the rows the rule admits',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the studio's site, its briefs seeded
      await startServerWithSchema(studioBriefsApp)
      await executeQuery(STUDIO_BRIEFS_SQL)

      // WHEN: a visitor opens the board, which draws the briefs four ways
      await page.goto('/board')

      // THEN (positive control): the grid, the gallery and the board each show a
      // published brief, and the chart counts the three published ones
      await expect(page.locator('#brief-grid').getByText('Website refresh')).toBeVisible()
      await expect(page.locator('#brief-gallery').getByText('Website refresh')).toBeVisible()
      await expect(page.locator('#brief-board').getByText('Website refresh')).toBeVisible()
      await expect(page.locator('#brief-chart')).toContainText('published')

      // AND: the draft is on none of them, and the chart has no draft bar
      await expect(page.getByText(DRAFT_BRIEF)).toHaveCount(0)
      await expect(page.locator('#brief-chart')).not.toContainText('draft')

      // WHEN: a crawler reads the sitemap and a visitor exports the briefs
      const sitemap = await (await request.get('/sitemap.xml')).text()
      const exported = await request.get('/api/tables/briefs/export')
      const csv = await exported.text()

      // THEN: the sitemap links every published brief and not the draft
      expect(sitemap).toContain('/b/website')
      expect(sitemap).not.toContain('/b/zine')

      // AND: the export carries the published briefs and not the draft
      expect(exported.status()).toBe(200)
      expect(csv).toContain('Website refresh')
      expect(csv).not.toContain(DRAFT_BRIEF)
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-025: on an app with no auth, the search palette finds the rows of a table with a read rule that the rule admits and never one it excludes',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the studio's site, its briefs seeded
      await startServerWithSchema(studioBriefsApp)
      await executeQuery(STUDIO_BRIEFS_SQL)

      // WHEN: a visitor searches for a published brief and for the draft
      const found = await request.get('/api/command-search?q=Website')
      const hidden = await request.get('/api/command-search?q=Zine')

      // THEN (positive control): the published brief answers, with its record page
      expect(found.status()).toBe(200)
      expect(await found.text()).toContain('Website refresh')

      // AND: the draft answers nothing, neither its title nor its id
      expect(hidden.status()).toBe(200)
      expect(await hidden.json()).toEqual([])
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-026: on an app with no auth, a read rule naming the signed-in person admits no row to a visitor, on a page as on the records API',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the studio's site and one memo addressed to a member of staff,
      // whose rule names the reader nobody can sign in to be
      await startServerWithSchema(studioBriefsApp)
      await executeQuery(STUDIO_BRIEFS_SQL)

      // AND (API control): the records API lists the visitor no memo, and
      // answers the memo as a missing one
      const list = await request.get('/api/tables/staff_memos/records')
      expect(list.status()).toBe(200)
      expect(((await list.json()) as { records: unknown[] }).records).toEqual([])
      expect((await request.get('/api/tables/staff_memos/records/101')).status()).toBe(404)

      // AND (positive control): the same site draws a published brief to her
      await page.goto('/briefs')
      await expect(page.locator('#brief-titles').getByText('Website refresh')).toBeVisible()

      // WHEN: the visitor opens the memos page
      const response = await page.goto('/memos')
      const html = (await response?.text()) ?? ''

      // THEN: the page draws no memo, in the page the server sent or after it loads
      expect(response?.status()).toBe(200)
      expect(html).not.toContain('Your salary review is on Friday')
      await expect(page.locator('#staff-memos .memo')).toHaveCount(0)
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-027: on an app with no auth, a field kept to signed-in readers reaches no visitor, on the records API or on a page, while the rest of the record does',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the studio's site, whose brief fees are kept to signed-in readers,
      // on an app where nobody signs in
      await startServerWithSchema(studioBriefsApp)
      await executeQuery(STUDIO_BRIEFS_SQL)

      // WHEN: a visitor reads a published brief and the list of briefs
      const single = await request.get('/api/tables/briefs/records/101')
      const list = await request.get('/api/tables/briefs/records')

      // THEN (positive control): she reads the brief's title
      expect(single.status()).toBe(200)
      const singleText = await single.text()
      expect(singleText).toContain('Website refresh')

      // AND: neither answer carries the fee
      expect(singleText).not.toContain('4800')
      expect(await list.text()).not.toContain('4800')

      // WHEN: she opens the fees page, whose list prints each brief's fee
      const response = await page.goto('/fees')
      const html = (await response?.text()) ?? ''

      // THEN: each published brief is drawn, and no fee is
      await expect(page.locator('#brief-fees .brief-fee')).toHaveCount(3)
      expect(html).toContain('Website refresh')
      for (const fee of ['4800', '6200', '3100']) expect(html).not.toContain(fee)
    }
  )

  test(
    "APP-TABLES-PUBLIC-READ-028: on an app with no auth, a page leaves out a value a record copies from a related record the read rule excludes, or from a related field kept to signed-in readers, in a list, on a record page, in a collection page's title, description and neighbours, and in its feed",
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the studio's site, whose public deliverables each copy their
      // brief's title and fee; the cover artwork belongs to the draft brief
      await startServerWithSchema(studioBriefsApp)
      await executeQuery(STUDIO_BRIEFS_SQL)

      // AND (API control): the records API lists every deliverable, copies the
      // title of a published brief, and leaves out the draft's title and every fee
      expect(await apiDeliverableTitles(request)).toEqual({
        'Homepage mockup': 'Website refresh',
        'Cover artwork': undefined,
        'Report layout': 'Annual report',
      })

      // WHEN: a visitor opens the list of deliverables
      const listHtml = (await (await page.goto('/deliverables'))?.text()) ?? ''

      // THEN (positive control): every deliverable is drawn, with the published briefs' titles
      await expect(page.locator('#deliverable-list .deliverable')).toHaveCount(3)
      await expect(page.locator('#deliverable-list .deliverable-brief')).toHaveText([
        'Website refresh',
        'Annual report',
      ])
      await expect(page.locator('#deliverable-list')).toContainText('Cover artwork')

      // AND: neither the draft's title nor any fee is in the page the server sent
      expect(listHtml).not.toContain(DRAFT_BRIEF)
      for (const fee of ['4800', '3100', '9900']) expect(listHtml).not.toContain(fee)

      // WHEN: she opens the cover artwork's record page
      const record = await page.goto('/deliverables/202')
      const recordHtml = (await record?.text()) ?? ''

      // THEN: the deliverable is shown, and nothing it copies from the draft brief
      expect(record?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Cover artwork' })).toBeVisible()
      expect(recordHtml).not.toContain(DRAFT_BRIEF)
      expect(recordHtml).not.toContain('9900')

      // AND (positive control): a published brief's deliverable page names its brief
      await page.goto('/deliverables/201')
      await expect(page.locator('.for-brief')).toHaveText('Website refresh')

      // WHEN: she opens the collection page of the deliverable before and after the cover
      const first = (await (await page.goto('/d/homepage'))?.text()) ?? ''

      // THEN: its title and description name its own brief, and its next link
      // (the cover) names no brief
      await expect(page).toHaveTitle('Website refresh')
      await expect(page.locator('meta[name="description"]')).toHaveAttribute(
        'content',
        'Made for Website refresh'
      )
      expect(first).not.toContain(DRAFT_BRIEF)
      const last = (await (await page.goto('/d/layout'))?.text()) ?? ''
      expect(last).not.toContain(DRAFT_BRIEF)

      // WHEN: she opens the cover's own collection page
      const cover = await page.goto('/d/cover')
      const coverHtml = (await cover?.text()) ?? ''

      // THEN: it is shown, its neighbours name their published briefs, and its
      // title and description carry nothing of the draft
      expect(cover?.status()).toBe(200)
      await expect(page.getByRole('heading', { name: 'Cover artwork' })).toBeVisible()
      await expect(page.locator('.previous')).toHaveText('Website refresh')
      await expect(page.locator('.next')).toHaveText('Annual report')
      expect(coverHtml).not.toContain(DRAFT_BRIEF)

      // WHEN: a feed reader fetches the deliverables feed
      const xml = await (await request.get('/deliverables.xml')).text()

      // THEN: the published briefs' titles head their items, and the draft's heads none
      expect(xml).toContain('<title>Website refresh</title>')
      expect(xml).toContain('<title>Annual report</title>')
      expect(xml).toContain('/d/cover')
      expect(xml).not.toContain(DRAFT_BRIEF)
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-029: on an app with no auth, a hosted form offers a visitor only the related records the read rule admits, standalone and embedded in a page, and refuses a submitted link to an excluded record exactly as one to a record that does not exist',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, page, request, executeQuery }) => {
      // GIVEN: the studio's site, whose enquiry form asks which brief a prospect means
      await startServerWithSchema(studioBriefsApp)
      await executeQuery(STUDIO_BRIEFS_SQL)

      // AND (API control): the records API lists the visitor the published briefs only
      expect(await apiBriefTitles(request)).toEqual([...PUBLISHED_BRIEFS].toSorted())

      // WHEN: a visitor opens the form on its own address
      const standaloneHtml = (await (await page.goto('/forms/enquiry'))?.text()) ?? ''

      // THEN: it offers the published briefs, and not the draft
      expect((await offeredBriefs(page)).toSorted()).toEqual([...PUBLISHED_BRIEFS].toSorted())
      expect(standaloneHtml).not.toContain(DRAFT_BRIEF)

      // WHEN: she opens the page the form is embedded in
      const embeddedHtml = (await (await page.goto('/enquire'))?.text()) ?? ''

      // THEN: it offers the same briefs
      expect((await offeredBriefs(page)).toSorted()).toEqual([...PUBLISHED_BRIEFS].toSorted())
      expect(embeddedHtml).not.toContain(DRAFT_BRIEF)

      // WHEN (positive control): she asks about a published brief
      const offered = await request.post('/api/forms/enquiry/submissions', {
        data: { sender: 'Camille Roy', brief: '101' },
      })

      // THEN: the enquiry is stored
      expect(offered.status()).toBe(201)

      // WHEN: she sends the id of a brief that does not exist, then the draft's
      const missing = await request.post('/api/forms/enquiry/submissions', {
        data: { sender: 'Probe', brief: '99999' },
      })
      const excluded = await request.post('/api/forms/enquiry/submissions', {
        data: { sender: 'Probe', brief: '104' },
      })

      // THEN: the draft is answered exactly as the missing brief, status and body
      expect(missing.status()).toBe(400)
      expect(excluded.status()).toBe(missing.status())
      expect(await excluded.json()).toEqual(await missing.json())

      // AND: only the enquiry about the published brief is stored
      const { rows } = await executeQuery('SELECT sender, brief FROM enquiries ORDER BY id')
      expect(rows.map((row) => [row['sender'], String(row['brief'])])).toEqual([
        ['Camille Roy', '101'],
      ])
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-030: on an app with no auth, a form refusing a value already taken names no field when the record holding it is one the read rule excludes or the field is kept to signed-in readers, while a taken value she may read is named',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, request, executeQuery }) => {
      // GIVEN: the studio's referral form; SPRING24 is a confirmed code the site
      // lists, ZINE24 a pending one it does not, and each contact is the studio's
      await startServerWithSchema(studioBriefsApp)
      await executeQuery(STUDIO_BRIEFS_SQL)

      // AND (API control): the records API lists the visitor the confirmed code, without its contact
      const listed = await (await request.get('/api/tables/referrals/records')).text()
      expect(listed).toContain('SPRING24')
      expect(listed).not.toContain('ZINE24')
      expect(listed).not.toContain('ines.duval@client.example')

      // WHEN (positive control): a visitor sends the confirmed code she can read
      const readable = await request.post('/api/forms/refer/submissions', {
        data: { code: 'SPRING24', contact: 'noa.petit@client.example' },
      })

      // THEN: she is told under the Code field
      expect(readable.status()).toBe(400)
      expect(((await readable.json()) as { fieldErrors: unknown }).fieldErrors).toEqual([
        { name: 'code', message: 'Code is already in use' },
      ])

      // WHEN: she sends the pending code, held by a record the read rule excludes
      const excluded = await request.post('/api/forms/refer/submissions', {
        data: { code: 'ZINE24', contact: 'noa.petit@client.example' },
      })

      // THEN: the generic refusal, which names no field and says nothing of the value
      expect(excluded.status()).toBe(422)
      const excludedBody = await excluded.json()
      expect(excludedBody).toEqual(GENERIC_SUBMISSION_REFUSAL)
      expect(JSON.stringify(excludedBody)).not.toMatch(/code|already|in use/i)

      // WHEN: she sends a new code with the contact of the confirmed referral,
      // a field kept to signed-in readers
      const unreadable = await request.post('/api/forms/refer/submissions', {
        data: { code: 'AUTUMN24', contact: 'ines.duval@client.example' },
      })

      // THEN: the same generic refusal
      expect(unreadable.status()).toBe(422)
      const unreadableBody = await unreadable.json()
      expect(unreadableBody).toEqual(GENERIC_SUBMISSION_REFUSAL)
      expect(JSON.stringify(unreadableBody)).not.toMatch(/contact|already|in use/i)

      // AND (API control): the records API answers the same three writes the
      // same way: a conflict on the code she can read, and for the other two
      // the answer a record that does not exist gets, naming no field. A write
      // of the contact, which she may not read and which has no write rule, is
      // refused as such on the records API, so the code writes leave it out.
      const apiWrite = (fields: Readonly<Record<string, string>>) =>
        request.post('/api/tables/referrals/records', { data: { fields } })
      const apiReadable = await apiWrite({ code: 'SPRING24' })
      expect(apiReadable.status()).toBe(409)
      expect(((await apiReadable.json()) as { field?: string }).field).toBe('code')
      const notFound = await request.get('/api/tables/referrals/records/99999')
      const codeWrites: ReadonlyArray<Readonly<Record<string, string>>> = [
        { code: 'ZINE24' },
        { code: 'AUTUMN24', contact: 'ines.duval@client.example' },
      ]
      for (const fields of codeWrites) {
        const answer = await apiWrite(fields)
        expect(answer.status()).toBe(notFound.status())
        expect(await answer.json()).toEqual(await notFound.json())
      }

      // AND: nothing was stored
      const { rows } = await executeQuery('SELECT code FROM referrals ORDER BY id')
      expect(rows).toEqual([{ code: 'SPRING24' }, { code: 'ZINE24' }])
    }
  )
})

// ============================================================================
// On an app with no `auth`, a page names only what its visitor may read
// (APP-TABLES-PUBLIC-READ-032)
//
// An allotment society's site, with no accounts. Its plots are public, but the
// state of a tenant's rent is the committee's, and a word left for the
// committee is written by anyone and read by nobody on the site. The sheds are
// the control: the same table, the same pages, every field and view open.
// ============================================================================

const allotmentTable = (id: number, name: string, committee: 'authenticated' | 'all') => ({
  id,
  name,
  fields: [
    { id: 1, name: 'plot', type: 'single-line-text' as const },
    {
      id: 2,
      name: 'state',
      type: 'single-select' as const,
      options: [
        { value: 'free', label: 'Free to rent' },
        { value: 'let', label: 'Let' },
      ],
    },
    {
      id: 3,
      name: 'rent_state',
      type: 'single-select' as const,
      options: [
        { value: 'paid-up', label: 'Paid up' },
        { value: 'two-letters', label: 'Two letters sent' },
      ],
    },
    { id: 4, name: 'word_left', type: 'single-line-text' as const },
  ],
  permissions: {
    read: 'all' as const,
    update: 'all' as const,
    fields: [
      { field: 'rent_state', read: committee, write: committee },
      { field: 'word_left', read: committee, write: 'all' as const },
    ],
  },
  views: [
    { id: `${name}-to-rent`, name: 'To rent', permissions: { read: 'all' as const } },
    { id: `${name}-reminders`, name: 'Committee round', permissions: { read: committee } },
  ],
})

/** A table's pages: its grids and a filter bar, then a board, a chart and the committee's view. */
const allotmentPages = (table: string) => [
  {
    name: table,
    path: `/${table}`,
    components: [
      { type: 'table' as const, dataSource: { table } },
      {
        type: 'table' as const,
        dataSource: { table },
        columns: [
          { field: 'plot', label: 'Plot' },
          { field: 'rent_state', label: 'Rent so far' },
        ],
      },
      {
        type: 'filter-bar' as const,
        publishes: { bindTo: `${table}-list` },
        fields: [
          { name: 'plot', label: 'Which plot', kind: 'text' as const },
          { name: 'rent_state', label: 'Which rent', kind: 'text' as const },
        ],
      },
      {
        type: 'table' as const,
        dataSource: { table, bindTo: `${table}-list`, sharedFilter: {} },
        columns: [{ field: 'plot', label: 'Plot' }],
      },
    ],
  },
  {
    name: `${table}-by-rent`,
    path: `/${table}/by-rent`,
    components: [
      { type: 'text' as const, element: 'h1' as const, content: 'Who has paid' },
      {
        type: 'kanban' as const,
        dataSource: { table },
        kanbanGroupBy: { field: 'state' },
        card: {
          colorField: 'rent_state',
          children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.plot' }],
        },
      },
      {
        type: 'chart' as const,
        dataSource: { table },
        chartType: 'bar' as const,
        xAxis: { field: 'rent_state' },
        chartAggregate: { function: 'count' as const, groupBy: 'rent_state' },
      },
      { type: 'table' as const, dataSource: { table, view: `${table}-reminders` } },
    ],
  },
]

const allotmentApp = {
  name: 'allotments',
  tables: [allotmentTable(1, 'plots', 'authenticated'), allotmentTable(2, 'sheds', 'all')],
  // A word for the committee: a form's question, on a field its visitor fills in and never reads
  forms: [
    {
      id: 1,
      name: 'leave-a-word',
      title: 'Leave a word',
      submitTo: { table: 'plots' },
      fields: [
        { kind: 'table-field' as const, column: 'plot', label: 'Your plot' },
        { kind: 'table-field' as const, column: 'word_left', label: 'A word for the committee' },
      ],
    },
  ],
  pages: [
    ...allotmentPages('plots'),
    ...allotmentPages('sheds'),
    {
      // Two ways to leave a word on a plot: a step on its row, a question in its drawer
      name: 'plot-words',
      path: '/plot-words',
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'plots' },
          columns: [
            { field: 'plot', label: 'Plot' },
            {
              type: 'actions' as const,
              label: 'Tell the committee',
              actions: [
                {
                  label: 'Ask for a call',
                  action: {
                    type: 'crud' as const,
                    operation: 'update' as const,
                    table: 'plots',
                    data: { word_left: 'Please call me' },
                  },
                },
              ],
            },
          ],
          onRowClick: { action: 'openSheet' as const, component: 'plot-drawer' },
        },
        {
          type: 'sheet' as const,
          id: 'plot-drawer',
          title: 'This plot',
          children: [
            {
              type: 'form' as const,
              dataSource: { table: 'plots', mode: 'single' as const, param: 'id' },
              fields: [
                { field: 'plot', label: 'Plot' },
                { field: 'word_left', label: 'A word on this plot' },
              ],
            },
          ],
        },
      ],
    },
  ],
}

const ALLOTMENTS_SQL = [
  `INSERT INTO plots (plot, state, rent_state) VALUES ('Plot 12, by the pump', 'let', 'two-letters')`,
  `INSERT INTO sheds (plot, state, rent_state) VALUES ('Shed 3, by the gate', 'let', 'two-letters')`,
]

/** What the pages of a table say of its rent, and of the view that follows it. */
const RENT_WORDS = {
  '': ['rent_state', 'two-letters', 'Two letters sent', 'Rent so far', 'Which rent'],
  '/by-rent': ['rent_state', '-reminders'],
} as const

const servedPage = async (request: APIRequestContext, path: string) => {
  const response = await request.get(path)
  expect(response.status(), path).toBe(200)
  return response.text()
}

/** An in-process worker keeps the first database it boots, so SQLite takes a server of its own. */
const onDatabase = (databaseEngine: 'sqlite' | 'postgres') =>
  databaseEngine === 'sqlite' ? { databaseEngine, mode: 'spawn' as const } : { databaseEngine }

/** APP-TABLES-PUBLIC-READ-032, shared by the @spec and the regression: the app is up. */
const expectPagesNameWhatAVisitorReads = async (page: Page) => {
  const { request } = page
  for (const [path, words] of Object.entries(RENT_WORDS)) {
    // WHEN: a visitor opens the sheds, all of whose fields and views are open to her
    // THEN: each page tells her of the rent (the control)
    const sheds = await servedPage(request, `/sheds${path}`)
    expect(
      words.filter((word) => sheds.includes(word)),
      `/sheds${path}`
    ).toEqual([...words])

    // WHEN: she opens the same page on the plots
    // THEN: nothing on it names the rent, its choices or the committee's view
    const plots = await servedPage(request, `/plots${path}`)
    expect(
      words.filter((word) => plots.includes(word)),
      `/plots${path}`
    ).toEqual([])
    expect(plots).not.toContain('word_left')
  }

  // AND: what she may read is drawn
  await page.goto('/plots')
  await expect(page.getByRole('cell', { name: 'Plot 12, by the pump' }).first()).toBeVisible()
  expect(await servedPage(request, '/plots')).toContain('Which plot')
  await page.goto('/plots/by-rent')
  await expect(page.getByRole('heading', { name: 'Who has paid' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Plot 12, by the pump' })).toBeVisible()

  // WHEN: she opens the form to leave a word
  // THEN: it asks its author's questions, the one on a field she may only write included
  await page.goto('/forms/leave-a-word')
  await expect(page.getByLabel('A word for the committee')).toBeVisible()
}

/** APP-TABLES-PUBLIC-READ-033, shared by the @spec and the regression: the app is up, with one plot. */
const expectAVisitorLeavesAWord = async (page: Page, executeQuery: ExecuteQueryFn) => {
  const wordStored = async () =>
    (await executeQuery(`SELECT word_left FROM plots`)).rows[0]?.word_left ?? null
  expect(await wordStored()).toBeNull()

  // WHEN: a visitor presses the step on the plot's row
  // THEN: the word its author wrote is stored
  await page.goto('/plot-words')
  const row = page.getByRole('row').filter({ hasText: 'Plot 12, by the pump' })
  await row.getByRole('button', { name: 'Ask for a call' }).click()
  await expect.poll(wordStored).toBe('Please call me')

  // WHEN: she opens the plot's drawer, answers its question and saves
  // THEN: her own word is stored, and the one before it was not shown to her
  await page.goto('/plot-words')
  await row.getByRole('cell', { name: 'Plot 12, by the pump' }).click()
  const question = page.getByRole('dialog').getByLabel('A word on this plot')
  await expect(question).toHaveValue('')
  expect(await page.content()).not.toContain('two-letters')
  await question.fill('The pump drips')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect.poll(wordStored).toBe('The pump drips')

  // WHEN: she renames the plot in the same drawer and leaves the question empty
  // THEN: the name is stored and the word stays as it was
  await page.goto('/plot-words')
  await row.getByRole('cell', { name: 'Plot 12, by the pump' }).click()
  await expect(question).toHaveValue('')
  await page
    .getByRole('dialog')
    .getByLabel('Plot', { exact: true })
    .fill('Plot 12, by the new pump')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect
    .poll(async () => (await executeQuery(`SELECT plot FROM plots`)).rows[0]?.plot)
    .toBe('Plot 12, by the new pump')
  expect(await wordStored()).toBe('The pump drips')
}

test.describe('US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ: on an app with no auth, a page names only what its visitor may read', () => {
  test(
    'APP-TABLES-PUBLIC-READ-032: on an app with no auth, a page names to its visitor only the fields, choices and views the records API serves her, and keeps a form’s question on a field she may only write',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        // GIVEN: an allotment society's site with no accounts, one plot and one shed
        await startServerWithSchema(allotmentApp, {
          ...onDatabase(databaseEngine),
          freshDatabase: true,
        })
        await executeQuery(ALLOTMENTS_SQL)

        // WHEN: a visitor opens the pages of the sheds, then of the plots
        // THEN: each names the fields and views she may read
        await expectPagesNameWhatAVisitorReads(page)
      }
    }
  )

  test(
    'APP-TABLES-PUBLIC-READ-033: on an app with no auth, a visitor fills in a field she may write and not read, by a step on a row and by the question of a drawer’s form, what she sent is stored, and a question left empty changes nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        // GIVEN: the same site, whose page of plots offers a step and a drawer to leave a word
        await startServerWithSchema(allotmentApp, {
          ...onDatabase(databaseEngine),
          freshDatabase: true,
        })
        await executeQuery(ALLOTMENTS_SQL)

        // WHEN: a visitor presses the step, then answers the drawer's question and saves
        // THEN: each word is stored
        await expectAVisitorLeavesAWord(page, executeQuery)
      }
    }
  )
})

/** The edit form of one record of `table`, asking `fields` by name and label. */
const libraryForm = (table: string, fields: Readonly<Record<string, string>>) => ({
  type: 'form' as const,
  dataSource: { table, mode: 'single' as const, param: 'id' },
  fields: Object.entries(fields).map(([field, label]) => ({ field, label })),
  action: {
    type: 'crud' as const,
    operation: 'update' as const,
    table,
    submitLabel: 'Save',
  },
})

/**
 * A tool library with no accounts, open to everyone to read and to change, but
 * for the fields its caretaker fills in: their `write` admits signed-in people,
 * or names a role, and such a site has neither. A visitor reads `serviced_on` and not
 * `inspection`; `word_left` is the twin she may write. She reads every field of a
 * workbench, and only some of a tool's.
 */
const toolLibraryApp = {
  name: 'tool-library',
  tables: [
    {
      id: 1,
      name: 'tools',
      fields: [
        { id: 1, name: 'tool', type: 'single-line-text' as const },
        { id: 2, name: 'serviced_on', type: 'single-line-text' as const },
        { id: 3, name: 'word_left', type: 'single-line-text' as const },
        { id: 4, name: 'inspection', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'all' as const,
        update: 'all' as const,
        fields: [
          { field: 'serviced_on', read: 'all' as const, write: 'authenticated' as const },
          { field: 'word_left', read: 'authenticated' as const, write: 'all' as const },
          {
            field: 'inspection',
            read: 'authenticated' as const,
            write: 'authenticated' as const,
          },
        ],
      },
    },
    {
      id: 2,
      name: 'workbenches',
      fields: [
        { id: 1, name: 'place', type: 'single-line-text' as const },
        { id: 2, name: 'serviced_on', type: 'single-line-text' as const },
        { id: 3, name: 'keeper', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'all' as const,
        update: 'all' as const,
        fields: [
          { field: 'serviced_on', read: 'all' as const, write: 'authenticated' as const },
          { field: 'keeper', read: 'all' as const, write: ['admin'] },
        ],
      },
    },
  ],
  pages: [
    {
      name: 'shelf',
      path: '/shelf',
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'tools' },
          columns: [
            { field: 'tool', label: 'Tool' },
            {
              type: 'actions' as const,
              label: 'Care',
              actions: [
                {
                  label: 'Ask for a repair',
                  action: {
                    type: 'crud' as const,
                    operation: 'update' as const,
                    table: 'tools',
                    data: { word_left: 'Please repair it' },
                  },
                },
                {
                  label: 'Mark as inspected',
                  action: {
                    type: 'crud' as const,
                    operation: 'update' as const,
                    table: 'tools',
                    data: { inspection: 'Passed' },
                  },
                },
              ],
            },
          ],
          onRowClick: { action: 'openSheet' as const, component: 'tool-sheet' },
        },
        {
          type: 'sheet' as const,
          id: 'tool-sheet',
          title: 'This tool',
          children: [
            libraryForm('tools', {
              tool: 'Tool',
              serviced_on: 'Last service',
              word_left: 'A word on this tool',
              inspection: 'Inspection',
            }),
          ],
        },
      ],
    },
    {
      name: 'workbenches',
      path: '/workbenches',
      components: [
        {
          type: 'table' as const,
          dataSource: { table: 'workbenches' },
          columns: [
            { field: 'place', label: 'Place', editable: true },
            { field: 'serviced_on', label: 'Last service', editable: true },
            { field: 'keeper', label: 'Keeper', editable: true },
          ],
        },
      ],
    },
    {
      name: 'workbench',
      path: '/workbenches/:id',
      dataSource: { table: 'workbenches', mode: 'single' as const, param: 'id' },
      components: [
        libraryForm('workbenches', {
          place: 'Place',
          serviced_on: 'Last service',
          keeper: 'Keeper',
        }),
      ],
    },
  ],
}

const TOOL_LIBRARY_SQL = [
  `INSERT INTO tools (id, tool, serviced_on) VALUES (1, 'Post hole digger', '3 March')`,
  `INSERT INTO workbenches (id, place, serviced_on, keeper) VALUES (1, 'By the window', '3 March', 'Hugo')`,
]

/** APP-TABLES-PUBLIC-READ-034: the app is up, with one tool and one workbench. */
const expectPageOffersOnlyWhatAVisitorWrites = async (page: Page, executeQuery: ExecuteQueryFn) => {
  const stored = async (table: 'tools' | 'workbenches') =>
    (await executeQuery(`SELECT * FROM ${table} WHERE id = 1`)).rows[0]

  // WHEN: a visitor opens the shelf
  await page.goto('/shelf')
  const row = page.getByRole('row').filter({ hasText: 'Post hole digger' })

  // THEN: the row offers the step writing a field she may write (the control),
  // and not the one writing a field kept to signed-in people
  await expect(row.getByRole('button', { name: 'Ask for a repair' })).toBeVisible()
  await expect(row.getByRole('button', { name: 'Mark as inspected' })).toHaveCount(0)

  // WHEN: she opens the tool's sheet
  await row.getByRole('cell', { name: 'Post hole digger' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByLabel('Tool', { exact: true })).toHaveValue('Post hole digger')

  // THEN: its form asks the fields she may write, and neither of the two others
  await expect(sheet.getByLabel('A word on this tool')).toBeVisible()
  await expect(sheet.locator('[name="serviced_on"]')).toHaveCount(0)
  await expect(sheet.locator('[name="inspection"]')).toHaveCount(0)

  // WHEN: she corrects the tool's name and saves
  await sheet.getByLabel('Tool', { exact: true }).fill('Two-handed digger')
  await sheet.getByRole('button', { name: 'Save' }).click()

  // THEN: the name is stored, and the two others are as they were
  await expect.poll(async () => (await stored('tools'))?.tool).toBe('Two-handed digger')
  expect(await stored('tools')).toMatchObject({ serviced_on: '3 March', inspection: null })

  // WHEN: she opens the list of workbenches, whose every field she reads, and
  // double-clicks the cell of the place (the control)
  await page.goto('/workbenches')
  const cell = (field: string) => page.locator(`td[data-field="${field}"]`).first()
  const editorIn = (field: string) => cell(field).locator('input, textarea')
  await expect(cell('keeper')).toHaveText('Hugo')
  await cell('place').dblclick()

  // THEN: it opens an editor
  await expect(editorIn('place')).toBeVisible()
  await editorIn('place').press('Escape')
  await expect(editorIn('place')).toHaveCount(0)

  // WHEN: she double-clicks the cells of the last service and of the keeper
  // THEN: neither opens one
  await cell('serviced_on').dblclick()
  await expect(editorIn('serviced_on')).toHaveCount(0)
  await cell('keeper').dblclick()
  await expect(editorIn('keeper')).toHaveCount(0)

  // WHEN: she opens the page of a workbench
  await page.goto('/workbenches/1')
  const place = page.getByLabel('Place', { exact: true })
  await expect(place).toHaveValue('By the window')

  // THEN: its form asks the place, and neither the date of the last service nor
  // its keeper, whom admins name
  await expect(page.locator('input[name="serviced_on"]')).toHaveCount(0)
  await expect(page.locator('input[name="keeper"]')).toHaveCount(0)

  // WHEN: she corrects the place and saves
  await place.fill('By the north window')
  await page.getByRole('button', { name: 'Save' }).click()

  // THEN: the place is stored, and the two others are as they were
  await expect.poll(async () => (await stored('workbenches'))?.place).toBe('By the north window')
  expect(await stored('workbenches')).toMatchObject({ serviced_on: '3 March', keeper: 'Hugo' })
}

test.describe('US-TABLES-PERMISSIONS-PUBLIC-ANONYMOUS-READ: on an app with no auth, a page offers its visitor only the fields she may write', () => {
  test(
    'APP-TABLES-PUBLIC-READ-034: on an app with no auth, a field whose `write` is `authenticated` or names roles is offered to no visitor: no step writes it, a form asks no input for it, and saving that form stores the rest',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      for (const databaseEngine of ['sqlite', 'postgres'] as const) {
        // GIVEN: a tool library's site with no accounts, one tool and one workbench
        await startServerWithSchema(toolLibraryApp, {
          ...onDatabase(databaseEngine),
          freshDatabase: true,
        })
        await executeQuery(TOOL_LIBRARY_SQL)

        // WHEN: a visitor opens the shelf, the tool's sheet and the workbench's page
        // THEN: she is offered the fields she may write, and those alone
        await expectPageOffersOnlyWhatAVisitorWrites(page, executeQuery)
      }
    }
  )
})
