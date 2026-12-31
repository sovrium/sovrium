/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard GLOBAL INDEXED SEARCH.
 *
 * Two surfaces in one feature:
 *   1. `GET /api/admin/search?q=` — a FULLY INDEXED, admin-only global search
 *      that spans EVERY admin entity kind in one full-text query and returns
 *      the matches GROUPED BY TYPE. The seven kinds:
 *        record | submission | run | user | file | conversation | connection
 *   2. The ⌘K command palette, a cross-entity global search. The palette dialog ("Search")
 *      + its ⌘K open shortcut are owned by a11y-keyboard.spec.ts; this spec asserts what the
 *      search shows — grouped cross-entity results, a per-result type badge + deep-link, the
 *      loading / empty / no-results states with operator microcopy, and the
 *      global (not page-scoped) search-field label.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/global-search.md
 * Source: src/admin/config/components/console-shell.ts
 * Schemas:
 *   - Response — src/domain/models/api/admin/search/search.ts
 *     (`adminSearchResponseSchema` — grouped cross-entity S4 allow-list)
 * Backing store:
 *   - src/infrastructure/database/drizzle/schema/admin-search.ts (PG: tsvector + GIN)
 *   - src/infrastructure/database/drizzle/schema-sqlite/admin-search.ts (SQLite: FTS5)
 *     The full-text query is dialect-dispatched on `isSqliteRuntime()` — BOTH
 *     dialects work (the SQLite FTS5 path does NOT degrade like the public
 *     record-search `search_index`). The @regression below runs on BOTH engines
 *     via `eachDialect` to prove it.
 * Related:
 *   - US-ADMIN-CONSOLE-DASHBOARD-A11Y-KEYBOARD (the ⌘K palette OPEN + focus)
 *   - US-ADMIN-CONSOLE-DASHBOARD-SHELL-SPA (a ⌘K result swaps `#admin-surface-content`)
 *   - US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV (the deep-link surfaces each result lands on)
 *   - US-ADMIN-CONSOLE-DASHBOARD-COMPONENT-RECORD-DRAWER (the record deep-link opens the
 *     record-detail drawer, auto-opened from `?record=`)
 *
 * Two blocks, deliberately kept apart: the search contract (`-001 .. -008`, `-REGRESSION`,
 * `-SYSTEM-*`) and what the index may hold of a submission (DEC-080: `-009 .. -011`,
 * `-REGRESSION-2`), so a failure of one is not reported as a failure of the other.
 *
 * Index-maintenance strategy (lazy rebuild) + its STALENESS TRADEOFF are
 * documented on the response model. These specs tolerate the rebuild window by
 * polling the endpoint until the seeded entity is indexed (never asserting a
 * mutation appears in the SAME tick).
 *
 * Security (S1 anti-enumeration): `/api/admin/search` mounts under the
 * `/api/admin/*` `requireAdminTier` catch-all, so anonymous + non-admin
 * (member) callers receive 404 — never 401/403.
 */

import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { adminSearchResponseSchema } from '@/domain/models/api/admin/search/search'
import { saveConsoleLanguage, signInConsoleViewer } from '@/specs/admin/console/_helpers'
import { test, expect, eachDialect } from '@/specs/fixtures'
import type { DatabaseDialect } from '@/specs/fixtures/dialect-parameterize'
import type { ServerFixtures } from '@/specs/fixtures/types'
import type { Locator, Page } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Search Admin' }

/**
 * An auth-enabled app the dashboard auto-mounts on (ADR-021), carrying the
 * families that seed several searchable entity kinds: a table (records), a form
 * that stores submissions, and a connection (a secret-free `name`). Users come
 * from the admin bootstrap. The distinctive query token `Zaphod` is planted in
 * a record + a submission + a connection name + a user e-mail so a single
 * multi-type query returns more than one kind.
 */
const buildSearchApp = () => ({
  name: 'admin-dashboard-global-search-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  env: [{ key: 'ZAPHOD_API_KEY', required: false }],
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'note', type: 'long-text' as const },
      ],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'contact-form',
      title: 'Contact us',
      path: '/contact',
      // Ledger-only (no submitTo.table) so a submission seeds the submissions
      // index WITHOUT also writing a contacts row (keeps record/submission
      // counts independent — mirrors the overview spec's storeSubmission form).
      submitTo: { storeSubmission: true as const },
      fields: [
        {
          kind: 'standalone' as const,
          name: 'message',
          inputType: 'long-text' as const,
          required: true,
        },
      ],
    },
  ],
  connections: [
    {
      // The connection's secret-free LABEL ("Zaphod CRM connection") is what the
      // index stores as `title` and what the search matches. The kebab-case
      // `name` is the $connection.NAME identifier. The credentials in `props`
      // (`key`) are NEVER indexed or returned (S4).
      name: 'zaphod-crm',
      label: 'Zaphod CRM connection',
      type: 'apiKey' as const,
      props: { key: '$env.ZAPHOD_API_KEY' },
    },
  ],
})

/**
 * Poll `GET /api/admin/search?q=` until the response (parsed against the
 * canonical schema) satisfies `predicate`, tolerating the lazy-rebuild window.
 * Returns the satisfying parsed response.
 */
const searchUntil = async (
  request: {
    get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
  },
  query: string,
  predicate: (parsed: typeof adminSearchResponseSchema.Type) => boolean
): Promise<typeof adminSearchResponseSchema.Type> => {
  let last: typeof adminSearchResponseSchema.Type | undefined
  await expect
    .poll(
      async () => {
        const res = await request.get(`/api/admin/search?q=${encodeURIComponent(query)}`)
        if (res.status() !== 200) return false
        last = decodeOrThrow(adminSearchResponseSchema)(await res.json())
        return predicate(last)
      },
      { timeout: 15_000, intervals: [250, 500, 1000] }
    )
    .toBe(true)
  // `last` is set by the final satisfying poll iteration.
  expect(last).toBeDefined()
  return last as typeof adminSearchResponseSchema.Type
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH: admin-only indexed search across every entity kind', () => {
  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-001: GET /api/admin/search returns grouped cross-entity results for a multi-type query',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to the search app, with a record + a
      // submission + a connection all carrying the token "Zaphod".
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Zaphod Beeblebrox', note: 'two heads' },
      })
      await page.request.post('/api/forms/contact-form/submissions', {
        data: { message: 'Zaphod would like a quote' },
      })

      // WHEN: the admin queries the global search for the shared token.
      // THEN: 200 with a body parseable against the canonical schema, and the
      // results span MORE THAN ONE entity kind (a record + a connection at
      // least — the connection NAME matches; the record name matches).
      const parsed = await searchUntil(
        page.request,
        'Zaphod',
        (p) =>
          p.groups.some((g) => g.type === 'record' && g.results.length > 0) &&
          p.groups.some((g) => g.type === 'connection' && g.results.length > 0)
      )
      expect(parsed.query).toBe('Zaphod')
      // The groups are typed per the closed entity-kind enum; more than one
      // present kind proves the search is genuinely cross-entity (not per-table).
      const presentKinds = parsed.groups.filter((g) => g.results.length > 0).map((g) => g.type)
      expect(new Set(presentKinds).size).toBeGreaterThanOrEqual(2)
    }
  )

  // The search promises every record of every table the operator may read,
  // never "the first 500". The table below holds a few hundred records more
  // than that, written in one statement, and the record looked for is the
  // last of them. The first one is found as well: the control that the index
  // answers at all, so the failure can only be the record's position.
  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-035: a record entered after the first 500 records of its table is found by the console search, as the first one is',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin signed in, and a contacts table holding 802 records:
      // Trillian Astra first, 800 visitors, then Marvin Paranoid last
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const visitors = Array.from(
        { length: 800 },
        (_, i) => `('Visitor ${String(i + 1).padStart(3, '0')}', 'walk-in')`
      )
      await executeQuery(
        `INSERT INTO contacts (name, note) VALUES ${[
          "('Trillian Astra', 'first contact')",
          ...visitors,
          "('Marvin Paranoid', 'last contact')",
        ].join(', ')}`
      )
      const { rows } = await executeQuery('SELECT COUNT(*) AS n FROM contacts')
      expect(Number(rows[0]?.n)).toBe(802)

      // WHEN: the admin searches for the first record
      // THEN: it is found (the index answers for this table)
      const first = await searchUntil(page.request, 'Trillian', (p) =>
        p.groups.some(
          (g) => g.type === 'record' && g.results.some((r) => r.title === 'Trillian Astra')
        )
      )
      expect(first.query).toBe('Trillian')

      // WHEN: the admin searches for the last record
      // THEN: it is found too, deep-linking to its row in the contacts grid
      const last = await searchUntil(page.request, 'Marvin', (p) =>
        p.groups.some(
          (g) => g.type === 'record' && g.results.some((r) => r.title === 'Marvin Paranoid')
        )
      )
      const marvin = last.groups
        .flatMap((g) => g.results)
        .find((r) => r.title === 'Marvin Paranoid')
      expect(marvin?.href).toMatch(/^\/_admin\/records\/contacts\?record=/)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-002: each result carries its entity type and a deep-link href',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in with a matching record seeded.
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Zaphod Beeblebrox' },
      })

      // WHEN: the admin queries for the token and a record result is present.
      const parsed = await searchUntil(page.request, 'Zaphod', (p) =>
        p.groups.some((g) => g.type === 'record' && g.results.length > 0)
      )

      // THEN: the record result deep-links into the tables surface with the
      // record id as the `?record=` param (the UI auto-opens the drawer there).
      const recordGroup = parsed.groups.find((g) => g.type === 'record')
      expect(recordGroup).toBeDefined()
      const recordHit = recordGroup!.results[0]!
      expect(recordHit.type).toBe('record')
      expect(recordHit.href).toMatch(/^\/_admin\/records\/contacts\?record=/)
      expect(recordHit.entityId.length).toBeGreaterThan(0)

      // AND: the connection result deep-links to the connections surface, and
      // its title is the secret-free NAME only.
      const connectionGroup = parsed.groups.find((g) => g.type === 'connection')
      const connectionHit = connectionGroup?.results[0]
      if (connectionHit) {
        expect(connectionHit.href).toBe('/_admin/connections')
        expect(connectionHit.title).toBe('Zaphod CRM connection')
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-003: selecting a record result lands on /_admin/records/{name} with the record drawer open',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the shell with a record seeded + indexed.
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Zaphod Beeblebrox' },
      })
      // Wait for the record to be indexed (lazy-rebuild window) before driving
      // the palette UI so the result is present when we open it.
      await searchUntil(page.request, 'Zaphod', (p) =>
        p.groups.some((g) => g.type === 'record' && g.results.length > 0)
      )
      await page.goto('/_admin')

      // WHEN: the admin opens the ⌘K palette, searches, and picks the record.
      await page.keyboard.press('ControlOrMeta+k')
      const palette = page.getByRole('dialog', { name: 'Search' })
      await expect(palette).toBeVisible()
      await palette.getByRole('combobox').fill('Zaphod')

      // THEN: the palette renders a "Records" result group with a typed
      // result option the admin can select.
      const recordOption = palette
        .getByRole('option', { name: /Zaphod/ })
        // the assistant row reads the typed words back and is drawn first
        .filter({ hasNotText: /about this app/i })
        // so does the Search data row, which names where the words are looked for
        .filter({ hasNotText: /^Search “/ })
        .first()
      await expect(recordOption).toBeVisible()
      await recordOption.click()

      // THEN: navigation lands on the contacts grid with the record drawer open
      // (the `?record=` deep-link auto-opens the drawer).
      await expect(page).toHaveURL(/\/_admin\/records\/contacts\?record=/)
      await expect(
        page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
      ).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-004: selecting a connection result lands on /_admin/connections',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the shell; the connection "Zaphod CRM connection" is
      // declared in config so it is indexed at boot.
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await searchUntil(page.request, 'Zaphod', (p) =>
        p.groups.some((g) => g.type === 'connection' && g.results.length > 0)
      )
      await page.goto('/_admin')

      // WHEN: the admin searches and picks the connection result.
      await page.keyboard.press('ControlOrMeta+k')
      const palette = page.getByRole('dialog', { name: 'Search' })
      await palette.getByRole('combobox').fill('Zaphod')
      const connectionOption = palette.getByRole('option', { name: /Zaphod CRM connection/ })
      await expect(connectionOption).toBeVisible()
      await connectionOption.click()

      // THEN: navigation lands on the connections surface.
      await expect(page).toHaveURL(/\/_admin\/connections$/)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-005: a user result deep-links to the accounts directory',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in. The admin bootstrap creates the admin user
      // (e-mail admin@example.com), which is indexed as a `user` entity.
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin searches for an e-mail substring of an account.
      const parsed = await searchUntil(page.request, 'admin@example.com', (p) =>
        p.groups.some((g) => g.type === 'user' && g.results.length > 0)
      )

      // THEN: the user result deep-links to the accounts directory, and its
      // title is the secret-free e-mail/display label (never a password hash).
      const userHit = parsed.groups.find((g) => g.type === 'user')!.results[0]!
      expect(userHit.type).toBe('user')
      expect(userHit.href).toBe('/_admin/users')
      expect(userHit.title).toContain('admin@example.com')
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-006: the palette renders loading, empty (no query), and no-results states with operator microcopy',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the shell.
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      await page.keyboard.press('ControlOrMeta+k')
      const palette = page.getByRole('dialog', { name: 'Search' })
      await expect(palette).toBeVisible()

      // THEN (EMPTY): with no query typed, the palette shows the calm prompt
      // NAMING THE CORPUS — what is reachable from here, not a results list:
      // the kinds this app declares (tables, forms, connections and sign-in),
      // joined « a, b and c », and no kind it does not declare.
      const emptyPrompt = palette.getByText(
        'Type to search records, submissions, connections and users.',
        { exact: true }
      )
      await expect(emptyPrompt).toBeVisible()

      // AND: that prompt is DISTINCT from the search field's own placeholder.
      //
      // An empty palette printing the same sentence twice, once as chrome and once as
      // body, would not say what can be searched. Comparing the two rendered values is
      // what makes a collapse into one sentence a failure rather than a silent
      // regression.
      const placeholder = await palette.getByRole('combobox').getAttribute('placeholder')
      expect(
        (await emptyPrompt.textContent())?.trim(),
        'the empty prompt is echoing the search-field placeholder again'
      ).not.toBe(placeholder)

      // WHEN: the admin types a query the index will not match, with the search
      // response HELD open so the in-flight state is observable rather than
      // raced. `loading` is raised from the keystroke and would otherwise last
      // only the ~200ms debounce plus a round-trip — a window a loaded machine can step
      // over.
      const searchGate = Promise.withResolvers<void>()
      // Matched on the pathname SUFFIX: the endpoint is mount-relative, and a
      // glob over the query string is the pattern that silently matches nothing.
      await page.route(
        (url) => url.pathname.endsWith('/api/admin/search'),
        async (route) => {
          await searchGate.promise
          await route.continue()
        }
      )
      await palette.getByRole('combobox').fill('zzz-nothing-matches-this')

      // THEN (LOADING): the palette announces the search in flight, in the
      // console's own language. Read off `role="status"` — the ONE live region
      // the body renders — so the loading and no-results states are asserted
      // through the same handle and cannot both be satisfied at once.
      await expect(palette.getByRole('status')).toHaveText('Searching…')

      // WHEN: the response is released.
      searchGate.resolve()
      await page.unroute((url) => url.pathname.endsWith('/api/admin/search'))

      // THEN (NO-RESULTS): the same live region turns over to a distinct "no
      // results" status naming the searched term.
      await expect(palette.getByRole('status')).toHaveText(
        /No results for\s+“?\s*zzz-nothing-matches-this/
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-007: the palette search field names both of its jobs — going to a page and searching the data — not a page jump alone',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the shell.
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the admin opens the ⌘K command palette.
      await page.keyboard.press('ControlOrMeta+k')
      const palette = page.getByRole('dialog', { name: 'Search' })

      // THEN: the search field names both of its jobs — the palette opens on a
      // Go to group (`-030`) and searches the data (`-006`) — never a page
      // jump alone
      const searchField = palette.getByRole('combobox')
      await expect(searchField).toBeVisible()
      await expect(searchField).toHaveAttribute('placeholder', 'Go to a page, or search…')
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-008: unauthenticated and member callers receive 404 on GET /api/admin/search (anti-enumeration, S1)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signOut, createAuthenticatedMember }) => {
      // GIVEN: a running search app with auth enabled. The `member` role is the
      // default app role — explicitly NOT in the admin tier {admin, operator}.
      await startServerWithSchema(buildSearchApp())

      // WHEN: an unauthenticated caller hits the endpoint (defensive sign-out
      // to prevent session bleed across server restarts).
      await signOut()
      const unauthResponse = await page.request.get('/api/admin/search?q=Zaphod')

      // THEN: 404 (not 401/403) — anti-enumeration forbids leaking the admin
      // route surface to non-admins.
      expect(unauthResponse.status()).toBe(404)

      // WHEN: a signed-in member tries the same endpoint.
      await createAuthenticatedMember({
        email: 'member@example.com',
        password: 'MemberPass123!',
        name: 'App Member',
      })
      const memberResponse = await page.request.get('/api/admin/search?q=Zaphod')

      // THEN: 404 — non-admin tier receives 404, never 403, per anti-enum.
      expect(memberResponse.status()).toBe(404)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — one cross-entity workflow, run on BOTH dialects.
  //
  // The SQLite FTS5 path WORKS as the PostgreSQL one does (it does not degrade).
  // Running this workflow under `eachDialect` proves the indexed global search returns
  // grouped cross-entity matches on BOTH SQLite (FTS5 virtual table) AND PostgreSQL
  // (tsvector + GIN) — threading
  // `{ databaseEngine: dialect }` into `startServerWithSchema`.
  // ==========================================================================
  eachDialect('ADMIN-DASHBOARD-GLOBAL-SEARCH workflow', (dialect) => {
    test(
      `ADMIN-DASHBOARD-GLOBAL-SEARCH-REGRESSION: an admin indexed-searches across entity kinds, deep-links into a record, and non-admins are 404'd [${dialect}]`,
      { tag: ['@regression', '@domain:admin'] },
      async ({
        startServerWithSchema,
        page,
        signIn,
        signOut,
        signUp,
        createAuthenticatedMember,
        executeQuery,
      }) => {
        test.setTimeout(240_000)

        // Coverage map — every @spec test in this file is named in a step below:
        //   001 + 002 + 004 + 005 — the "grouped cross-entity results" step
        //   003 — the "record deep-link opens the drawer" step
        //   006 + 007 — the "global search field + microcopy" step
        //   008 — the "anti-enum 404" step
        //   017 — the "retired kind never returned, deleted at rebuild" step, just before it
        //   035 — the "every record of a table is findable" step, on the search app 031 boots last
        //   036 — the "found by its automation and its status" step, on an app of its own, last
        await test.step('GIVEN: an admin signed in to the search app on this dialect', async () => {
          await startServerWithSchema(buildSearchApp(), {
            adminBootstrap: ADMIN,
            databaseEngine: dialect,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('AND: a record + a submission carrying the shared token are seeded', async () => {
          const rec = await page.request.post('/api/tables/contacts/records', {
            data: { name: 'Zaphod Beeblebrox', note: 'two heads' },
          })
          expect([200, 201]).toContain(rec.status())
          const sub = await page.request.post('/api/forms/contact-form/submissions', {
            data: { message: 'Zaphod would like a quote' },
          })
          expect([200, 201]).toContain(sub.status())
        })

        await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-001 + ADMIN-DASHBOARD-GLOBAL-SEARCH-002 + ADMIN-DASHBOARD-GLOBAL-SEARCH-004 + ADMIN-DASHBOARD-GLOBAL-SEARCH-005: the global search returns grouped cross-entity results with typed deep-links + secret-free titles — FTS works on this dialect', async () => {
          const parsed = await searchUntil(
            page.request,
            'Zaphod',
            (p) =>
              p.groups.some((g) => g.type === 'record' && g.results.length > 0) &&
              p.groups.some((g) => g.type === 'connection' && g.results.length > 0)
          )
          expect(parsed.query).toBe('Zaphod')
          // GLOBAL-SEARCH-001: results span ≥ 2 present kinds.
          const presentKinds = parsed.groups.filter((g) => g.results.length > 0).map((g) => g.type)
          expect(new Set(presentKinds).size).toBeGreaterThanOrEqual(2)
          // GLOBAL-SEARCH-002 + 004: the connection result deep-links to
          // /_admin/connections with a secret-free title (the label, no token).
          const connectionHit = parsed.groups.find((g) => g.type === 'connection')!.results[0]!
          expect(connectionHit.type).toBe('connection')
          expect(connectionHit.href).toBe('/_admin/connections')
          expect(connectionHit.title).toBe('Zaphod CRM connection')
          // GLOBAL-SEARCH-002: the record deep-links to the tables surface with
          // the record id as the ?record= param.
          const recordHit = parsed.groups.find((g) => g.type === 'record')!.results[0]!
          expect(recordHit.href).toMatch(/^\/_admin\/records\/contacts\?record=/)
          // GLOBAL-SEARCH-005: the admin account is indexed as a user result
          // deep-linking to the accounts directory, secret-free.
          const userResults = await searchUntil(page.request, 'admin@example.com', (p) =>
            p.groups.some((g) => g.type === 'user' && g.results.length > 0)
          )
          const userHit = userResults.groups.find((g) => g.type === 'user')!.results[0]!
          expect(userHit.href).toBe('/_admin/users')
          expect(userHit.title).toContain('admin@example.com')
        })

        await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-006 + ADMIN-DASHBOARD-GLOBAL-SEARCH-007: the broadened palette renders the global search field + empty/no-results microcopy', async () => {
          await page.goto('/_admin')
          await page.keyboard.press('ControlOrMeta+k')
          const palette = page.getByRole('dialog', { name: 'Search' })
          await expect(palette).toBeVisible()
          // GLOBAL-SEARCH-007: the search field names going to a page and searching.
          await expect(palette.getByRole('combobox')).toHaveAttribute(
            'placeholder',
            'Go to a page, or search…'
          )
          // GLOBAL-SEARCH-006: the empty prompt NAMES THE CORPUS rather than
          // echoing the placeholder asserted just above, then gives way to a
          // distinct no-results status. The in-flight state is deliberately not
          // re-asserted here — pinning it needs the response held open, and a
          // network interception inside a two-dialect workflow rollup buys a
          // failure mode the @spec above already covers deterministically.
          await expect(
            palette.getByText('Type to search records, submissions, connections and users.', {
              exact: true,
            })
          ).toBeVisible()
          await palette.getByRole('combobox').fill('zzz-nothing-matches-this')
          await expect(
            palette.getByText(/No results for\s+“?\s*zzz-nothing-matches-this/)
          ).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-003: selecting a record result deep-links into the contacts grid with the drawer open', async () => {
          const palette = page.getByRole('dialog', { name: 'Search' })
          await palette.getByRole('combobox').fill('Zaphod')
          const recordOption = palette
            .getByRole('option', { name: /Zaphod/ })
            // the assistant row reads the typed words back and is drawn first
            .filter({ hasNotText: /about this app/i })
            // so does the Search data row, which names where the words are looked for
            .filter({ hasNotText: /^Search “/ })
            .first()
          await expect(recordOption).toBeVisible()
          await recordOption.click()
          await expect(page).toHaveURL(/\/_admin\/records\/contacts\?record=/)
          await expect(
            page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
          ).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-017: a row of a kind the index no longer produces is never returned, and the next rebuild deletes it', async () => {
          await seedRetiredKindRow(executeQuery, dialect)
          expect(await countRetiredKindRows(executeQuery, dialect)).toBe(1)
          const parsed = decodeOrThrow(adminSearchResponseSchema)(
            await (await page.request.get('/api/admin/search?q=Zebrafish')).json()
          )
          expect(parsed.groups.map((group) => group.type)).not.toContain('component-type')
          expect(
            parsed.groups.flatMap((group) => group.results).map((row) => row.href)
          ).not.toContain(RETIRED_KIT_HREF)
          await expect
            .poll(
              async () => {
                await page.request.get('/api/admin/search?q=Zebrafish')
                return countRetiredKindRows(executeQuery, dialect)
              },
              { timeout: 15_000 }
            )
            .toBe(0)
        })

        await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-008: a member and an anonymous caller both receive 404 on the endpoint (anti-enum, S1)', async () => {
          await signOut()
          expect((await page.request.get('/api/admin/search?q=Zaphod')).status()).toBe(404)
          await createAuthenticatedMember({
            email: 'member@example.com',
            password: 'MemberPass123!',
            name: 'App Member',
          })
          expect((await page.request.get('/api/admin/search?q=Zaphod')).status()).toBe(404)
        })

        // ── Story: ADMIN-DASHBOARD-GLOBAL-SEARCH-REGRESSION-2 ──
        {
          // Page state outlives a story: start this one from the default viewport, media and routes.
          await page.setViewportSize({ width: 1280, height: 720 })
          await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          // Coverage map: 009 (body miss + both positive controls), 010 (the
          // reveal endpoint and the search agree), 011 (pre-existing rows).
          await test.step(`ADMIN-DASHBOARD-GLOBAL-SEARCH-REGRESSION-2: the global index refuses to confirm submission-body content — live and already-stored — while metadata search keeps working [${dialect}] — GIVEN: an admin signed in, with the token in a record name and a submission body`, async () => {
            await startServerWithSchema(buildOracleApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            const rec = await page.request.post('/api/tables/contacts/records', {
              data: { name: `${BODY_TOKEN} Bugblatter` },
            })
            expect([200, 201]).toContain(rec.status())
            const sub = await page.request.post('/api/forms/quotes/submissions', {
              data: { message: `${BODY_TOKEN} beast of Traal, quote please` },
            })
            expect([200, 201]).toContain(sub.status())
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-009: the body token matches the record but never the submission, and the submission stays findable by form name', async () => {
            const byMetadata = await searchUntil(page.request, 'quotes', (p) =>
              p.groups.some((g) => g.type === 'submission' && g.results.length > 0)
            )
            // The hit opens that submission in the form's inbox (-025).
            const metadataHit = byMetadata.groups.find((g) => g.type === 'submission')!.results[0]!
            expect(metadataHit.href).toBe(
              `/_admin/submissions/quotes?record=${encodeURIComponent(metadataHit.entityId)}`
            )
            const byToken = await searchUntil(page.request, BODY_TOKEN, (p) =>
              p.groups.some((g) => g.type === 'record' && g.results.length > 0)
            )
            expect(byToken.groups.find((g) => g.type === 'submission')?.results ?? []).toHaveLength(
              0
            )
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-010: the reveal endpoint 403s on the same body the search declines to confirm', async () => {
            const byMetadata = await searchUntil(page.request, 'quotes', (p) =>
              p.groups.some((g) => g.type === 'submission' && g.results.length > 0)
            )
            const id = byMetadata.groups.find((g) => g.type === 'submission')!.results[0]!.entityId
            const revealed = await page.request.get(
              `/api/admin/forms/quotes/submissions/${encodeURIComponent(id)}?reveal=true`
            )
            // The caller has admin-tier list visibility and just read this row's id
            // out of the search response, so the status discloses no existence.
            // 403 OK: operator env-policy gate on an already-visible row, not enumeration.
            expect(revealed.status()).toBe(403)
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-011: no search confirms a body held in the index once the server has restarted, on this dialect', async () => {
            await seedResidueRow(executeQuery, dialect)
            // Re-boot: the index purge of the residue row runs at boot
            await startServerWithSchema(buildOracleApp(), {
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            // Positive control first: the index still answers after the restart.
            await searchUntil(page.request, 'quotes', (p) =>
              p.groups.some((g) => g.type === 'submission' && g.results.length > 0)
            )
            const residue = await page.request.get(
              `/api/admin/search?q=${encodeURIComponent(RESIDUE_TOKEN)}`
            )
            expect(residue.status()).toBe(200)
            const parsed = decodeOrThrow(adminSearchResponseSchema)(await residue.json())
            expect(parsed.groups.flatMap((g) => g.results)).toHaveLength(0)
          })
        }

        // ── Story: ADMIN-DASHBOARD-GLOBAL-SEARCH-SYSTEM-REGRESSION ──
        if (dialect === 'postgres') {
          // Page state outlives a story: start this one from the default viewport, media and routes.
          await page.setViewportSize({ width: 1280, height: 720 })
          await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-SYSTEM-REGRESSION: the global-search results surface is config-expressible via a named source — it validates, fetches /api/admin/search by reference, and rejects a dangling reference — ADMIN-DASHBOARD-GLOBAL-SEARCH-SYSTEM-001: the named binding boots the config-expressed results surface', async () => {
            await startServerWithSchema(buildSystemSearchApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/search')
            await expect(page.locator('table, [role="grid"]')).toBeVisible()
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-SYSTEM-002: the named binding fetches /api/admin/search by reference', async () => {
            const searchRequest = page.waitForRequest((req) =>
              req.url().includes('/api/admin/search')
            )
            await page.goto('/search')
            await searchRequest
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-SYSTEM-003: a dangling search-source reference is rejected at validation', async () => {
            await expect(
              startServerWithSchema(buildUnknownSearchRefApp(), {
                adminBootstrap: ADMIN,
              })
            ).rejects.toThrow(/system source 'nope' which is not declared/)
          })
        }

        // ── Story: ADMIN-DASHBOARD-GLOBAL-SEARCH-DESIGN-REGRESSION ──
        if (dialect === 'postgres') {
          // Page state outlives a story: start this one from the default viewport, media and routes.
          await page.setViewportSize({ width: 1280, height: 720 })
          await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-DESIGN-REGRESSION: an operator finds a design-system page and the app assistant in the palette', async () => {
            await startServerWithSchema(buildSearchApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-DESIGN-002: no palette row links into the retired UI kit', async () => {
            const response = await searchUntil(page.request, 'button', () => true)
            expect(response.groups.map((group) => group.type)).not.toContain('component-type')
            expect(
              response.groups
                .flatMap((group) => group.results)
                .filter((row) => row.href.includes('/design-system/ui-kit'))
            ).toEqual([])
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-DESIGN-005: no token row reaches the palette', async () => {
            // The fixture app declares no distinctively-named token, so this step
            // asserts the bound on the ordinary index: a query that matches
            // nothing returns no design row rather than a token one. `-DESIGN-005`
            // carries the version with a declared token and its positive control.
            const response = await searchUntil(page.request, 'zaphodaccent', () => true)
            const designRows = response.groups
              .filter((group) => group.type === 'design-console')
              .flatMap((group) => group.results)
            expect(designRows).toEqual([])
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-DESIGN-003: the palette labels the group and navigates', async () => {
            await page.goto('/_admin')
            await page.keyboard.press('ControlOrMeta+k')
            const dialog = page.getByRole('dialog')
            await dialog.getByRole('combobox').fill('foundations')
            await expect(dialog.getByText('Design system', { exact: true })).toBeVisible()
            await dialog
              .getByRole('option', { name: /^foundations$/i })
              .first()
              .click()
            await expect(page).toHaveURL(/\/_admin\/design-system\/foundations$/)
          })
        }

        // ── Story: ADMIN-DASHBOARD-GLOBAL-SEARCH-012 ──
        {
          // Page state outlives a story: start this one from the default viewport, media and routes.
          await page.setViewportSize({ width: 1280, height: 720 })
          await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-012: two tables sharing a record id are both findable', async () => {
            const app = buildSearchApp()
            await startServerWithSchema(
              {
                ...app,
                tables: [
                  ...app.tables,
                  {
                    id: 2,
                    name: 'companies',
                    fields: [
                      { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
                    ],
                  },
                ],
              },
              { freshDatabase: true, adminBootstrap: ADMIN, databaseEngine: dialect }
            )
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.request.post('/api/tables/contacts/records', {
              data: { name: 'Zaphod of Heartgold' },
            })
            await page.request.post('/api/tables/companies/records', {
              data: { name: 'Heartgold Industries' },
            })
            const both = await searchUntil(
              page.request,
              'Heartgold',
              (p) => (p.groups.find((g) => g.type === 'record')?.results.length ?? 0) >= 2
            )
            const hrefs =
              both.groups.find((g) => g.type === 'record')?.results.map((r) => r.href) ?? []
            expect(hrefs.some((h) => h.startsWith('/_admin/records/companies?record='))).toBe(true)
            expect(hrefs.some((h) => h.startsWith('/_admin/records/contacts?record='))).toBe(true)
          })
        }

        // ── Story: ADMIN-DASHBOARD-GLOBAL-SEARCH-014 … -016, the palette rows ──
        {
          await page.setViewportSize({ width: 1280, height: 720 })
          await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-014 + ADMIN-DASHBOARD-GLOBAL-SEARCH-016: record rows of two tables sharing an id are each labelled by their table, with no duplicate key', async () => {
            const duplicateKeys: string[] = []
            page.on('console', (message) => {
              if (/same key/i.test(message.text())) duplicateKeys.push(message.text())
            })
            await startServerWithSchema(buildLabelledTablesApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await seedSharedIdRecords(page.request)
            const dialog = await searchInPalette(page, 'Heartgold')
            await expect(
              dialog.getByRole('option', { name: /Heartgold Industries/ })
            ).toContainText('Client companies · Heartgold Industries')
            await expect(dialog.getByRole('option', { name: /Zaphod of Heartgold/ })).toContainText(
              'Customer contacts · Zaphod of Heartgold'
            )
            expect(duplicateKeys).toEqual([])
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-015: with no AI provider the palette offers no assistant entry', async () => {
            await startServerWithSchema(buildSearchApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
              ...NO_AI_PROVIDER,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/_admin/users')
            await page.keyboard.press('ControlOrMeta+k')
            const dialog = page.getByRole('dialog')
            await expect(dialog.getByRole('combobox')).toBeFocused()
            await expect(dialog.getByRole('option', { name: /ask about this app/i })).toHaveCount(0)
          })
        }

        // ── Story: ADMIN-DASHBOARD-GLOBAL-SEARCH-DESIGN-001, -013, -018, -019 — the design
        // pages and the app assistant in the palette, folded from REGRESSION-3
        {
          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-REGRESSION-3: the search app, the admin signed in', async () => {
            await startServerWithSchema(buildSearchApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-DESIGN-001: exactly the design-system pages this app has are indexed', async () => {
            const response = await searchUntil(page.request, 'design', (parsed) =>
              parsed.groups.some((group) => group.type === 'design-console')
            )
            const rows =
              response.groups.find((group) => group.type === 'design-console')?.results ?? []
            expect(rows.length).toBeGreaterThan(0)
            expect(rows.map((row) => row.entityId).sort()).toEqual(
              [...UNCONDITIONAL_DESIGN_PAGES].sort()
            )
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-013: the app assistant is a palette entry, and stays on the Overview', async () => {
            await page.goto('/_admin')
            await expect(page.getByTestId('welcome-composer')).toBeVisible()
            await page.goto('/_admin/users')
            await page.keyboard.press('ControlOrMeta+k')
            const ask = page
              .getByRole('dialog')
              .getByRole('option', { name: /ask about this app/i })
            await expect(ask).toHaveCount(1)
            await ask.click()
            await expect(page.getByPlaceholder('Ask about this app…')).toBeFocused()
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-018: the typed words arrive in the composer, unsent', async () => {
            await page.goto('/_admin/users')
            await page.keyboard.press('ControlOrMeta+k')
            const dialog = page.getByRole('dialog')
            await dialog.getByRole('combobox').fill('which runs failed & why')
            await dialog
              .getByRole('option', { name: /ask [“"]which runs failed & why[”"] about this app/i })
              .click()
            expect(new URL(page.url()).searchParams.get('q')).toBe('which runs failed & why')
            await expect(page.getByPlaceholder('Ask about this app…')).toHaveValue(
              'which runs failed & why'
            )
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-019: a read-only operator is offered no assistant entry', async () => {
            await signInConsoleViewer({ signUp, signIn, executeQuery })
            await page.goto('/_admin/users')
            await page.keyboard.press('ControlOrMeta+k')
            await expect(
              page.getByRole('dialog').getByRole('option', { name: /ask about this app/i })
            ).toHaveCount(0)
          })
        }

        // ── Story: ADMIN-DASHBOARD-GLOBAL-SEARCH-020, -021 — the kind words are the reader's
        {
          await page.setViewportSize({ width: 1280, height: 720 })
          await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
          await page.unrouteAll({ behavior: 'ignoreErrors' })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-020: an English operator reads a run and a submission by their bare names, under Runs and Submissions', async () => {
            await startServerWithSchema(buildKindWordsApp(CONSOLE_LANGUAGES), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await seedRunAndSubmission(page.request)
            await page.goto('/_admin/profile')
            await saveConsoleLanguage(page, 'en-US')
            const dialog = await searchInPalette(page, 'quarterly')
            await expect(
              dialog
                .getByRole('group', { name: 'Runs', exact: true })
                .getByRole('option', { name: KIND_WORDS_AUTOMATION, exact: true })
            ).toHaveText(new RegExp(`^${KIND_WORDS_AUTOMATION}\\s*Run\\b`))
            await expect(
              dialog
                .getByRole('group', { name: 'Submissions', exact: true })
                .getByRole('option', { name: new RegExp(`^${KIND_WORDS_FORM_TITLE}`) })
            ).toHaveText(new RegExp(`^${KIND_WORDS_FORM_TITLE}\\s*Submission\\b`))
            await expect(dialog).not.toContainText(/Exécution|Soumission/)
            await page.keyboard.press('Escape')
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-021: switched to French, the same rows read under Exécutions and Réponses', async () => {
            await page.goto('/_admin/profile')
            await saveConsoleLanguage(page, 'fr-FR')
            const dialog = await searchInPalette(page, 'quarterly')
            await expect(
              dialog
                .getByRole('group', { name: 'Exécutions', exact: true })
                .getByRole('option', { name: KIND_WORDS_AUTOMATION, exact: true })
            ).toHaveText(new RegExp(`^${KIND_WORDS_AUTOMATION}\\s*Exécution\\b`))
            await expect(
              dialog
                .getByRole('group', { name: 'Réponses', exact: true })
                .getByRole('option', { name: new RegExp(`^${KIND_WORDS_FORM_TITLE}`) })
            ).toHaveText(new RegExp(`^${KIND_WORDS_FORM_TITLE}\\s*Réponse\\b`))
            await page.keyboard.press('Escape')
          })

          await test.step("ADMIN-DASHBOARD-GLOBAL-SEARCH-022: a submission is titled by its form's declared title and stays findable by the slug", async () => {
            await page.goto('/_admin/profile')
            await saveConsoleLanguage(page, 'en-US')
            const bySlug = await searchUntil(page.request, KIND_WORDS_FORM, (parsed) =>
              parsed.groups.some((group) => group.type === 'submission')
            )
            const titles =
              bySlug.groups
                .find((group) => group.type === 'submission')
                ?.results.map((r) => r.title) ?? []
            expect(titles).toContain(KIND_WORDS_FORM_TITLE)
            expect(titles).not.toContain(KIND_WORDS_FORM)
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-023: a file is titled by its display name, never its storage key', async () => {
            await uploadKindWordsFile(page.request)
            const answer = await searchUntil(page.request, 'forecast', (parsed) =>
              parsed.groups.some((group) => group.type === 'file' && group.results.length > 0)
            )
            const titles =
              answer.groups.find((group) => group.type === 'file')?.results.map((r) => r.title) ??
              []
            expect(titles).toContain(KIND_WORDS_FILE)
            for (const title of titles) expect(title).not.toMatch(STORAGE_UUID_PREFIX)
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-024 + ADMIN-DASHBOARD-GLOBAL-SEARCH-025: each result carries the moment it happened and opens its own entity', async () => {
            const answer = await searchUntil(page.request, 'quarterly', (parsed) =>
              ['run', 'submission', 'file'].every((kind) =>
                parsed.groups.some((group) => group.type === kind && group.results.length > 0)
              )
            )
            const first = (kind: string) =>
              answer.groups.find((group) => group.type === kind)!.results[0]!
            for (const kind of ['run', 'submission', 'file']) {
              expect(first(kind).occurredAt).toBeDefined()
            }
            expect(first('run').href).toBe(
              `/_admin/runs/${encodeURIComponent(first('run').entityId)}`
            )
            expect(first('submission').href).toBe(
              `/_admin/submissions/${KIND_WORDS_FORM}?record=${encodeURIComponent(first('submission').entityId)}`
            )
            const dialog = await searchInPalette(page, 'quarterly')
            const runRow = dialog
              .getByRole('group', { name: 'Runs', exact: true })
              .getByRole('option', { name: new RegExp(`^${KIND_WORDS_AUTOMATION}`) })
            await expect(runRow).toContainText(/\bRun\b\s*·/)
            await expect(runRow).toContainText(todayAt(first('run').occurredAt!))
            await expect(runRow).not.toContainText(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
            await expect(
              dialog
                .getByRole('group', { name: 'Submissions', exact: true })
                .getByRole('option', { name: new RegExp(`^${KIND_WORDS_FORM_TITLE}`) })
            ).toContainText(todayAt(first('submission').occurredAt!))
            await expect(dialog).not.toContainText(/\b(AM|PM)\b/)
            await dialog
              .getByRole('group', { name: 'Submissions', exact: true })
              .getByRole('option')
              .first()
              .click()
            await expect(
              page.getByRole('dialog').and(page.locator('[data-slot="sheet-content"]'))
            ).toBeVisible()
            await page.keyboard.press('Escape')
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-026: the palette matches the console pages the navigation names, under Go to', async () => {
            const dialog = await searchInPalette(page, 'connections')
            const connections = dialog
              .getByRole('group', { name: 'Go to', exact: true })
              .getByRole('option', { name: /^Connections\b/ })
            await expect(connections).toBeVisible()
            await connections.click()
            await expect(page).toHaveURL(/\/_admin\/connections$/)
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-032: the palette offers no dark-mode action, since theme has one home in the account menu', async () => {
            const palette = await searchInPalette(page, 'dark')
            await expect(palette.getByRole('option', { name: 'Toggle dark mode' })).toHaveCount(0)
            await page.keyboard.press('Escape')
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-030: the palette opens on Go to, each destination captioned with its group, and a typed destination is offered once', async () => {
            await page.goto('/_admin')
            const palette = await openPalette(page)
            const goTo = palette.getByRole('group', { name: 'Go to' })
            const audit = goTo.getByRole('option', { name: /Audit log/ })
            await expect(audit).toContainText('Instance')
            await expect(goTo.getByRole('option', { name: /My profile/ })).toBeVisible()
            await expect(goTo.getByRole('option', { name: /My data/ })).toBeVisible()
            await palette.getByRole('combobox').fill('audit')
            await palette.getByRole('option', { name: /Audit log/ }).click()
            await expect(page).toHaveURL('/_admin/audit-log')
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-028: a reader in another time zone reads a result’s moment on the operator’s clock, as the run history does', async () => {
            // Reboot: the operator zone is an environment setting
            await startServerWithSchema(buildKindWordsApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
              env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await seedRunAndSubmission(page.request)
            const reader = await readerInZone(page, 'America/New_York')
            await reader.goto('/_admin/runs')
            const startedCell = reader
              .getByRole('table', { name: 'Run history' })
              .getByRole('row')
              .filter({ hasText: /Quarterly invoice reminder/ })
              .first()
              .locator('td[data-field="startedAt"]')
            await expect(startedCell).toHaveText(/^Today \d{2}:\d{2}$/)
            const started = (await startedCell.innerText()).trim()
            const dialog = await searchInPalette(reader, 'quarterly')
            const runRow = dialog
              .getByRole('group', { name: 'Runs', exact: true })
              .getByRole('option', { name: new RegExp(`^${KIND_WORDS_AUTOMATION}`) })
            await expect(runRow).toContainText(started)
            await expect(runRow).not.toContainText(/\b(AM|PM)\b/)
            await reader.context().close()
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-029: the palette lists a readable table’s records page under Records › its label, in the console’s language', async () => {
            // Reboot: the labelled quotes table is a schema of its own
            await startServerWithSchema(buildQuotesPaletteApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/_admin/profile')
            await saveConsoleLanguage(page, 'en-US')
            const english = await searchInPalette(page, 'quo')
            const quotes = english
              .getByRole('group', { name: 'Pages', exact: true })
              .getByRole('option', { name: 'Records › Quotes', exact: true })
            await expect(quotes).toBeVisible()
            await expect(english.getByRole('option', { name: /contacts/i })).toHaveCount(0)
            await quotes.click()
            await expect(page).toHaveURL(/\/_admin\/records\/quotes$/)
            await page.goto('/_admin/profile')
            await saveConsoleLanguage(page, 'fr-FR')
            const french = await searchInPalette(page, 'dev')
            const devis = french
              .getByRole('group', { name: 'Pages', exact: true })
              .getByRole('option', { name: 'Enregistrements › Devis', exact: true })
            await expect(devis).toBeVisible()
            await devis.click()
            await expect(page).toHaveURL(/\/_admin\/records\/quotes$/)
          })

          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-031: the palette’s hint and its Search data row name only the kinds this app declares', async () => {
            await startServerWithSchema(
              {
                name: 'admin-dashboard-global-search-users-only-app',
                auth: { strategies: [{ type: 'emailAndPassword' }] as const },
              },
              { freshDatabase: true, adminBootstrap: ADMIN, databaseEngine: dialect }
            )
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/_admin')
            const palette = await openPalette(page)
            await expect(palette.getByText('Type to search users.', { exact: true })).toBeVisible()
            await expect(palette).not.toContainText(/records|submissions|runs|files/)
            await palette.getByRole('combobox').fill('camille')
            await expect(
              palette.getByRole('option', { name: 'Search “camille” in users' })
            ).toBeVisible()
            await startServerWithSchema(buildSearchApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await page.goto('/_admin')
            const fuller = await openPalette(page)
            await expect(fuller).toContainText(/Type to search records, submissions.* and users\./)
          })

          // The fresh search app 031 ends on, its admin signed in: no boot of its own.
          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-035: a record entered after the first 500 records of its table is found by the console search, as the first one is', async () => {
            const visitors = Array.from(
              { length: 800 },
              (_, i) => `('Visitor ${String(i + 1).padStart(3, '0')}', 'walk-in')`
            )
            await executeQuery(
              `INSERT INTO contacts (name, note) VALUES ${[
                "('Trillian Astra', 'first contact')",
                ...visitors,
                "('Marvin Paranoid', 'last contact')",
              ].join(', ')}`
            )
            const { rows } = await executeQuery('SELECT COUNT(*) AS n FROM contacts')
            expect(Number(rows[0]?.n)).toBe(802)
            await searchUntil(page.request, 'Trillian', (p) =>
              p.groups.some(
                (g) => g.type === 'record' && g.results.some((r) => r.title === 'Trillian Astra')
              )
            )
            const last = await searchUntil(page.request, 'Marvin', (p) =>
              p.groups.some(
                (g) => g.type === 'record' && g.results.some((r) => r.title === 'Marvin Paranoid')
              )
            )
            const marvin = last.groups
              .flatMap((g) => g.results)
              .find((r) => r.title === 'Marvin Paranoid')
            expect(marvin?.href).toMatch(/^\/_admin\/records\/contacts\?record=/)
          })
        }

        // ── Story: a translatable field titles its record in the default language ──
        if (dialect === 'postgres') {
          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-033: on PostgreSQL, a table holding a translatable text field is indexed, each record titled by its first text value in the default language', async () => {
            await startServerWithSchema(buildTranslatedCatalogueApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await createProduct(page.request, {
              sku: 'LIN-001',
              name: { en: 'Linen trousers', fr: 'Pantalon en lin' },
            })
            await createProduct(page.request, { name: { en: 'Linen shirt', fr: 'Chemise en lin' } })
            await expectProductsTitledInDefaultLanguage(page.request)
          })
        } else {
          await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-034: on SQLite, a record whose only text is a translatable field is titled by its default-language value, never the stored map of languages', async () => {
            await startServerWithSchema(buildTranslatedCatalogueApp(), {
              freshDatabase: true,
              adminBootstrap: ADMIN,
              databaseEngine: dialect,
            })
            await signIn({ email: ADMIN.email, password: ADMIN.password })
            await createProduct(page.request, {
              sku: 'LIN-001',
              name: { en: 'Linen trousers', fr: 'Pantalon en lin' },
            })
            await createProduct(page.request, { name: { en: 'Linen shirt', fr: 'Chemise en lin' } })
            await expectProductsTitledInDefaultLanguage(page.request)
          })
        }

        await test.step('ADMIN-DASHBOARD-GLOBAL-SEARCH-036: a run is found by its automation and its status, never by a word only its error quotes', async () => {
          await expectRunFoundByNameAndStatus({ startServerWithSchema, page, signIn }, dialect)
        })
      }
    )
  })
})

// -- DEC-080 — the global index agrees with the reveal gate.
//
// What a visitor submitted is shown only behind BOTH an operator env var
// (`ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED`) AND the admin role. The submission's
// searchable text is therefore its metadata only: the submitted body is never part of
// the index, as it is never searched by the submissions list
// (`ADMIN-FORM-SUBMISSIONS-LIST-013`).
//
// NON-VACUITY. A `no hit` assertion passes for many uninteresting reasons (the endpoint
// 404s, the index was never built, the FTS tokenizer dropped the term). Each test below
// therefore carries TWO positive controls:
//
// 1. MATCHABILITY — the SAME token is planted in a `contacts` record name, so the SAME
//    query on the SAME dialect MUST return a `record` hit.
//
// 2. REACHABILITY — the submission IS findable by its form-name metadata, so the index
//    demonstrably CONTAINS a row for that submission.
//
// These ids roll up into a SEPARATE `-REGRESSION-2` sibling. --

/** The token planted in a submission BODY and in a record NAME (the control). */
const BODY_TOKEN = 'Ravenous'

/**
 * A stored index row carrying a submission's body text, whose `entity_id` is
 * deliberately one no live submission owns, so no rebuild's `ON CONFLICT DO UPDATE`
 * ever overwrites it.
 */
const RESIDUE_TOKEN = 'Vogonpoetry'
const RESIDUE_ENTITY_ID = 'dec080-orphan-submission'

/**
 * An app whose form name (`quotes`) is a SINGLE alphanumeric token, so the
 * metadata positive control tokenizes identically under PG `plainto_tsquery`
 * and SQLite FTS5 prefix matching — no hyphen-splitting divergence.
 */
const buildOracleApp = () => ({
  name: 'admin-dashboard-global-search-oracle-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
    },
  ],
  forms: [
    {
      id: 1,
      name: 'quotes',
      title: 'Request a quote',
      path: '/quotes',
      // Ledger-only: the submission lands in `system.form_submissions` and
      // nowhere else, so the body token has exactly ONE indexable home.
      submitTo: { storeSubmission: true as const },
      fields: [
        {
          kind: 'standalone' as const,
          name: 'message',
          inputType: 'long-text' as const,
          required: true,
        },
      ],
    },
  ],
})

/** Insert that stored row directly, bypassing the indexer. */
const seedResidueRow = async (
  executeQuery: (sql: string) => Promise<unknown>,
  dialect: 'postgres' | 'sqlite'
): Promise<void> => {
  // The content-table write fires the SQLite FTS5 `_ai` sync trigger and
  // recomputes the PG generated `content_tsv`, so the residue is genuinely
  // searchable on both dialects, not decorative.
  const table = dialect === 'sqlite' ? 'system__admin_search_index' : 'system."_admin_search_index"'
  // SQLite `updated_at` is `timestamp_ms` with an APPLICATION-side default
  // (`$defaultFn`), not a DB default, so raw SQL must supply it on both engines.
  const now = dialect === 'sqlite' ? String(Date.now()) : 'NOW()'
  await executeQuery(
    `INSERT INTO ${table} (type, entity_id, title, body, href, updated_at)
     VALUES ('submission', '${RESIDUE_ENTITY_ID}', 'Soumission · quotes',
             '${RESIDUE_TOKEN} is dreadful', '/_admin/submissions/quotes', ${now})`
  )
}

/** The address the stale row below deep-links to: a per-type UI-kit page that answers 404. */
const RETIRED_KIT_HREF = '/_admin/design-system/components/button'

/** The admin-search content table, by dialect — the store the FTS index is kept from. */
const searchContentTable = (dialect: 'postgres' | 'sqlite'): string =>
  dialect === 'sqlite' ? 'system__admin_search_index' : 'system."_admin_search_index"'

/**
 * Leave a row of a kind the index no longer produces — the `component-type`
 * row an older binary wrote for the UI kit's `button` page — in the content
 * table, as an upgraded instance can still hold one. The insert fires the
 * SQLite FTS5 `_ai` trigger and recomputes the PostgreSQL `content_tsv`, so the
 * row is genuinely searchable on both dialects.
 *
 * Its `updated_at` is in the PAST on purpose: the lazy rebuild keys on
 * `MAX(updated_at)`, so a row stamped `now` would make the whole index look
 * freshly built and hold the next rebuild off.
 */
const seedRetiredKindRow = async (
  executeQuery: (sql: string) => Promise<unknown>,
  dialect: 'postgres' | 'sqlite'
): Promise<void> => {
  const longAgo =
    dialect === 'sqlite'
      ? String(Date.parse('2026-01-05T09:00:00.000Z'))
      : `'2026-01-05T09:00:00.000Z'`
  await executeQuery(
    `INSERT INTO ${searchContentTable(dialect)} (type, entity_id, title, body, href, updated_at)
     VALUES ('component-type', 'button', 'Zebrafish button', 'Zebrafish button component',
             '${RETIRED_KIT_HREF}', ${longAgo})`
  )
}

/** How many `component-type` rows the content table holds. */
const countRetiredKindRows = async (
  executeQuery: (sql: string) => Promise<{ rows: readonly Record<string, unknown>[] }>,
  dialect: 'postgres' | 'sqlite'
): Promise<number> => {
  const result = await executeQuery(
    `SELECT COUNT(*) AS n FROM ${searchContentTable(dialect)} WHERE type = 'component-type'`
  )
  return Number(result.rows[0]?.['n'] ?? 0)
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH: the index never out-reaches the reveal gate', () => {
  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-009: a substring of a submission body returns NO submission hit, while the same token still matches a record and the submission stays findable by form name',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in, with the SAME token in two places — a record
      // NAME (which the index legitimately carries as `title`) and a submission
      // BODY (which it must not carry at all).
      await startServerWithSchema(buildOracleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/tables/contacts/records', {
        data: { name: `${BODY_TOKEN} Bugblatter` },
      })
      await page.request.post('/api/forms/quotes/submissions', {
        data: { message: `${BODY_TOKEN} beast of Traal, quote please` },
      })

      // POSITIVE CONTROL 2 (REACHABILITY): the submission IS indexed — searching
      // the form-name metadata finds it. Run FIRST: everything below is only
      // meaningful once the index demonstrably holds a row for this submission.
      const byMetadata = await searchUntil(page.request, 'quotes', (p) =>
        p.groups.some((g) => g.type === 'submission' && g.results.length > 0)
      )
      const submissionHit = byMetadata.groups.find((g) => g.type === 'submission')!.results[0]!
      // It opens that submission in the form's inbox (-025).
      expect(submissionHit.href).toBe(
        `/_admin/submissions/quotes?record=${encodeURIComponent(submissionHit.entityId)}`
      )
      // Titled as the form names itself for people (-022).
      expect(submissionHit.title).toBe('Request a quote')

      // WHEN: the admin searches for the token that lives in the submission's
      // BODY and in the record's NAME.
      // POSITIVE CONTROL 1 (MATCHABILITY): the very same token IS matchable by
      // this FTS on this dialect — the record carrying it in its name is found.
      const byToken = await searchUntil(page.request, BODY_TOKEN, (p) =>
        p.groups.some((g) => g.type === 'record' && g.results.length > 0)
      )

      // THEN (THE NEGATIVE): that same 200 response confirms NOTHING about the
      // submission. A body substring is not a searchable path to a submission.
      const submissionGroup = byToken.groups.find((g) => g.type === 'submission')
      expect(submissionGroup?.results ?? []).toHaveLength(0)
      // AND: no result of ANY kind points at the submission's surface — a body
      // token must not confirm the submission through a neighbouring group.
      const allHrefs = byToken.groups.flatMap((g) => g.results.map((r) => r.href))
      expect(allHrefs).not.toContain('/_admin/submissions/quotes')
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-010: the search refuses to confirm a body substring that the reveal endpoint refuses to disclose (one boundary, two surfaces)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin — the STRONGEST caller — signed in, with a submission
      // seeded. `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED` is unset by default, so
      // the D7 reveal gate denies even this caller.
      await startServerWithSchema(buildOracleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/tables/contacts/records', {
        data: { name: `${BODY_TOKEN} Bugblatter` },
      })
      await page.request.post('/api/forms/quotes/submissions', {
        data: { message: `${BODY_TOKEN} beast of Traal, quote please` },
      })

      // The index yields the submission's id from its metadata — proving the
      // index knows the submission EXISTS (which stays allowed).
      const byMetadata = await searchUntil(page.request, 'quotes', (p) =>
        p.groups.some((g) => g.type === 'submission' && g.results.length > 0)
      )
      const submissionId = byMetadata.groups.find((g) => g.type === 'submission')!.results[0]!
        .entityId

      // WHEN: the admin asks the detail endpoint to reveal that body.
      const revealed = await page.request.get(
        `/api/admin/forms/quotes/submissions/${encodeURIComponent(submissionId)}?reveal=true`
      )

      // THEN: the operator env gate is unset, so the body is withheld. Not an
      // enumeration surface — the caller already has admin-tier list visibility
      // and just read this row's id out of the search response, so the status
      // discloses no existence; it surfaces the operator ENV POLICY gate, which
      // is how the detail route documents its own status choice.
      // 403 OK: operator env-policy gate on an already-visible row, not enumeration.
      expect(revealed.status()).toBe(403)

      // AND (THE NEGATIVE): the search must agree with that refusal. A body
      // substring returns no submission hit: what the detail withholds, the search does
      // not confirm.
      const byToken = await searchUntil(page.request, BODY_TOKEN, (p) =>
        p.groups.some((g) => g.type === 'record' && g.results.length > 0)
      )
      expect(byToken.groups.find((g) => g.type === 'submission')?.results ?? []).toHaveLength(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-011: no search confirms a submission body held in the index once the server has restarted, and metadata search keeps working',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: a booted app whose index holds a live submission…
      await startServerWithSchema(buildOracleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.request.post('/api/forms/quotes/submissions', {
        data: { message: 'a perfectly ordinary quote request' },
      })
      await searchUntil(page.request, 'quotes', (p) =>
        p.groups.some((g) => g.type === 'submission' && g.results.length > 0)
      )

      // …AND a stored row carrying a body token under an `entity_id` that matches no
      // live submission, so a rebuild, which is upsert-only, never overwrites it.
      await seedResidueRow(executeQuery, 'postgres')

      // WHEN: the server restarts against the SAME database.
      await startServerWithSchema(buildOracleApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // POSITIVE CONTROL: search still works after the restart — the live
      // submission is findable by metadata. Without this, a purge that simply
      // broke the index would satisfy the negative below.
      await searchUntil(page.request, 'quotes', (p) =>
        p.groups.some((g) => g.type === 'submission' && g.results.length > 0)
      )

      // THEN: the stored body token confirms nothing. The rule holds for every stored
      // row, whenever it was written.
      const residue = await page.request.get(
        `/api/admin/search?q=${encodeURIComponent(RESIDUE_TOKEN)}`
      )
      expect(residue.status()).toBe(200)
      const parsed = decodeOrThrow(adminSearchResponseSchema)(await residue.json())
      expect(parsed.groups.flatMap((g) => g.results)).toHaveLength(0)
    }
  )
})

/**
 * The global search bound through a NAMED source.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/global-search.md
 * → US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH (the `-SYSTEM-*` criteria)
 *
 * The global-search RESULTS surface is config-expressible as a data component bound to a
 * NAMED `app.systemSources` entry whose endpoint is `/api/admin/search`, decoupling the
 * config from the raw REST path. A config author declares the search source ONCE and binds by
 * name; renaming the endpoint touches one catalog entry, not every use site, and `sovrium
 * validate` rejects a dangling reference offline.
 *
 * The `{ systemSource }` reference is a pure SSR desugar to the inline `{ system: <entry> }`
 * binding, so a `table` bound by name to the `global-search` source fetches
 * `/api/admin/search` exactly as if the endpoint were inlined, and a dangling reference is
 * rejected at decode.
 */
const buildSystemSearchApp = () => ({
  name: 'admin-dashboard-global-search-system-source-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  // The global-search endpoint declared ONCE, addressable by name.
  systemSources: [{ name: 'global-search', endpoint: '/api/admin/search', rowsKey: 'groups' }],
  pages: [
    {
      id: 'search',
      name: 'search',
      path: '/search',
      meta: { lang: 'fr-FR', title: 'Recherche', description: 'Global search results' },
      components: [
        {
          type: 'table' as const,
          // Bind the results surface by NAME instead of inlining /api/admin/search.
          dataSource: { systemSource: 'global-search' },
          columns: [
            { field: 'type', label: 'Type' },
            { field: 'title', label: 'Titre' },
          ],
          emptyMessage: 'Aucun résultat',
        },
      ],
    },
  ],
})

// A page referencing an UNDECLARED search source — must FAIL validation.
const buildUnknownSearchRefApp = () => ({
  name: 'admin-dashboard-global-search-unknown-ref-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  systemSources: [{ name: 'global-search', endpoint: '/api/admin/search', rowsKey: 'groups' }],
  pages: [
    {
      id: 'search',
      name: 'search',
      path: '/search',
      meta: { lang: 'fr-FR', title: 'Recherche', description: 'Dangling search reference' },
      components: [
        {
          type: 'table' as const,
          dataSource: { systemSource: 'nope' },
          columns: [{ field: 'type', label: 'Type' }],
        },
      ],
    },
  ],
})

test.describe('US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH: system/global-search binding via a named source', () => {
  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-SYSTEM-001: the global-search results surface is config-expressible as a data component bound to a named app.systemSources entry (validates + boots)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app that names the /api/admin/search endpoint in app.systemSources
      // and binds a config data component to it by name
      await startServerWithSchema(buildSystemSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the config-expressed results page renders (boot already succeeded —
      // the named-source binding validated against AppSchema)
      await page.goto('/search')

      // THEN: the config-expressed results surface renders, proving the global
      // search is expressible as config bound to a NAMED source (no raw path).
      await expect(page.locator('table, [role="grid"]')).toBeVisible()
      await expect(page.locator('body')).not.toContainText(/system source|systemSources/i)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-SYSTEM-002: the named binding fetches /api/admin/search via the catalog reference (config decoupled from the raw REST path)',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a results component bound by name to the 'global-search' source
      await startServerWithSchema(buildSystemSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the bound component mounts, the named reference resolves to the
      // catalog entry's endpoint
      const searchRequest = page.waitForRequest((req) => req.url().includes('/api/admin/search'))
      await page.goto('/search')

      // THEN: the request hits the resolved search endpoint — the config never
      // hard-codes /api/admin/search at the use site; it references the source by name.
      const resolvedSearch = await searchRequest
      expect(resolvedSearch.url()).toContain('/api/admin/search')
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-SYSTEM-003: a binding to an undeclared search source fails validation',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a results page referencing the undeclared 'nope' source.
      // THEN: AppSchema cross-validation rejects the dangling reference at boot —
      // `sovrium validate` would catch it offline.
      await expect(
        startServerWithSchema(buildUnknownSearchRefApp(), { adminBootstrap: ADMIN })
      ).rejects.toThrow(/system source 'nope' which is not declared/)
    }
  )
})

/**
 * The DESIGN-SYSTEM rows of the palette, and the app's assistant.
 *
 * One static row family is projected from the registry through the SAME
 * `extraRows` seam `connectionRows` already uses: `design-console`, one row per
 * design-system page THIS app has. Overview and Foundations exist on every app;
 * Components, Brand and Voice only where the app declares templates, the
 * identity half of `design`, and a voice — so the palette never lists a page
 * that answers 404, which is the same "absent everywhere" rule an undeclared
 * page follows in the sitemap and the sidebar.
 *
 * ─── NO COMPONENT-TYPE ROWS --
 *
 * The engine's catalogue is documented by `sovrium docs components` and has no per-type
 * page in the console, so a row per type would be a link into a 404. `-DESIGN-002` pins
 * the absence.
 *
 * ─── NO TOKEN ROWS ──────────────────────────────────────────────────────────
 *
 * Colours, spacing and type steps stay out of the palette. `-DESIGN-005` pins
 * it, because "we did not build it yet" and "we decided not to" are
 * indistinguishable from an empty result.
 */

/** The design-system pages every app has, whatever its `design` declares. */
const UNCONDITIONAL_DESIGN_PAGES = ['overview', 'foundations'] as const

test.describe('US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH: the design system is reachable from the palette', () => {
  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-DESIGN-001: should index every design-system page this app has as a row that deep-links to it, and no page it lacks',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an app declaring no `design` and no
      // template — so its design-system section is the Overview and Foundations
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the palette is queried for the section's own name
      const response = await searchUntil(page.request, 'design', (parsed) =>
        parsed.groups.some((group) => group.type === 'design-console')
      )

      // THEN: exactly the pages this app has are rows — asserted BY KEY, so a
      // failure names which page fell in or out of the index. Components,
      // Brand and Voice are absent: each would be a link into a 404.
      const rows = response.groups.find((group) => group.type === 'design-console')?.results ?? []
      expect(rows.length, 'the console destinations returned zero rows').toBeGreaterThan(0)
      expect(
        rows.map((row) => row.entityId).sort(),
        'the indexed design-system pages are not the ones this app has'
      ).toEqual([...UNCONDITIONAL_DESIGN_PAGES].sort())

      // AND: each row deep-links to a page that actually answers, and the
      // Overview is the section ROOT rather than `/design-system/overview` —
      // one page with two URLs would leave the sidebar unable to mark either as
      // current on the other.
      for (const row of rows) {
        expect(row.href, `${row.entityId} does not point into the console`).toMatch(
          /^\/_admin\/design-system/
        )
        expect(
          (await page.request.get(row.href)).status(),
          `the deep-link for ${row.entityId} does not resolve`
        ).toBe(200)
      }
      expect(rows.some((row) => row.href.endsWith('/design-system'))).toBe(true)
      expect(rows.some((row) => row.href.endsWith('/design-system/overview'))).toBe(false)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-DESIGN-002: should index no component-type row, so no palette entry links into the retired UI kit',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an app with the console mounted
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL: the design-system rows ARE indexed in this
      // session, so an empty answer below is a decision rather than an index
      // that never built.
      await searchUntil(page.request, 'design', (parsed) =>
        parsed.groups.some((group) => group.type === 'design-console')
      )

      // WHEN: the palette is queried for the name of an engine component type
      const response = await searchUntil(page.request, 'button', () => true)

      // THEN: no component-type group, and no row anywhere in the answer links
      // into `/design-system/ui-kit/`, whose pages answer 404
      expect(response.groups.map((group) => group.type)).not.toContain('component-type')
      const kitLinks = response.groups
        .flatMap((group) => group.results)
        .filter((row) => row.href.includes('/design-system/ui-kit'))
      expect(kitLinks, 'a palette row still links into the retired UI kit').toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-DESIGN-003: should render the design-system pages as a labelled group that navigates',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin with the palette open
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: a query matching a design-system page is typed into the palette
      await page.keyboard.press('ControlOrMeta+k')
      const searchField = page.getByRole('dialog').getByRole('combobox')
      await expect(searchField).toBeFocused()
      await searchField.fill('foundations')

      // THEN — THE LABEL IS PRESENT AND RIGHT. The island re-declares the
      // server's kind union rather than importing it, so a kind the server
      // emits and the island has not heard of renders an undefined heading.
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText('Design system', { exact: true })).toBeVisible()
      await expect(
        dialog.getByText(/^undefined$/),
        'a group heading rendered as undefined — the palette mirror is missing a kind'
      ).toHaveCount(0)

      // AND: a result under that heading navigates to its page
      await dialog
        .getByRole('option', { name: /^foundations$/i })
        .first()
        .click()
      await expect(page).toHaveURL(/\/_admin\/design-system\/foundations$/)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-DESIGN-005: should index no token row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app whose theme declares a distinctively-named token, so a
      // token row would be findable by a query nothing else can match
      await startServerWithSchema(
        { ...buildSearchApp(), design: { colors: { zaphodaccent: '#4a5c3f' } } },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL FIRST. The design rows are indexed at all in this
      // session — without it, "no token row" is satisfied by a projection that
      // returned nothing.
      await searchUntil(page.request, 'design', (parsed) =>
        parsed.groups.some((group) => group.type === 'design-console')
      )

      // WHEN: the declared token name is searched for
      const response = await searchUntil(page.request, 'zaphodaccent', () => true)

      // THEN: nothing. Colours, spacing and type steps stay out of the palette
      // — a decision, not a gap, which is why it is pinned: an unindexed token
      // and a token nobody decided about look identical from here.
      const designRows = response.groups
        .filter((group) => group.type === 'design-console')
        .flatMap((group) => group.results)
      expect(designRows, 'a design token reached the palette').toEqual([])
    }
  )

  // The console's authored palette row (DEC-623): an authored group beside the
  // results, gated on AI and on edit-operations, whose row navigates to the
  // Overview composer carrying the typed words. Its platform half is
  // APP-PAGES-COMMAND-PALETTE-CONFIG-017 … -021 and APP-AI-CHAT-CROSS-024, -025.
  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-013: the app assistant is reachable from the palette on any console page, and stays on the Overview',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app on a host whose AI provider is set (the fixture's
      // default), so the app's assistant — the built-in System Agent — can run
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // THE POSITIVE CONTROL, and the half of the decision that keeps the
      // assistant where it was: the Overview still carries the composer
      await page.goto('/_admin')
      await expect(page.getByTestId('welcome-composer')).toBeVisible()

      // WHEN: the operator, on a page that is NOT the Overview, opens the
      // palette with nothing typed
      await page.goto('/_admin/users')
      await page.keyboard.press('ControlOrMeta+k')
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('combobox')).toBeFocused()

      // THEN: the palette offers the assistant as an entry of its own — the
      // counterpart of -015, where a host with no provider offers none
      const ask = dialog.getByRole('option', { name: /ask about this app/i })
      await expect(ask).toHaveCount(1)

      // AND: choosing it puts the reader in front of the assistant, ready to
      // type — the composer's own field, focused
      await ask.click()
      const composerField = page.getByPlaceholder('Ask about this app…')
      await expect(composerField).toBeVisible()
      await expect(composerField).toBeFocused()
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-018: the words typed in the palette arrive in the Overview composer, focused and unsent',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on a host whose AI provider is set, on a page that is
      // not the Overview, every chat POST counted
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const chatPosts: string[] = []
      page.on('request', (outgoing) => {
        if (outgoing.method() === 'POST' && outgoing.url().includes('/api/ai/chat')) {
          chatPosts.push(outgoing.url())
        }
      })
      await page.goto('/_admin/users')

      // WHEN: the operator types a question into the palette
      await page.keyboard.press('ControlOrMeta+k')
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('combobox').fill('which runs failed & why')

      // THEN: the assistant row reads the words back
      const ask = dialog.getByRole('option', {
        name: /ask [“"]which runs failed & why[”"] about this app/i,
      })
      await expect(ask).toHaveCount(1)

      // WHEN: the operator chooses it
      await ask.click()

      // THEN: the Overview is open, the words carried as one parameter …
      await expect(page).toHaveURL(/\/_admin\?q=/)
      expect(new URL(page.url()).searchParams.get('q')).toBe('which runs failed & why')

      // … waiting in the composer's own field, focused, and not sent
      const composerField = page.getByPlaceholder('Ask about this app…')
      await expect(composerField).toHaveValue('which runs failed & why')
      await expect(composerField).toBeFocused()
      expect(chatPosts).toHaveLength(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-019: a read-only operator is offered no assistant entry, on a host where an admin is',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signUp, executeQuery }) => {
      // GIVEN: a host whose AI provider is set, and an admin for whom the
      // palette DOES offer the entry — the control that makes the absence below
      // a decision rather than a missing feature
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/users')
      await page.keyboard.press('ControlOrMeta+k')
      await expect(
        page.getByRole('dialog').getByRole('option', { name: /ask about this app/i })
      ).toHaveCount(1)
      await page.keyboard.press('Escape')

      // WHEN: a read-only operator — who may not act on what the assistant
      // suggests — opens the palette on the same page
      await signInConsoleViewer({ signUp, signIn, executeQuery })
      await page.goto('/_admin/users')
      await page.keyboard.press('ControlOrMeta+k')
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('combobox')).toBeFocused()

      // THEN: no entry leads to the assistant, and the page never carried one
      await expect(dialog.getByRole('option', { name: /ask about this app/i })).toHaveCount(0)
      const config =
        (await page.locator('[data-command-palette-config]').first().textContent()) ?? ''
      expect(config).not.toMatch(/about this app/i)

      // AND — THE CONTROL that the palette is live for them: search still works
      await dialog.getByRole('combobox').fill('admin@example.com')
      await expect(dialog.getByRole('option', { name: /admin@example\.com/ })).toHaveCount(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-012: records of two tables that share an id are both findable, each linking to its own table',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app with two tables, each holding its first record (both get id 1)
      const app = buildSearchApp()
      await startServerWithSchema(
        {
          ...app,
          tables: [
            ...app.tables,
            {
              id: 2,
              name: 'companies',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const contact = await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Zaphod of Heartgold' },
      })
      const company = await page.request.post('/api/tables/companies/records', {
        data: { name: 'Heartgold Industries' },
      })
      expect(contact.status()).toBe(201)
      expect(company.status()).toBe(201)

      // WHEN: the admin searches for the word both records carry
      // THEN: both are found in one answer, each linking to its own table's grid.
      // Polled, because the index rebuilds lazily; an index keyed on (type, id)
      // alone keeps only one of the two rows, so the poll never resolves.
      const both = await searchUntil(
        page.request,
        'Heartgold',
        (p) => (p.groups.find((g) => g.type === 'record')?.results.length ?? 0) >= 2
      )
      const hrefs = both.groups.find((g) => g.type === 'record')?.results.map((r) => r.href) ?? []
      expect(hrefs.some((h) => h.startsWith('/_admin/records/companies?record='))).toBe(true)
      expect(hrefs.some((h) => h.startsWith('/_admin/records/contacts?record='))).toBe(true)
    }
  )
})

// ============================================================================
// The palette rows: which table a record comes from, one key per row, and the
// assistant only where it can answer (ADMIN-DASHBOARD-GLOBAL-SEARCH-014 … -016)
//
// Two people named alike in two tables must not read identically, so a record result
// says its table, by the table's own plural label. Two records of two tables share an
// id as soon as both tables hold their first row, so a row's key carries its table as
// well as its kind and id. The assistant entry opens a composer that answers only where
// an AI provider is configured: with none, the entry would lead to a dead end.
// ============================================================================

/** The fixture's AI provider, switched off for the boot that must have none. */
const NO_AI_PROVIDER = { env: { AI_PROVIDER: '' } } as const

/**
 * The search app with a second table, each table naming itself for people with
 * a plural label distinct from its slug — so a row that prints the label cannot
 * be printing the slug by accident.
 */
const buildLabelledTablesApp = () => {
  const app = buildSearchApp()
  return {
    ...app,
    tables: [
      {
        id: 1,
        name: 'contacts',
        labelPlural: 'Customer contacts',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
          { id: 2, name: 'note', type: 'long-text' as const },
        ],
      },
      {
        id: 2,
        name: 'companies',
        labelPlural: 'Client companies',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      },
    ],
  }
}

/** One contact and one company carrying the same word — both row 1 of their table. */
const seedSharedIdRecords = async (request: {
  post: (url: string, options: { data: unknown }) => Promise<{ status: () => number }>
  get: (url: string) => Promise<{ status: () => number; json: () => Promise<unknown> }>
}): Promise<void> => {
  const contact = await request.post('/api/tables/contacts/records', {
    data: { name: 'Zaphod of Heartgold' },
  })
  const company = await request.post('/api/tables/companies/records', {
    data: { name: 'Heartgold Industries' },
  })
  expect(contact.status()).toBe(201)
  expect(company.status()).toBe(201)
  await searchUntil(
    request,
    'Heartgold',
    (p) => (p.groups.find((g) => g.type === 'record')?.results.length ?? 0) >= 2
  )
}

/** Open the palette on the users page and type `query`; returns the dialog. */
const searchInPalette = async (page: Page, query: string): Promise<Locator> => {
  await page.goto('/_admin/users')
  await page.keyboard.press('ControlOrMeta+k')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox').fill(query)
  return dialog
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH: the palette rows', () => {
  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-014: a record row names the table it comes from by its plural label, beside the record title, in place of the generic Record tag',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: two tables labelled for people, each holding one record that
      // carries the word "Heartgold"
      await startServerWithSchema(buildLabelledTablesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedSharedIdRecords(page.request)

      // WHEN: the operator searches the palette for that word
      const dialog = await searchInPalette(page, 'Heartgold')

      // THEN: each record row says which table it comes from, by the table's
      // plural label, before the record's title
      const company = dialog.getByRole('option', { name: /Heartgold Industries/ })
      const contact = dialog.getByRole('option', { name: /Zaphod of Heartgold/ })
      await expect(company).toContainText('Client companies · Heartgold Industries')
      await expect(contact).toContainText('Customer contacts · Zaphod of Heartgold')

      // AND: neither wears the generic tag, nor names its table by the slug
      // (the plural labels contain the slug's word, so the row must not BEGIN
      // with it)
      for (const row of [company, contact]) {
        await expect(row).not.toContainText(/\bRecord\b/)
        await expect(row).not.toContainText(/^\s*(companies|contacts)\b/)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-015: with no AI provider configured the palette offers no assistant entry',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a host with no AI provider, so the app's assistant cannot answer
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN, ...NO_AI_PROVIDER })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens the palette with nothing typed
      await page.goto('/_admin/users')
      await page.keyboard.press('ControlOrMeta+k')
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('combobox')).toBeFocused()

      // THEN: no entry leads to an assistant that cannot answer
      await expect(dialog.getByRole('option', { name: /ask about this app/i })).toHaveCount(0)

      // AND — THE CONTROL that the palette is live, so the absence above is not
      // an empty overlay: a search still lists the operator's own account
      await dialog.getByRole('combobox').fill('admin@example.com')
      await expect(dialog.getByRole('option', { name: /admin@example\.com/ })).toHaveCount(1)

      // The other half — a host WITH a provider offers the entry — is
      // ADMIN-DASHBOARD-GLOBAL-SEARCH-013.
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-016: two record rows that share an id across tables are both listed, each opening its own table, and React reports no duplicate key',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a contact and a company that are both row 1 of their table
      const duplicateKeys: string[] = []
      page.on('console', (message) => {
        if (/same key/i.test(message.text())) duplicateKeys.push(message.text())
      })
      await startServerWithSchema(buildLabelledTablesApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedSharedIdRecords(page.request)

      // WHEN: the operator searches the palette for the word both carry
      const dialog = await searchInPalette(page, 'Heartgold')

      // THEN: both rows are listed — neither was dropped as a duplicate
      await expect(dialog.getByRole('option', { name: /Heartgold Industries/ })).toBeVisible()
      await expect(dialog.getByRole('option', { name: /Zaphod of Heartgold/ })).toBeVisible()

      // AND: React logged no warning about two children with the same key
      expect(duplicateKeys).toEqual([])

      // AND: choosing the company opens the companies grid, not the contacts one
      await dialog.getByRole('option', { name: /Heartgold Industries/ }).click()
      // (the criterion is that it is the COMPANIES table, whatever the address of the
      // records page)
      await expect(page).toHaveURL(/\/_admin\/(?:tables|records)\/companies\?record=/)
    }
  )
})

/** The word the failed run below quotes in its error, and nowhere else. */
const QUOTED_WORD = 'Magrathea'

/** An automation that fails on what a supplier answered, quoting it. */
const buildFailedRunApp = () => ({
  ...buildSearchApp(),
  automations: [
    {
      name: 'supplier-sync',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'sync',
          type: 'code' as const,
          operator: 'runTypescript' as const,
          props: {
            code: `async function execute() { throw new Error('The supplier answered ${QUOTED_WORD}') }`,
          },
        },
      ],
    },
  ],
})

/** The runs a search answered with. */
const runsOf = (parsed: typeof adminSearchResponseSchema.Type) =>
  parsed.groups.find((group) => group.type === 'run')?.results ?? []

/** A run answers to its automation's name and its status, never to a word of its error (-036). */
const expectRunFoundByNameAndStatus = async (
  {
    startServerWithSchema,
    page,
    signIn,
  }: Pick<ServerFixtures, 'startServerWithSchema' | 'signIn'> & { readonly page: Page },
  dialect: DatabaseDialect
): Promise<void> => {
  // GIVEN: a run that failed on a word its error quotes, and a contact named by it
  await startServerWithSchema(buildFailedRunApp(), {
    freshDatabase: true,
    adminBootstrap: ADMIN,
    databaseEngine: dialect,
  })
  await signIn({ email: ADMIN.email, password: ADMIN.password })
  await page.request.post('/api/automations/supplier-sync/webhook', { data: {} })
  await page.request.post('/api/tables/contacts/records', {
    data: { name: `${QUOTED_WORD} Shipyards` },
  })

  // THEN (control): the run is found by its automation's name and by its status, and the
  // runs list finds it by the word its error shows
  await searchUntil(page.request, 'supplier', (parsed) => runsOf(parsed).length === 1)
  await searchUntil(page.request, 'failed', (parsed) => runsOf(parsed).length === 1)
  const listed = await page.request.get(`/api/admin/automations/runs?q=${QUOTED_WORD}`)
  expect(JSON.stringify(await listed.json()), `the runs list on ${dialect}`).toContain(
    'supplier-sync'
  )

  // WHEN: the operator searches for that word
  const found = await searchUntil(page.request, QUOTED_WORD, (parsed) =>
    parsed.groups.some((group) => group.type === 'record' && group.results.length === 1)
  )

  // THEN: the contact answers, and no run does
  expect(runsOf(found), `runs found on ${dialect}`).toEqual([])
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH: a run is found by its automation and its status', () => {
  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-036: a run is found by the name of its automation and by its status, and a word only its error quotes finds no run, on both dialects',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // Two full server lifecycles, one per dialect.
      test.setTimeout(120_000)

      // GIVEN: a run that failed on a word its error quotes, and a contact named by it
      // WHEN: the operator searches for that word
      // THEN: the contact answers, and no run does
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectRunFoundByNameAndStatus({ startServerWithSchema, page, signIn }, dialect)
      }
    }
  )
})

test.describe('US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH: the index answers only with kinds it still produces', () => {
  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-017: a row of a kind the index no longer produces is never returned, and the next rebuild deletes it, on both dialects',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // Two full server lifecycles, one per dialect.
      test.setTimeout(120_000)

      for (const dialect of ['postgres', 'sqlite'] as const) {
        // GIVEN: an admin signed in to the search app on this dialect, with the
        // index built — the design-system rows answer, so the index is live
        await startServerWithSchema(buildSearchApp(), {
          adminBootstrap: ADMIN,
          databaseEngine: dialect,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await searchUntil(page.request, 'design', (parsed) =>
          parsed.groups.some((group) => group.type === 'design-console')
        )

        // AND: the index still holds a `component-type` row an older binary
        // wrote, deep-linking to a UI-kit page that answers 404 — the control
        // that the row really is in the store this search reads
        await seedRetiredKindRow(executeQuery, dialect)
        expect(await countRetiredKindRows(executeQuery, dialect), `seeded on ${dialect}`).toBe(1)

        // WHEN: the operator searches for the word that row carries
        const response = await page.request.get('/api/admin/search?q=Zebrafish')
        expect(response.status(), `search answered on ${dialect}`).toBe(200)
        const parsed = decodeOrThrow(adminSearchResponseSchema)(await response.json())

        // THEN: no group of the retired kind comes back, and no row leads to the
        // retired address — a palette entry that 404s when followed is the defect
        expect(
          parsed.groups.map((group) => group.type),
          `groups returned on ${dialect}`
        ).not.toContain('component-type')
        expect(
          parsed.groups.flatMap((group) => group.results).map((row) => row.href),
          `hrefs returned on ${dialect}`
        ).not.toContain(RETIRED_KIT_HREF)

        // AND: once the freshness window has passed, the next search rebuilds the
        // index, and that rebuild deletes the row rather than leaving it to be
        // filtered on every read
        await expect
          .poll(
            async () => {
              await page.request.get('/api/admin/search?q=Zebrafish')
              return countRetiredKindRows(executeQuery, dialect)
            },
            { message: `the retired row survived a rebuild on ${dialect}`, timeout: 15_000 }
          )
          .toBe(0)
      }
    }
  )
})

// ============================================================================
// The kind words are the reader's (ADMIN-DASHBOARD-GLOBAL-SEARCH-020, -021)
//
// The index is built once and read by operators in every language, so a row's
// title holds the entity's own name only — the automation's for a run, the
// form's for a submission — and never a word for its kind. The kind travels as
// the row's `type`, and the palette names it at read time, in the page
// language: the group heading (`Runs`, `Exécutions`) and the row badge (`Run`,
// `Exécution`).
// ============================================================================

/** The automation whose run the palette lists — a webhook, so one POST records one run. */
const KIND_WORDS_AUTOMATION = 'quarterly-invoice-reminder'

/** The form whose submission the palette lists — ledger-only, like `contact-form`. */
const KIND_WORDS_FORM = 'quarterly-survey'

/** The form's declared title — what a submission row reads (-022), never the slug. */
const KIND_WORDS_FORM_TITLE = 'Quarterly survey'

/**
 * English and French, the operator's choice saved on their account. The
 * console's language is the OPERATOR's, chosen on `/_admin/profile`, so French
 * must exist on the instance for that choice to be accepted.
 */
const CONSOLE_LANGUAGES = {
  default: 'en',
  supported: [
    { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' as const },
    { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
  ],
}

/**
 * The search app plus one automation and one form whose names share the word
 * `quarterly`, so ONE query returns a run and a submission side by side.
 * `languages` is passed only for the boot that switches to French; with none,
 * the console speaks English.
 */
const buildKindWordsApp = (languages?: typeof CONSOLE_LANGUAGES) => {
  const app = buildSearchApp()
  return {
    ...app,
    ...(languages === undefined ? {} : { languages }),
    forms: [
      ...app.forms,
      {
        id: 2,
        name: KIND_WORDS_FORM,
        title: KIND_WORDS_FORM_TITLE,
        path: '/quarterly-survey',
        submitTo: { storeSubmission: true as const },
        fields: [
          {
            kind: 'standalone' as const,
            name: 'rating',
            inputType: 'long-text' as const,
            required: true,
          },
        ],
      },
    ],
    automations: [
      {
        name: KIND_WORDS_AUTOMATION,
        trigger: { type: 'webhook' as const, method: 'POST' as const },
        actions: [
          {
            name: 'remind',
            type: 'code' as const,
            operator: 'runTypescript' as const,
            props: { code: 'async function execute() { return { reminded: 12 } }' },
          },
        ],
      },
    ],
  }
}

/**
 * Record one run of the automation and one submission of the form, then wait
 * until the index answers with both — the lazy rebuild is not same-tick.
 */
const seedRunAndSubmission = async (request: Page['request']): Promise<void> => {
  const run = await request.post(`/api/automations/${KIND_WORDS_AUTOMATION}/webhook`, {
    data: { quarter: 'Q3' },
  })
  expect(run.status(), 'the webhook did not accept the run').toBeLessThan(300)
  const submission = await request.post(`/api/forms/${KIND_WORDS_FORM}/submissions`, {
    data: { rating: 'Very satisfied' },
  })
  expect(submission.status(), 'the form did not accept the submission').toBeLessThan(300)
  await searchUntil(
    request,
    'quarterly',
    (parsed) =>
      parsed.groups.some((group) => group.type === 'run' && group.results.length > 0) &&
      parsed.groups.some((group) => group.type === 'submission' && group.results.length > 0)
  )
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH: the palette names each kind in the language of the page', () => {
  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-020: for an English operator, a run is titled by its automation and a submission by its form, under the headings Runs and Submissions with the badges Run and Submission, and no French word appears',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of an app with no declared language — so the console
      // speaks English — holding one run of `quarterly-invoice-reminder` and one
      // submission of `quarterly-survey`
      await startServerWithSchema(buildKindWordsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedRunAndSubmission(page.request)

      // THEN — AT THE SOURCE: the stored titles are the names alone, with no
      // word for the kind and no separator, so no reader inherits a language
      const answer = await searchUntil(page.request, 'quarterly', () => true)
      const titlesOf = (kind: string) =>
        answer.groups.find((group) => group.type === kind)?.results.map((row) => row.title) ?? []
      expect(titlesOf('run')).toContain(KIND_WORDS_AUTOMATION)
      expect(titlesOf('submission')).toContain(KIND_WORDS_FORM_TITLE)
      for (const title of [...titlesOf('run'), ...titlesOf('submission')]) {
        expect(title, 'a stored title carries a kind word').not.toMatch(/·|Exécution|Soumission/)
      }

      // WHEN: the operator searches the palette for the word both names share
      const dialog = await searchInPalette(page, 'quarterly')

      // THEN: the run sits under « Runs », titled by its automation, badged « Run »
      const runs = dialog.getByRole('group', { name: 'Runs', exact: true })
      await expect(runs).toBeVisible()
      await expect(
        runs.getByRole('option', { name: KIND_WORDS_AUTOMATION, exact: true })
      ).toHaveText(new RegExp(`^${KIND_WORDS_AUTOMATION}\\s*Run\\b`))

      // AND: the submission sits under « Submissions », titled by its form,
      // badged « Submission »
      const submissions = dialog.getByRole('group', { name: 'Submissions', exact: true })
      await expect(submissions).toBeVisible()
      await expect(
        submissions.getByRole('option', { name: new RegExp(`^${KIND_WORDS_FORM_TITLE}`) })
      ).toHaveText(new RegExp(`^${KIND_WORDS_FORM_TITLE}\\s*Submission\\b`))

      // AND: no French kind word appears anywhere in the palette
      await expect(dialog).not.toContainText(/Exécution|Soumission/)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-021: once the operator switches the console to French, the same run and submission read under Exécutions and Réponses with the badges Exécution and Réponse, their titles still the bare names',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of the same app on an instance offering English and
      // French, holding the same run and submission
      await startServerWithSchema(buildKindWordsApp(CONSOLE_LANGUAGES), {
        adminBootstrap: ADMIN,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedRunAndSubmission(page.request)

      // CONTROL: the console starts in English, so the French words below are
      // the operator's choice taking hold rather than a page that was French
      // from the first byte. Established, not assumed — the browser inherits
      // the machine's locale.
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'en-US')
      const english = await searchInPalette(page, 'quarterly')
      await expect(english.getByRole('group', { name: 'Runs', exact: true })).toBeVisible()
      await page.keyboard.press('Escape')

      // WHEN: the operator switches the console to French — the index is NOT
      // rebuilt, so the rows below are the very rows the English reader saw
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')

      // AND: searches the palette for the shared word
      const dialog = await searchInPalette(page, 'quarterly')

      // THEN: the run sits under « Exécutions », badged « Exécution », and its
      // title is the automation's name exactly as the English reader saw it —
      // the stored title carries no language, only the words around it do
      const runs = dialog.getByRole('group', { name: 'Exécutions', exact: true })
      await expect(runs).toBeVisible()
      await expect(
        runs.getByRole('option', { name: KIND_WORDS_AUTOMATION, exact: true })
      ).toHaveText(new RegExp(`^${KIND_WORDS_AUTOMATION}\\s*Exécution\\b`))

      // AND: the submission sits under « Réponses », badged « Réponse »
      const submissions = dialog.getByRole('group', { name: 'Réponses', exact: true })
      await expect(submissions).toBeVisible()
      await expect(
        submissions.getByRole('option', { name: new RegExp(`^${KIND_WORDS_FORM_TITLE}`) })
      ).toHaveText(new RegExp(`^${KIND_WORDS_FORM_TITLE}\\s*Réponse\\b`))

      // AND: the English words left with the English page — no heading or
      // badge still reads in the language the console is no longer served in
      await expect(dialog.getByRole('group', { name: /^(Runs|Submissions)$/ })).toHaveCount(0)
      await expect(dialog).not.toContainText(/\bRun\b|\bSubmission\b/)
    }
  )
})

// ============================================================================
// The rows an operator can tell apart (-022 .. -027).
//
// A search for one word can return several submissions of one form and several runs of
// one automation. So each row carries what makes it THIS one: a title written for a
// person (the form's declared title, the file's display name), a line under it naming
// its kind and the moment it happened in the page language, an address that opens the
// entity itself — and the console's own pages and the palette's quick actions are
// matched beside the data, from lists the server hands the palette for this caller.
// ============================================================================

/**
 * The search app on an instance offering English and French, plus a `quotes`
 * table labelled « Quotes » / « Devis » through `$t:` keys
 * (ADMIN-DASHBOARD-GLOBAL-SEARCH-029): the palette must find its records page
 * by those words, not only by the table's name.
 */
const buildQuotesPaletteApp = () => {
  const app = buildSearchApp()
  return {
    ...app,
    languages: {
      ...CONSOLE_LANGUAGES,
      translations: {
        en: { 'tables.quotes.one': 'Quote', 'tables.quotes.other': 'Quotes' },
        fr: { 'tables.quotes.one': 'Devis', 'tables.quotes.other': 'Devis' },
      },
    },
    tables: [
      ...app.tables,
      {
        id: 2,
        name: 'quotes',
        label: '$t:tables.quotes.one',
        labelPlural: '$t:tables.quotes.other',
        fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const }],
      },
    ],
  }
}

/** A file whose display name shares the word the run and the submission carry. */
const KIND_WORDS_FILE = 'quarterly-forecast.pdf'

/** The storage key's UUID prefix — `<uuid>-<name>` — which a title never carries. */
const STORAGE_UUID_PREFIX = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i

/** Upload one small file to the instance's own bucket, failing loudly. */
const uploadKindWordsFile = async (request: Page['request']): Promise<void> => {
  const upload = await request.post('/api/buckets/system/files', {
    multipart: {
      file: { name: KIND_WORDS_FILE, mimeType: 'application/pdf', buffer: Buffer.alloc(64, 'Q') },
    },
  })
  expect(upload.status(), 'the bucket did not accept the file').toBe(201)
}

/**
 * How the console writes a moment of today on the operator's clock (UTC here,
 * no `SOVRIUM_TIMEZONE` being set): `Today 09:30` — the run history's reading.
 */
const todayAt = (iso: string): string => `Today ${new Date(iso).toISOString().slice(11, 16)}`

/**
 * A second browser, set in `timezoneId`, carrying the operator's session: the
 * reader of an instance who sits in another zone than the instance itself.
 */
const readerInZone = async (page: Page, timezoneId: string): Promise<Page> => {
  const baseURL = (page.context() as unknown as { _options?: { baseURL?: string } })._options
    ?.baseURL
  const context = await page
    .context()
    .browser()!
    .newContext({
      timezoneId,
      viewport: { width: 1440, height: 900 },
      ...(baseURL === undefined ? {} : { baseURL }),
    })
  await context.addCookies(await page.context().cookies())
  return context.newPage()
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH: the rows an operator can tell apart', () => {
  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-022: a submission result is titled by the declared title of its form, never the form slug, and stays findable by the slug',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of an app whose form `quarterly-survey` declares the
      // title « Quarterly survey », holding one submission of it
      await startServerWithSchema(buildKindWordsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedRunAndSubmission(page.request)

      // WHEN: the operator searches for a word of the title
      const answer = await searchUntil(page.request, 'survey', (parsed) =>
        parsed.groups.some((group) => group.type === 'submission')
      )

      // THEN: the submission reads as the form names itself for people
      const titles =
        answer.groups.find((group) => group.type === 'submission')?.results.map((r) => r.title) ??
        []
      expect(titles).toContain(KIND_WORDS_FORM_TITLE)
      expect(titles, 'a submission still reads as its form slug').not.toContain(KIND_WORDS_FORM)

      // AND: an operator who knows the form by its slug still finds it — the
      // slug left the title, not the index
      const bySlug = await searchUntil(page.request, KIND_WORDS_FORM, () => true)
      expect(
        bySlug.groups.find((group) => group.type === 'submission')?.results.map((r) => r.title)
      ).toContain(KIND_WORDS_FORM_TITLE)

      // AND: the palette row reads the same title under « Submissions »
      const dialog = await searchInPalette(page, 'quarterly')
      await expect(
        dialog
          .getByRole('group', { name: 'Submissions', exact: true })
          .getByRole('option', { name: new RegExp(`^${KIND_WORDS_FORM_TITLE}`) })
      ).toBeVisible()
      await expect(
        dialog.getByRole('option', { name: new RegExp(`^${KIND_WORDS_FORM}`) })
      ).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-023: a file result is titled by its display name, without the UUID prefix of its storage key',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin who uploaded `quarterly-forecast.pdf` — stored under a
      // key of the form `<uuid>-quarterly-forecast.pdf`
      await startServerWithSchema(buildKindWordsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await uploadKindWordsFile(page.request)

      // WHEN: the operator searches for a word of its name
      const answer = await searchUntil(page.request, 'forecast', (parsed) =>
        parsed.groups.some((group) => group.type === 'file' && group.results.length > 0)
      )

      // THEN: the file reads by the name it was uploaded under, exactly — the
      // name the Files page prints for it
      const titles =
        answer.groups.find((group) => group.type === 'file')?.results.map((r) => r.title) ?? []
      expect(titles).toContain(KIND_WORDS_FILE)
      for (const title of titles) {
        expect(title, 'a file title carries its storage prefix').not.toMatch(STORAGE_UUID_PREFIX)
      }

      // AND: the palette row reads the same name under « Files »
      const dialog = await searchInPalette(page, 'forecast')
      const files = dialog.getByRole('group', { name: 'Files', exact: true })
      await expect(
        files.getByRole('option', { name: new RegExp(`^${KIND_WORDS_FILE}`) })
      ).toBeVisible()
      await expect(files).not.toContainText(STORAGE_UUID_PREFIX)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-024: each result carries the moment its entity happened, which the row prints under its title beside its kind, as the run history writes a moment',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an English operator holding one run, one submission and one
      // file that all carry the word « quarterly », and a declared connection
      await startServerWithSchema(buildKindWordsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedRunAndSubmission(page.request)
      await uploadKindWordsFile(page.request)

      // AND: the moments the console itself records for the run and the submission
      const runs = (await (
        await page.request.get(
          `/api/admin/automations/runs?automationName=${KIND_WORDS_AUTOMATION}`
        )
      ).json()) as { readonly items: ReadonlyArray<{ id: string; startedAt: string }> }
      const submissions = (await (
        await page.request.get(`/api/admin/forms/${KIND_WORDS_FORM}/submissions`)
      ).json()) as { readonly items: ReadonlyArray<{ id: string; submittedAt: string }> }
      const run = runs.items[0]!
      const submission = submissions.items[0]!

      // WHEN: the operator searches for the shared word
      const answer = await searchUntil(page.request, 'quarterly', (parsed) =>
        ['run', 'submission', 'file'].every((kind) =>
          parsed.groups.some((group) => group.type === kind && group.results.length > 0)
        )
      )
      const resultOf = (kind: string, entityId?: string) =>
        answer.groups
          .find((group) => group.type === kind)
          ?.results.find((row) => entityId === undefined || row.entityId === entityId)

      // THEN: a run carries the moment it started and a submission the moment
      // it was received — the very instants the console records, not the
      // moment the index was rebuilt
      expect(resultOf('run', run.id)?.occurredAt).toBeDefined()
      expect(Date.parse(resultOf('run', run.id)!.occurredAt!)).toBe(Date.parse(run.startedAt))
      expect(resultOf('submission', submission.id)?.occurredAt).toBeDefined()
      expect(Date.parse(resultOf('submission', submission.id)!.occurredAt!)).toBe(
        Date.parse(submission.submittedAt)
      )

      // AND: a file carries the moment it was uploaded
      expect(resultOf('file')?.occurredAt).toBeDefined()

      // AND (control): a connection, declared in config rather than something
      // that happened, carries no moment at all
      const connections = await searchUntil(page.request, 'Zaphod', (parsed) =>
        parsed.groups.some((group) => group.type === 'connection')
      )
      const connection = connections.groups.find((group) => group.type === 'connection')!
      expect(connection.results[0]!.occurredAt).toBeUndefined()

      // WHEN: the operator searches the palette for the shared word
      const dialog = await searchInPalette(page, 'quarterly')

      // THEN: the run row reads its kind, then the moment it started as the run
      // history writes one — `Today 09:30`, on the operator's 24-hour clock —
      // never an ISO timestamp
      const runRow = dialog
        .getByRole('group', { name: 'Runs', exact: true })
        .getByRole('option', { name: new RegExp(`^${KIND_WORDS_AUTOMATION}`) })
      await expect(runRow).toContainText(new RegExp(`\\bRun\\b\\s*·`))
      await expect(runRow).toContainText(todayAt(run.startedAt))
      await expect(runRow).not.toContainText(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)

      // AND: the submission row reads its kind, then the day it was received
      const submissionRow = dialog
        .getByRole('group', { name: 'Submissions', exact: true })
        .getByRole('option', { name: new RegExp(`^${KIND_WORDS_FORM_TITLE}`) })
      await expect(submissionRow).toContainText(new RegExp(`\\bSubmission\\b\\s*·`))
      await expect(submissionRow).toContainText(todayAt(submission.submittedAt))
      await expect(dialog).not.toContainText(/\b(AM|PM)\b/)
      await expect(submissionRow).not.toContainText(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-025: a submission result opens that submission in its inbox, and a run result opens the page of that run',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin holding one run and one submission
      await startServerWithSchema(buildKindWordsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedRunAndSubmission(page.request)

      // THEN — AT THE SOURCE: each result addresses its own entity, not the
      // list it sits in
      const answer = await searchUntil(page.request, 'quarterly', () => true)
      const run = answer.groups.find((group) => group.type === 'run')!.results[0]!
      const submission = answer.groups.find((group) => group.type === 'submission')!.results[0]!
      expect(run.href).toBe(`/_admin/runs/${encodeURIComponent(run.entityId)}`)
      expect(submission.href).toBe(
        `/_admin/submissions/${KIND_WORDS_FORM}?record=${encodeURIComponent(submission.entityId)}`
      )

      // WHEN: the operator picks the submission in the palette
      const dialog = await searchInPalette(page, 'quarterly')
      await dialog
        .getByRole('group', { name: 'Submissions', exact: true })
        .getByRole('option')
        .first()
        .click()

      // THEN: the form inbox opens with that submission already in its drawer,
      // the sheet named by the submission it holds — its kind, then when it
      // arrived, since the answers stay hidden — never a generic title
      await expect(page).toHaveURL(
        new RegExp(`/_admin/submissions/${KIND_WORDS_FORM}\\?record=${submission.entityId}`)
      )
      const drawer = page.getByRole('dialog', { name: /^Submission · / })
      await expect(drawer).toBeVisible()
      await expect(drawer.getByText('Received', { exact: true })).toBeVisible()

      // WHEN: the operator picks the run in the palette
      const again = await searchInPalette(page, 'quarterly')
      await again
        .getByRole('group', { name: 'Runs', exact: true })
        .getByRole('option')
        .first()
        .click()

      // THEN: the page of that one run opens, with its facts
      await expect(page).toHaveURL(new RegExp(`/_admin/runs/${run.entityId}$`))
      await expect(page.getByTestId('run-facts')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-026: typing in the palette finds the console pages this app has whose name matches — under Go to when the sidebar already links them, never twice under Pages — and picking one opens it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of an app that declares a connection but no agent — so
      // the console has a Connections page and no Conversations page
      await startServerWithSchema(buildKindWordsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator types the name of a page in the palette
      const dialog = await searchInPalette(page, 'connections')

      // THEN: the « Go to » group lists the Connections page, named as the
      // navigation names it — not by its browser-tab title — and the Pages
      // group does not list it a second time
      const goTo = dialog.getByRole('group', { name: 'Go to', exact: true })
      const connections = goTo.getByRole('option', { name: /^Connections\b/ })
      await expect(connections).toBeVisible()
      await expect(goTo).not.toContainText('Sovrium —')
      await expect(
        dialog
          .getByRole('group', { name: 'Pages', exact: true })
          .getByRole('option', { name: /^Connections\b/ })
      ).toHaveCount(0)

      // WHEN: the operator picks it
      await connections.click()

      // THEN: the Connections page opens
      await expect(page).toHaveURL(/\/_admin\/connections$/)

      // AND (gating): a page the console does not have for this app is never
      // offered, so a match is never a dead end
      const absent = await searchInPalette(page, 'conversations')
      await expect(absent.getByRole('option', { name: /^Conversations\b/ })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-029: typing part of a table’s label in the palette lists, under Pages, the console records page of that table, named Records › its label in the console’s language, and picking it opens that table',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of an app on an instance offering English and French,
      // with a `quotes` table labelled « Quotes » in English and « Devis » in
      // French — words its name `quotes` does not carry in French — beside the
      // `contacts` table
      await startServerWithSchema(buildQuotesPaletteApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'en-US')

      // WHEN: the operator types the start of the table's label in the palette
      const english = await searchInPalette(page, 'quo')

      // THEN: the Pages group lists that table's records page, named by the
      // Records page and the table's English label
      const quotes = english
        .getByRole('group', { name: 'Pages', exact: true })
        .getByRole('option', { name: 'Records › Quotes', exact: true })
      await expect(quotes).toBeVisible()

      // AND (control): a table whose label the words do not match is not listed
      await expect(english.getByRole('option', { name: /contacts/i })).toHaveCount(0)

      // WHEN: the operator picks it
      await quotes.click()

      // THEN: the records page of the quotes table opens
      await expect(page).toHaveURL(/\/_admin\/records\/quotes$/)

      // WHEN: the operator switches the console to French and types the start
      // of the table's French label
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      const french = await searchInPalette(page, 'dev')

      // THEN: the same page is listed under its French words
      const devis = french
        .getByRole('group', { name: 'Pages', exact: true })
        .getByRole('option', { name: 'Enregistrements › Devis', exact: true })
      await expect(devis).toBeVisible()

      // WHEN: the operator picks it
      await devis.click()

      // THEN: the records page of the quotes table opens
      await expect(page).toHaveURL(/\/_admin\/records\/quotes$/)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-028: a reader in another time zone reads a result’s moment on the operator’s clock, in the very words the run history gives the same run',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an instance operated in Paris (SOVRIUM_TIMEZONE), holding one
      // run whose name carries the word « quarterly »
      await startServerWithSchema(buildKindWordsApp(), {
        adminBootstrap: ADMIN,
        env: { SOVRIUM_TIMEZONE: 'Europe/Paris' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await seedRunAndSubmission(page.request)

      // AND: a reader whose browser is set in New York, six hours behind Paris
      const reader = await readerInZone(page, 'America/New_York')

      // WHEN: the reader reads when the run started in the run history
      await reader.goto('/_admin/runs')
      const startedCell = reader
        .getByRole('table', { name: 'Run history' })
        .getByRole('row')
        .filter({ hasText: /Quarterly invoice reminder/ })
        .first()
        .locator('td[data-field="startedAt"]')
      await expect(startedCell).toHaveText(/^Today \d{2}:\d{2}$/)
      const started = (await startedCell.innerText()).trim()

      // AND: finds the same run in the palette
      const dialog = await searchInPalette(reader, 'quarterly')
      const runRow = dialog
        .getByRole('group', { name: 'Runs', exact: true })
        .getByRole('option', { name: new RegExp(`^${KIND_WORDS_AUTOMATION}`) })

      // THEN: the palette writes the moment as the history does — the Paris
      // wall clock, on a 24-hour clock — not the New York hour
      await expect(runRow).toContainText(started)
      await expect(runRow).not.toContainText(/\b(AM|PM)\b/)
      await reader.context().close()
    }
  )
})

/** Opens the palette the way an operator does, and returns it. */
const openPalette = async (page: Page) => {
  await page.keyboard.press('ControlOrMeta+k')
  const palette = page.getByRole('dialog', { name: 'Search' })
  await expect(palette).toBeVisible()
  return palette
}

/** The ⌘K rows: going somewhere first, data search worded from what is declared. */
test.describe('US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH: the palette goes places and names only what the app declares', () => {
  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-030: the palette opens on a Go to group listing the console’s destinations in sidebar order, each with its group as a caption, and choosing one goes there',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console root
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the admin opens the palette and types nothing
      const palette = await openPalette(page)
      await expect(palette.getByRole('combobox')).toHaveAttribute(
        'placeholder',
        'Go to a page, or search…'
      )

      // THEN: the destinations are already there, under Go to
      const goTo = palette.getByRole('group', { name: 'Go to' })
      const audit = goTo.getByRole('option', { name: /Audit log/ })
      await expect(audit).toBeVisible()

      // AND: each says which part of the console it belongs to
      await expect(audit).toContainText('Instance')

      // AND: the account's own two pages are reachable, though the sidebar holds neither
      await expect(goTo.getByRole('option', { name: /My profile/ })).toBeVisible()
      await expect(goTo.getByRole('option', { name: /My data/ })).toBeVisible()

      // WHEN: the admin narrows and chooses
      await palette.getByRole('combobox').fill('audit')
      await palette.getByRole('option', { name: /Audit log/ }).click()

      // THEN: the console is on that page
      await expect(page).toHaveURL('/_admin/audit-log')
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-031: the palette’s hint and its Search data row name only the kinds this app declares',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring accounts and nothing that stores data
      await startServerWithSchema(
        {
          name: 'admin-dashboard-global-search-users-only-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] as const },
        },
        { adminBootstrap: ADMIN }
      )
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the admin opens the palette
      const palette = await openPalette(page)

      // THEN: the hint promises users and nothing else
      await expect(palette.getByText('Type to search users.', { exact: true })).toBeVisible()
      await expect(palette).not.toContainText(/records|submissions|runs|files/)

      // WHEN: the admin types
      await palette.getByRole('combobox').fill('camille')

      // THEN: the row says where it will look
      await expect(palette.getByRole('option', { name: 'Search “camille” in users' })).toBeVisible()

      // WHEN: the same palette opens on an app declaring a table and a form too
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      const fuller = await openPalette(page)

      // THEN: the words follow what is declared
      await expect(fuller).toContainText(/Type to search records, submissions.* and users\./)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-032: the palette offers no dark-mode action, since theme has one home in the account menu',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console root
      await startServerWithSchema(buildSearchApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')

      // WHEN: the admin opens the palette and asks for it by name
      const palette = await openPalette(page)
      await palette.getByRole('combobox').fill('dark')

      // THEN: no command toggles the theme
      await expect(palette.getByRole('option', { name: 'Toggle dark mode' })).toHaveCount(0)
    }
  )
})

/**
 * Atelier Lin's bilingual catalogue: a plain `sku` and a translatable `name`.
 * The search index titles a record with its first text value, and a
 * translatable column holds a map of languages (`jsonb` on PostgreSQL, a JSON
 * text on SQLite), so the title must take the default language's text out of
 * that map rather than the map itself.
 */
const buildTranslatedCatalogueApp = () => ({
  name: 'admin-dashboard-global-search-translated-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English' },
      { code: 'fr', locale: 'fr-FR', label: 'Français' },
    ],
  },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [
        { id: 1, name: 'sku', type: 'single-line-text' as const },
        { id: 2, name: 'name', type: 'single-line-text' as const, translatable: true },
      ],
    },
  ],
})

/** Create a product through the records API, as the signed-in admin. */
const createProduct = async (
  request: Page['request'],
  fields: Readonly<Record<string, unknown>>
): Promise<void> => {
  const created = await request.post('/api/tables/products/records', { data: { fields } })
  expect([200, 201], await created.text()).toContain(created.status())
}

/**
 * ADMIN-DASHBOARD-GLOBAL-SEARCH-033 / -034: both products are indexed; the one
 * with a sku is titled by it, the one whose only text is the translatable name
 * is titled by its English text, never by the JSON map of every language.
 */
const expectProductsTitledInDefaultLanguage = async (request: Page['request']): Promise<void> => {
  // THEN: the product with a sku is found by it, titled by it
  const bySku = await searchUntil(request, 'LIN-001', (parsed) =>
    parsed.groups.some((group) => group.type === 'record')
  )
  expect(
    bySku.groups.find((group) => group.type === 'record')?.results.map((r) => r.title)
  ).toEqual(['LIN-001'])

  // AND: the product with only a name is found by its English words
  const byName = await searchUntil(request, 'shirt', (parsed) =>
    parsed.groups.some((group) => group.type === 'record')
  )
  const titles =
    byName.groups.find((group) => group.type === 'record')?.results.map((r) => r.title) ?? []

  // AND: it reads as its English name, not as the stored map of languages
  expect(titles).toEqual(['Linen shirt'])
  expect(titles.join(' '), 'a title carries the raw language map').not.toContain('{')
  expect(titles.join(' '), 'a title carries the French text').not.toContain('Chemise')
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-GLOBAL-SEARCH: a translatable field titles its record in the default language', () => {
  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-033: on PostgreSQL, the records of a table holding a translatable text field are indexed, each titled by its first text value in the default language',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin of a bilingual catalogue on PostgreSQL, holding one
      // product with a sku and one whose only text is its translated name
      await startServerWithSchema(buildTranslatedCatalogueApp(), {
        adminBootstrap: ADMIN,
        databaseEngine: 'postgres',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await createProduct(page.request, {
        sku: 'LIN-001',
        name: { en: 'Linen trousers', fr: 'Pantalon en lin' },
      })
      await createProduct(page.request, { name: { en: 'Linen shirt', fr: 'Chemise en lin' } })

      // WHEN: the operator searches the console for each product
      // THEN: both are indexed, each titled by its first text value in English
      await expectProductsTitledInDefaultLanguage(page.request)
    }
  )

  test(
    'ADMIN-DASHBOARD-GLOBAL-SEARCH-034: on SQLite, a record whose only text is a translatable field is titled by its default-language value, never by the stored map of languages',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the same bilingual catalogue on SQLite
      await startServerWithSchema(buildTranslatedCatalogueApp(), {
        adminBootstrap: ADMIN,
        databaseEngine: 'sqlite',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await createProduct(page.request, {
        sku: 'LIN-001',
        name: { en: 'Linen trousers', fr: 'Pantalon en lin' },
      })
      await createProduct(page.request, { name: { en: 'Linen shirt', fr: 'Chemise en lin' } })

      // WHEN: the operator searches the console for each product
      // THEN: the titles read as on PostgreSQL
      await expectProductsTitledInDefaultLanguage(page.request)
    }
  )
})
