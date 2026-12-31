/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard **Footprint** page —
 * `/_admin/footprint`, a page of its own, a row of the Instance group after
 * Glossary (`-013`). Analytics carries no tabs: an old
 * `/_admin/analytics?tab=footprint` address simply opens Analytics.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/footprint.md
 * Source: src/admin/config/pages/data/dashboard-data-footprint.page.json
 * Endpoint (already specified elsewhere): `GET /api/admin/footprint/overview`,
 * owned by specs/footprint/overview.spec.ts + US-ECOCONCEPTION-FOOTPRINT-TELEMETRY.
 *
 * SCOPE. This file asserts the CONSOLE PAGE — what an operator sees when the
 * envelope is laid out — not the envelope itself. Whether `pageCache.hitRate`
 * excludes bypasses from its denominator is `specs/footprint/overview.spec.ts`'s
 * subject; whether the tile bound to it renders `—` rather than `0%` is this
 * file's. Re-asserting the API contract here would buy nothing and cost a boot.
 *
 * The page's argument is its ORDER — measured → declared — and each region says
 * which kind it is in a provenance caption. That argument is only worth making
 * if the regions stay distinguishable, so the region landmarks and their
 * captions are asserted as behaviour rather than as decoration.
 *
 * ## The two assertions that carry the most weight
 *
 * 1. **`Response grade` renders a LETTER.** The tile is bound with
 *    `valueTemplate`, not `valuePath`, because `valuePath` coerces with
 *    `Number()` and `Number('A')` is `NaN` — which the island maps to the same
 *    neutral em-dash it uses for "not measured". A tile bound with `valuePath` would
 *    therefore render `—` forever, type-check, and fail no existing test. `-003` pins the
 *    letter so that edit cannot land silently.
 * 2. **`Cache hit rate` renders `—`, never `0%`, when nothing was cacheable.**
 *    `0%` reads as "the cache ran and never hit" — an operator's cue to raise a
 *    budget that is not the problem. `-004` states it from the empty end and
 *    `-005` from the measured end (exactly one hit and one miss, so the correct
 *    denominator and every bypass-inclusive one disagree).
 *
 * No snapshot assertion. The structural catch here is the three region landmarks + the
 * two named tables.
 */

import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { revealSidebarRow } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Footprint Admin' }

/**
 * A small auth-enabled app the console auto-mounts on (ADR-021).
 *
 * It carries a table (so the storage panel has a real relation to size and rank)
 * and one request-invariant static page (the page cache's prime candidate, used
 * by `-005` to manufacture exactly one miss then one hit).
 *
 * It declares `analytics` so the Analytics page draws its audience for the
 * admin these specs sign in as: `-011` and `-013` read that Analytics holds no
 * Footprint half, which then could not pass merely because Analytics was empty.
 */
const buildFootprintApp = () => ({
  name: 'admin-dashboard-footprint-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] as const },
  analytics: true,
  tables: [
    {
      id: 1,
      name: 'contacts',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'about',
      path: '/about',
      components: [{ type: 'text' as const, element: 'h1' as const, content: 'About us' }],
    },
  ],
})

/**
 * The same app declaring one decision, so the Instance group draws its
 * Decisions row and `-013` reads Footprint's place with every row drawn.
 */
const buildFootprintAppWithDecision = () => ({
  ...buildFootprintApp(),
  decisions: [
    {
      id: 'ADR-001',
      title: 'Serve pages from the cache when nobody is signed in',
      status: 'accepted' as const,
      date: '2026-03-02',
      deciders: ['Léa Fontaine'],
      touches: ['engine › ECO_PAGE_CACHE'],
      context: 'Most visits are anonymous reads of pages that change once a day.',
      decision: 'Turn the page cache on for anonymous visitors.',
      consequences: 'Anonymous pages answer from memory; a change shows after the cache expires.',
    },
  ],
})

/** Where the Footprint criteria open the page: its own address (`-013`). */
const FOOTPRINT_ADDRESS = '/_admin/footprint'

/** The local-disk storage directory the regression's last boot names, which no row may print. */
const LOCAL_STORAGE_DIRECTORY = join(tmpdir(), 'sovrium-footprint-storage')

/** The KPI tile carrying `label` — the card, so its value can be read out of it. */
const tile = (page: Page, label: string) =>
  page
    .locator('[data-component="kpi"]')
    .filter({ has: page.locator(`[data-role="kpi-label"]:text-is("${label}")`) })
    .first()

/** The formatted value inside a KPI tile. */
const tileValue = (page: Page, label: string) =>
  tile(page, label).locator('[data-role="kpi-value"]')

/**
 * The `aria-label`s of the page's three region landmarks, in DOCUMENT ORDER.
 *
 * Read off the exact three sections rather than off `getByRole('region')`, so an
 * unrelated landmark the shell may grow later cannot make the order assertion
 * fail for a reason that has nothing to do with this page.
 */
const readRegionOrder = (page: Page) =>
  page
    .locator(
      'section[aria-label="Measured"], section[aria-label="Storage"], section[aria-label="Configuration"]'
    )
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))

/**
 * The page is Footprint, on its own: its `h1` names it (read by text, since it
 * may sit in an `sr-only` wrapper), and no Analytics sub-view strip is drawn.
 */
async function expectFootprintPage(page: Page): Promise<void> {
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Footprint')
  await expect(page.getByRole('tablist', { name: 'Analytics sub-views' })).toHaveCount(0)
}

/** The eight Measured-region tiles, in render order. */
/**
 * An elapsed time the way `format: 'duration'` prints one: `180 ms`, `8.1 s`,
 * `42 s`, `1 min 45 s`, `2 h 05 min` — never a bare count of seconds.
 */
const ELAPSED = /^(\d+ ms|\d+(\.\d)? s|\d+ min( \d{2} s)?|\d+ h( \d{2} min)?)$/

/** A size in byte units (`72 KB`, `1.4 MB`), the way `format: 'bytes'` prints one. */
const BYTE_SIZE = /^\d+(\.\d+)? ?(B|KB|MB|GB)$/

/**
 * The characters on the longest RENDERED line of every explanatory paragraph
 * (a `<p>` of the page body over 80 characters), counted per line box: each
 * character's range is placed, and characters sharing a line top share a line.
 * Read off the layout the browser drew, never computed from a width and a font.
 */
const longestLinePerParagraph = (page: Page) =>
  page.locator('#admin-surface-content p').evaluateAll((paragraphs) =>
    paragraphs
      .filter((paragraph) => (paragraph.textContent ?? '').trim().length > 80)
      .filter((paragraph) => paragraph.getClientRects().length > 0)
      .map((paragraph) => {
        const lines = new Map<number, number>()
        const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node.textContent ?? ''
          for (let index = 0; index < text.length; index += 1) {
            if (text[index] === '\n') continue
            const range = document.createRange()
            range.setStart(node, index)
            range.setEnd(node, index + 1)
            const rect = range.getClientRects()[0]
            if (!rect || rect.width === 0) continue
            const top = Math.round(rect.top)
            lines.set(top, (lines.get(top) ?? 0) + 1)
          }
        }
        return {
          text: (paragraph.textContent ?? '').trim().slice(0, 48),
          lines: lines.size,
          longest: Math.max(0, ...lines.values()),
        }
      })
  )

const MEASURED_TILE_LABELS = [
  'Response grade',
  'Responses graded',
  'Mean response size',
  'Cache hit rate',
  'Cache size',
  'Memory',
  'CPU time',
  'Uptime',
] as const

test.describe('US-ADMIN-CONSOLE-DASHBOARD-FOOTPRINT: the Footprint console page reports what this instance consumed and the levers it runs under', () => {
  test(
    'ADMIN-DASHBOARD-FOOTPRINT-001: the Footprint page renders three labelled regions in the order measured → measured → declared, each closing with the caption that states which kind it is',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an app the console auto-mounts on.
      await startServerWithSchema(buildFootprintApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the Footprint page.
      await page.goto(FOOTPRINT_ADDRESS)

      // THEN: the page names itself inside the persistent shell — Footprint, a
      // page of its own, with no tab strip. The `h1` is read by TEXT rather
      // than by visibility: a 1px `sr-only` clip passes `toBeVisible()`.
      await expectFootprintPage(page)
      await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()

      // AND: the three regions exist as named landmarks, IN ORDER. The order is
      // the page's whole argument — measured figures first, the declared
      // configuration last — so it is asserted as a sequence, not as a set. A
      // Configuration panel that drifted above the measured ones would read as
      // the page certifying a posture rather than reporting a consumption.
      expect(await readRegionOrder(page)).toEqual(['Measured', 'Storage', 'Configuration'])

      // AND: each region closes with the provenance caption that says which kind
      // of figure it holds. The captions are load-bearing prose, not decoration:
      // without the measured/declared distinction stated in words, a page of
      // green-looking panels reads as a badge. Asserted on the distinguishing
      // clause of each rather than on the full paragraph, so a copy edit that
      // keeps the meaning does not fail the spec.
      await expect(page.getByRole('region', { name: 'Measured' })).toContainText(
        'Measured by this process since it started'
      )
      await expect(page.getByRole('region', { name: 'Storage' })).toContainText(
        'Each row names the instrument behind its number'
      )
      await expect(page.getByRole('region', { name: 'Configuration' })).toContainText(
        'Configuration is declared, not measured'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-002: the Measured region renders all eight tiles, and the three process-usage tiles carry real readings rather than the neutral placeholder',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in.
      await startServerWithSchema(buildFootprintApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Footprint page renders.
      await page.goto(FOOTPRINT_ADDRESS)
      const measured = page.getByRole('region', { name: 'Measured' })

      // THEN: every tile is present with its label.
      for (const label of MEASURED_TILE_LABELS) {
        await expect(measured.locator('[data-role="kpi-label"]', { hasText: label })).toBeVisible()
      }

      // AND: the three RUNTIME tiles carry an actual reading. These three are the
      // ones that can never legitimately be unknown — a live process always has a
      // resident size, a CPU total and an uptime — so an em-dash here means the
      // binding broke, not that nothing was measured. That distinction is exactly
      // what makes them the right positive control for the nullable tiles below:
      // `KPI_NEUTRAL_VALUE` is also what a FAILED fetch renders, so without a tile
      // that must show a number, `-004`'s em-dash assertion would pass just as
      // happily against a page whose shared fetch never resolved.
      await expect(tileValue(page, 'Memory')).not.toHaveText('—')
      await expect(tileValue(page, 'Memory')).toHaveText(/^\d+(\.\d+)? ?(B|KB|MB|GB)$/)
      await expect(tileValue(page, 'CPU time')).not.toHaveText('—')
      await expect(tileValue(page, 'Uptime')).not.toHaveText('—')

      // AND: the two counters read as an elapsed TIME ("8.1 s", "1 min 45 s"),
      // never as a raw count of seconds: a process counter read to the
      // millisecond ("6.857") or as "105" makes the operator do the arithmetic.
      await expect(tileValue(page, 'CPU time')).toHaveText(ELAPSED)
      await expect(tileValue(page, 'Uptime')).toHaveText(ELAPSED)

      // AND: no tile leaks a raw failure or an un-rendered value.
      await expect(measured).not.toContainText(/NaN|undefined|\[object Object\]|Failed to load/i)
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-003: the "Response grade" tile renders the LETTER grade — a numeric binding would render the neutral em-dash forever',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // Regression guard for a silent, type-checking edit.
      //
      // `useKpiSystemValue` resolves a `valuePath` binding with `Number(raw)` and
      // maps any non-finite result to `KPI_NEUTRAL_VALUE` ('—'). `currentGrade` is
      // a LETTER, so `Number('A')` is `NaN` and a `valuePath`-bound grade tile
      // shows the em-dash on every render — including when a real grade exists.
      // The surface therefore binds it with `valueTemplate`, which interpolates
      // strings verbatim. Both spellings compile, both type-check, and only this
      // assertion tells them apart.
      //
      // `ECO_INDEX_HEADER` is set explicitly rather than relied on as a default:
      // the grade only exists because the header middleware is grading, and
      // `ECO_INDEX_HEADER` is opt-in (ADR-023).

      // GIVEN: an admin signed in, with the eco-index header middleware grading.
      await startServerWithSchema(buildFootprintApp(), {
        adminBootstrap: ADMIN,
        env: { ECO_INDEX_HEADER: 'on' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens the page. Reaching it has itself produced graded
      // responses, so `graded` is non-zero and a grade exists to be shown.
      await page.goto(FOOTPRINT_ADDRESS)

      // THEN: the grade tile shows one of the A–G letters, NOT the em-dash.
      await expect(tileValue(page, 'Response grade')).toHaveText(/^[A-G]$/)

      // AND: the count beside it agrees that something was graded — so a letter
      // rendered against `graded: 0` (a grade the instance did not measure, which
      // ADR-013 D6 forbids) cannot pass as success either.
      await expect(tileValue(page, 'Responses graded')).not.toHaveText('—')
      await expect(tileValue(page, 'Responses graded')).toHaveText(/^[1-9][\d,]*$/)
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-004: with no cacheable render, "Cache hit rate" shows the neutral em-dash — never a measured 0%',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the cache on, and an admin who signs in and goes straight to the
      // console. Every render of this process is authenticated, so every one is a
      // BYPASS — the cache was never offered a candidate. `hitRate` is `null`.
      await startServerWithSchema(buildFootprintApp(), {
        adminBootstrap: ADMIN,
        env: { ECO_PAGE_CACHE: 'on' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Footprint page renders.
      await page.goto(FOOTPRINT_ADDRESS)

      // THEN: the tile refuses to report a rate. `0%` would be a lie of a
      // specific and expensive kind: it reads as a cache that ran and never hit,
      // sending an operator to raise a budget or widen cacheability when in truth
      // nothing was ever asked of the cache. The em-dash is the honest answer.
      await expect(tileValue(page, 'Cache hit rate')).toHaveText('—')
      await expect(tileValue(page, 'Cache hit rate')).not.toHaveText('0%')

      // POSITIVE CONTROL: the em-dash is also what a failed or denied fetch
      // renders, so the assertion above is only meaningful if the shared envelope
      // actually arrived. `Cache size` reads the same envelope through a
      // non-nullable path, so a number here proves the fetch resolved and the
      // em-dash above is a real `null`, not a dead tile.
      await expect(tileValue(page, 'Cache size')).toHaveText(/^\d+(\.\d+)? ?(B|KB|MB|GB)$/)
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-005: after exactly one anonymous miss and one anonymous hit, "Cache hit rate" renders 50%',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the cache on, and a static page it is eligible to serve.
      await startServerWithSchema(buildFootprintApp(), {
        adminBootstrap: ADMIN,
        env: { ECO_PAGE_CACHE: 'on' },
      })

      // WHEN: two ANONYMOUS renders of that page happen BEFORE any sign-in — the
      // cache only ever serves anonymous requests, so this ordering is what
      // produces one miss then one hit.
      const first = await page.request.get('/about')
      const second = await page.request.get('/about')

      // The `X-Render-Cache` header is the ORACLE: it is what the client actually
      // observed. Pinning it first means a wrong tile below can only be the tile,
      // never the test having mis-arranged its renders.
      expect([first.headers()['x-render-cache'], second.headers()['x-render-cache']]).toEqual([
        'miss',
        'hit',
      ])

      // AND: the admin signs in and opens the Footprint page. The sign-in and the
      // console renders are all authenticated, so they add BYPASSES only — which
      // is what makes 50% the discriminating figure. One hit out of two cacheable
      // renders is 50%; folding the bypasses into the denominator gives 33% or
      // less, and gets less as the console does more work.
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(FOOTPRINT_ADDRESS)

      // THEN: the tile reports the rate over cacheable renders only.
      await expect(tileValue(page, 'Cache hit rate')).toHaveText('50%')
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-006: the Storage table names every consumer AND the instrument that sized it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an app carrying a real table, with a row in
      // it so the relation has something to occupy.
      await startServerWithSchema(buildFootprintApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Alice Anderson' },
      })
      expect([200, 201]).toContain(created.status())

      // WHEN: the Footprint page renders.
      await page.goto(FOOTPRINT_ADDRESS)
      const storage = page.getByRole('table', { name: 'Storage consumers' })
      await expect(storage).toBeVisible()

      // THEN: the four columns are present, `Measured by` among them. That column
      // is the point of the panel (ADR-013 D6 Verification #4): without it a blank
      // size ("nobody sized this") and a zero ("sized, and empty") are the same
      // cell, and a byte count with no stated origin cannot be told apart from a
      // fabricated one.
      for (const header of ['Resource', 'Type', 'Size', 'Measured by']) {
        await expect(storage.getByRole('columnheader', { name: header, exact: true })).toBeVisible()
      }

      // AND: the seeded table appears as a consumer.
      const contactsRow = storage.getByRole('row').filter({ hasText: 'contacts' }).first()
      await expect(contactsRow).toBeVisible()

      // AND: its size reads in byte units — `72 KB` — under a header that does not have
      // to say "(bytes)" to be understood, never the SI count `74K`.
      const contactsSize = contactsRow.locator('td[data-field="bytes"]')
      await expect(contactsSize).toHaveText(BYTE_SIZE)
      await expect(storage).not.toContainText(/\d[KMG]\b/)

      // AND: its Type and Measured-by cells render the HUMAN labels the column's
      // `valueLabels` map defines — not the raw enum values that reach the
      // browser. A row leaking `sqlite_dbstat` or `pg_total_relation_size` at an
      // operator is a real regression: the mapping is what turns a wire value
      // into a citation they can act on.
      await expect(contactsRow).toContainText('Database table')
      await expect(contactsRow).toContainText(
        /PostgreSQL catalog|SQLite dbstat|Storage adapter|Not available/
      )
      await expect(storage).not.toContainText(
        /pg_total_relation_size|sqlite_dbstat|storage_adapter|unavailable/
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-007: the Configuration table lists the eco levers with a provenance that distinguishes an operator-set value from a platform fallback',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in, with ONE lever set explicitly to a non-default
      // value. Setting it to a value the platform would not have chosen is what
      // makes the provenance assertion discriminating: a `Decided by` column that
      // hard-coded "Platform default" would still pass against a lever whose
      // effective value happens to equal the default.
      await startServerWithSchema(buildFootprintApp(), {
        adminBootstrap: ADMIN,
        env: { ECO_PAGE_CACHE_MAX_MB: '8' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Footprint page renders.
      await page.goto(FOOTPRINT_ADDRESS)
      const levers = page.getByRole('table', { name: 'Eco levers' })
      await expect(levers).toBeVisible()

      // THEN: the three columns are present.
      for (const header of ['Setting', 'In force', 'Decided by']) {
        await expect(levers.getByRole('columnheader', { name: header })).toBeVisible()
      }

      // AND: the levers are named by their env var, verbatim — the operator reads
      // this table to know which variable to change, so a prettified label would
      // make it unusable.
      await expect(levers.getByRole('cell', { name: 'ECO_PAGE_CACHE_MAX_MB' })).toBeVisible()
      await expect(levers.getByRole('cell', { name: 'ECO_MODE' })).toBeVisible()

      // AND: the lever this test set carries the value it set, attributed to the
      // operator — not to the platform.
      const explicitRow = levers.getByRole('row').filter({ hasText: 'ECO_PAGE_CACHE_MAX_MB' })
      await expect(explicitRow).toContainText('8')
      await expect(explicitRow).toContainText('You set it')

      // AND: an untouched lever is attributed to the platform. Both directions
      // are asserted because a column that rendered one label for every row would
      // satisfy either half alone.
      await expect(levers.getByRole('row').filter({ hasText: 'ECO_MODE' }).first()).toContainText(
        'Platform default'
      )

      // AND: the provenance column renders human labels, never the raw
      // discriminator that travels on the wire.
      await expect(levers).not.toContainText(/\bexplicit\b|\beco-mode\b/)
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-008: the page closes with an OUTBOUND link to the published RGESN review rather than scoring ecoconception here',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in.
      await startServerWithSchema(buildFootprintApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Footprint page renders.
      await page.goto(FOOTPRINT_ADDRESS)

      // THEN: an outbound link to the published review closes the page. It is a
      // LINK and not a panel on purpose: an RGESN result evaluates a design
      // process and is identical on every install of a given version, so
      // rendering it per instance would imply it was measured HERE.
      const rgesn = page.getByTestId('admin-footprint-rgesn-link')
      await expect(rgesn).toBeVisible()
      await expect(rgesn).toHaveRole('link')
      await expect(rgesn).toHaveAttribute('href', 'https://sovrium.com/en/docs/rgesn-parity')
      await expect(rgesn).toHaveAttribute('target', '_blank')
      // `rel` on a `target="_blank"` outbound link is a security property, not a
      // style: without `noopener` the opened page gets a handle on this console's
      // window via `window.opener`.
      await expect(rgesn).toHaveAttribute('rel', /noopener/)

      // AND: the lead-in says why there is no score here, so the link reads as a
      // deliberate refusal to score rather than as a missing panel.
      await expect(
        page.getByText(/Ecoconception is a design practice, not runtime state/)
      ).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-009: the /_admin/footprint address is the Footprint page itself, answering 200 where it stands, its query kept',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in.
      await startServerWithSchema(buildFootprintApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: someone follows a bookmark to the address — read without
      // following, so a redirect would be what is observed
      const direct = await page.request.get('/_admin/footprint', { maxRedirects: 0 })
      const withQuery = await page.request.get('/_admin/footprint?range=7d', { maxRedirects: 0 })

      // THEN: the address answers itself — no redirect, with or without a query
      expect(direct.status()).toBe(200)
      expect(withQuery.status()).toBe(200)

      // AND: opening it stays there, the query kept, the measured regions drawn
      await page.goto('/_admin/footprint?range=7d')
      await expect(page).toHaveURL('/_admin/footprint?range=7d')
      await expectFootprintPage(page)
      await expect(page.getByRole('region', { name: 'Measured' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-011: the sidebar names Footprint once, in its own row, and the Analytics row leads to the audience alone',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console root.
      await startServerWithSchema(buildFootprintApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the console root renders its sidebar; the Audience and Instance
      // groups are shut there, so the operator opens a row's group before
      // pressing the row
      await page.goto('/_admin')
      const nav = page.getByRole('navigation', { name: 'Console' })

      // THEN: one row names Footprint and leads to its page
      const footprint = nav.getByTestId('data-nav-footprint')
      await expect(footprint).toHaveCount(1)
      await expect(footprint).toHaveAttribute('href', '/_admin/footprint')

      // AND: the Analytics row leads to Analytics, which holds no Footprint half
      const analytics = nav.getByTestId('data-nav-analytics')
      await expect(analytics).toHaveAttribute('href', '/_admin/analytics')
      await revealSidebarRow(page, 'data-nav-analytics')
      await analytics.click()
      await expect(page).toHaveURL('/_admin/analytics')
      await expect(analytics).toHaveAttribute('aria-current', 'page')
      await expect(page.getByRole('tablist', { name: 'Analytics sub-views' })).toHaveCount(0)
      await expect(page.getByRole('region', { name: 'Measured' })).toHaveCount(0)

      // WHEN: the operator follows the Footprint row instead
      await revealSidebarRow(page, 'data-nav-footprint')
      await footprint.click()

      // THEN: Footprint opens at its own address, its row current
      await expect(page).toHaveURL('/_admin/footprint')
      await expect(footprint).toHaveAttribute('aria-current', 'page')
      await expect(analytics).not.toHaveAttribute('aria-current', 'page')
      await expect(page.getByRole('region', { name: 'Measured' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-012: the CPU and uptime tiles read as elapsed times, and a storage size reads in binary units, never as a bare decimal or an SI compact figure',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // The CPU and uptime figures arrive as SECONDS (`runtime.cpuSeconds`,
      // `runtime.uptimeSeconds`). Printed as a `number` they read `8.942` and
      // `169.784` — a reader has to know the unit and do the division. The page
      // binds both with `kpiFormat: { type: 'duration', options: { unit: 's' } }`
      // and the storage `Size` column with `format: 'bytes'` (`compact` would write
      // `74K` — SI thousands of an unnamed unit). The tiles are found by the start of
      // their label, so a relabelling of the tile ("CPU time", "Uptime") does not hide
      // the format under test.

      // GIVEN: an admin signed in to an app carrying a table with one row in it.
      await startServerWithSchema(buildFootprintApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const created = await page.request.post('/api/tables/contacts/records', {
        data: { name: 'Alice Anderson' },
      })
      expect([200, 201]).toContain(created.status())

      // WHEN: the Footprint page renders.
      await page.goto(FOOTPRINT_ADDRESS)
      const measured = page.getByRole('region', { name: 'Measured' })
      const tileStartingWith = (label: RegExp) =>
        measured
          .locator('[data-component="kpi"]')
          .filter({ has: page.locator('[data-role="kpi-label"]', { hasText: label }) })
          .first()
          .locator('[data-role="kpi-value"]')

      // THEN: the CPU and uptime tiles read as one compact elapsed time — `8.9 s`,
      // `2 min 49 s`, `1 h 05 min` — and never as the raw count of seconds.
      const ELAPSED = /^(\d+ ms|\d+([.,]\d)? s|\d+ min( \d{2} s)?|\d+ h( \d{2} min)?)$/
      for (const label of [/^CPU/, /^Uptime/]) {
        const value = tileStartingWith(label)
        await expect(value, `the ${label.source} tile`).toHaveText(ELAPSED)
        await expect(value, `the ${label.source} tile`).not.toHaveText(/^\d+\.\d{2,}$/)
      }

      // AND: the storage row of the seeded table reads its size in binary units
      // — the third cell, found by position so a header relabelling cannot hide it.
      const storage = page.getByRole('table', { name: 'Storage consumers' })
      const contactsRow = storage.getByRole('row').filter({ hasText: 'contacts' }).first()
      await expect(contactsRow).toBeVisible()
      const size = contactsRow.locator('td').nth(2)
      await expect(size).toHaveText(/^\d+([.,]\d+)? ?(B|KB|MB|GB)$/)
      await expect(size).not.toHaveText(/^\d+([.,]\d+)?[KMB]$/)
    }
  )

  // ==========================================================================
  // Footprint is its own page. An old tab address simply opens
  // Analytics: no query-string redirect.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-FOOTPRINT-013: Footprint is a page of its own at /_admin/footprint, a row of the Instance group after Glossary, and the old tab address simply opens Analytics',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console root of an app declaring analytics and
      // one decision, so the Decisions row is drawn
      await startServerWithSchema(buildFootprintAppWithDecision(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin')
      const nav = page.getByRole('navigation', { name: 'Console' })

      // WHEN: the admin follows the Footprint row, opening the Instance group
      // first: on the console root it is shut
      const row = nav.getByTestId('data-nav-footprint')
      await expect(row).toHaveAttribute('href', '/_admin/footprint')
      await revealSidebarRow(page, 'data-nav-footprint')
      await row.click()

      // THEN: the page opens at its own address and marks its row current
      await expect(page).toHaveURL('/_admin/footprint')
      await expect(row).toHaveAttribute('aria-current', 'page')
      await expect(page.getByRole('heading', { level: 1, name: 'Footprint' })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Measured' })).toBeVisible()

      // AND: the row sits straight after Glossary
      const instanceRows = await nav
        .locator('[data-testid^="data-nav-"]')
        .evaluateAll((rows) => rows.map((candidate) => candidate.getAttribute('data-testid')))
      expect(instanceRows[instanceRows.indexOf('data-nav-footprint') - 1]).toBe('data-nav-glossary')

      // WHEN: a bookmark to the old tab is followed
      const old = await page.request.get('/_admin/analytics?tab=footprint', { maxRedirects: 0 })

      // THEN: it opens Analytics where it stands — no redirect — and the page
      // it opens holds no Footprint body
      expect(old.status()).toBe(200)
      await page.goto('/_admin/analytics?tab=footprint')
      await expect(page).toHaveURL('/_admin/analytics?tab=footprint')
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Analytics')
      await expect(page.getByRole('region', { name: 'Measured' })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-014: the grade tile is named Response grade and explains its scale under the value',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in
      await startServerWithSchema(buildFootprintApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Footprint page renders
      await page.goto('/_admin/footprint')

      // THEN: the letter is explained: the tile says what is graded and which end of
      // the scale is the good one
      await expect(
        tile(page, 'Response grade').locator('[data-role="kpi-description"]')
      ).toHaveText('A is lightest, G heaviest, graded from the size of the latest response.')
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-015: each eco setting reads in words with its environment variable as a caption, and its value reads in words too',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in, the AI provider order set by the operator
      await startServerWithSchema(buildFootprintApp(), {
        adminBootstrap: ADMIN,
        env: { ECO_AI_PROVIDER_PRECEDENCE: 'local-first' },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Footprint page renders
      await page.goto('/_admin/footprint')
      const levers = page.getByRole('table', { name: 'Eco levers' })
      await expect(levers.getByRole('columnheader', { name: 'Setting' })).toBeVisible()

      // THEN: the operator reads what the setting does, and keeps the name to change it
      const row = levers.getByRole('row').filter({ hasText: 'AI provider tried first' })
      await expect(row.getByTestId('cell-caption')).toHaveText('ECO_AI_PROVIDER_PRECEDENCE')

      // AND: the value is a phrase, not a token
      await expect(row).toContainText('Local first')
      await expect(row).not.toContainText('local-first')
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-016: no storage row prints a path of the host: a file reads by its name alone',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in to an instance storing its files on local disk
      const directory = join(tmpdir(), 'sovrium-footprint-storage')
      await startServerWithSchema(buildFootprintApp(), {
        adminBootstrap: ADMIN,
        env: { STORAGE_PROVIDER: 'local', STORAGE_LOCAL_DIRECTORY: directory },
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Footprint page and the read behind it are opened
      await page.goto('/_admin/footprint')
      const storage = page.getByRole('table', { name: 'Storage consumers' })
      await expect(storage.getByRole('row').nth(1)).toBeVisible()
      const overview = await page.request.get('/api/admin/footprint/overview')

      // THEN: no resource names a directory of this machine, on the page or on the wire
      const resources = await storage.locator('td[data-field="resource"]').allInnerTexts()
      expect(resources.filter((resource) => /[/\\]/.test(resource))).toEqual([])
      expect(await overview.text()).not.toContain(directory)
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-017: on a wide screen every explanatory paragraph keeps a readable measure, at most about 75 characters on its longest line',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed in, on a wide screen
      await page.setViewportSize({ width: 1600, height: 1000 })
      await startServerWithSchema(buildFootprintApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the Footprint page renders
      await page.goto(FOOTPRINT_ADDRESS)
      await expectFootprintPage(page)
      await expect(page.locator('section[aria-label="Configuration"]')).toBeVisible()
      const paragraphs = await longestLinePerParagraph(page)

      // THEN (control): the ruler found the page's explanations, and at least
      // one wraps, so the measure below is read off real line boxes
      expect(paragraphs.length, JSON.stringify(paragraphs)).toBeGreaterThanOrEqual(4)
      expect(paragraphs.some((paragraph) => paragraph.lines > 1)).toBe(true)

      // THEN: none runs past about 75 characters on a line
      expect(
        paragraphs.filter((paragraph) => paragraph.longest > 75),
        JSON.stringify(paragraphs)
      ).toEqual([])
    }
  )

  test(
    'ADMIN-DASHBOARD-FOOTPRINT-REGRESSION: an operator opens Footprint from the sidebar, reads the measured tiles, sees the cache rate move from nothing-measured to a real rate, and finds every storage row and lever citing its source',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, signOut }) => {
      // Two full server lifecycles (the cold-cache phase, then the reboot that
      // manufactures a measured rate).
      test.setTimeout(120_000)

      // Coverage map — this regression exercises every @spec test in this file:
      //   ADMIN-DASHBOARD-FOOTPRINT-001 (three ordered regions + provenance captions) — regions step
      //   ADMIN-DASHBOARD-FOOTPRINT-002 (eight tiles, runtime tiles carry real readings) — tiles step
      //   ADMIN-DASHBOARD-FOOTPRINT-003 (grade tile renders the LETTER) — tiles step
      //   ADMIN-DASHBOARD-FOOTPRINT-004 (hit rate is the em-dash, never 0%) — cold-cache step
      //   ADMIN-DASHBOARD-FOOTPRINT-005 (hit rate is 50% after one miss + one hit) — measured-cache step
      //   ADMIN-DASHBOARD-FOOTPRINT-006 (storage rows cite their instrument) — storage step
      //   ADMIN-DASHBOARD-FOOTPRINT-007 (levers distinguish operator from platform) — levers step
      //   ADMIN-DASHBOARD-FOOTPRINT-008 (outbound RGESN link, no score claimed here) — rgesn step
      //   ADMIN-DASHBOARD-FOOTPRINT-012 (elapsed times and binary sizes) — units step
      //   ADMIN-DASHBOARD-FOOTPRINT-015 (eco settings read in words, variable as caption) — settings step
      //   ADMIN-DASHBOARD-FOOTPRINT-016 (no storage row prints a host path) — host-path step
      await test.step('GIVEN: an admin signed in, the cache on, one lever set explicitly', async () => {
        await startServerWithSchema(buildFootprintAppWithDecision(), {
          adminBootstrap: ADMIN,
          env: {
            ECO_PAGE_CACHE: 'on',
            ECO_INDEX_HEADER: 'on',
            ECO_PAGE_CACHE_MAX_MB: '8',
            ECO_AI_PROVIDER_PRECEDENCE: 'local-first',
          },
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const created = await page.request.post('/api/tables/contacts/records', {
          data: { name: 'Alice Anderson' },
        })
        expect([200, 201]).toContain(created.status())
      })

      await test.step('ADMIN-DASHBOARD-FOOTPRINT-011 + ADMIN-DASHBOARD-FOOTPRINT-013: the operator reaches Footprint through its own row after Glossary, while Analytics holds no Footprint half', async () => {
        await page.goto('/_admin')
        const nav = page.getByRole('navigation', { name: 'Console' })
        const analytics = nav.getByTestId('data-nav-analytics')
        await revealSidebarRow(page, 'data-nav-analytics')
        await analytics.click()
        await expect(page).toHaveURL('/_admin/analytics')
        await expect(page.getByRole('region', { name: 'Measured' })).toHaveCount(0)
        const row = nav.getByTestId('data-nav-footprint')
        await expect(row).toHaveCount(1)
        const rows = await nav
          .locator('[data-testid^="data-nav-"]')
          .evaluateAll((all) => all.map((candidate) => candidate.getAttribute('data-testid')))
        expect(rows[rows.indexOf('data-nav-footprint') - 1]).toBe('data-nav-glossary')
        // Analytics is an Audience row and Footprint an Instance row: the
        // Instance group is shut on the Analytics page until it is opened
        await revealSidebarRow(page, 'data-nav-footprint')
        await row.click()
        await expect(page).toHaveURL('/_admin/footprint')
        await expect(row).toHaveAttribute('aria-current', 'page')
        await expectFootprintPage(page)
      })

      await test.step('ADMIN-DASHBOARD-FOOTPRINT-009 + ADMIN-DASHBOARD-FOOTPRINT-013: the Footprint address answers itself, and the old tab address opens Analytics', async () => {
        const direct = await page.request.get('/_admin/footprint?range=7d', { maxRedirects: 0 })
        expect(direct.status()).toBe(200)
        const old = await page.request.get('/_admin/analytics?tab=footprint', { maxRedirects: 0 })
        expect(old.status()).toBe(200)
        await page.goto(FOOTPRINT_ADDRESS)
        await expectFootprintPage(page)
      })

      await test.step('ADMIN-DASHBOARD-FOOTPRINT-001: three regions in the measured → declared order, each stating its kind', async () => {
        // The `h1` is read by text: an `sr-only` clip passes `toBeVisible()`.
        await expectFootprintPage(page)
        expect(await readRegionOrder(page)).toEqual(['Measured', 'Storage', 'Configuration'])
        await expect(page.getByRole('region', { name: 'Configuration' })).toContainText(
          'Configuration is declared, not measured'
        )
      })

      await test.step('ADMIN-DASHBOARD-FOOTPRINT-002 + ADMIN-DASHBOARD-FOOTPRINT-003: eight tiles, live runtime readings, and the grade as a LETTER', async () => {
        const measured = page.getByRole('region', { name: 'Measured' })
        for (const label of MEASURED_TILE_LABELS) {
          await expect(
            measured.locator('[data-role="kpi-label"]', { hasText: label })
          ).toBeVisible()
        }
        await expect(tileValue(page, 'Memory')).toHaveText(/^\d+(\.\d+)? ?(B|KB|MB|GB)$/)
        await expect(tileValue(page, 'CPU time')).toHaveText(ELAPSED)
        await expect(tileValue(page, 'Uptime')).toHaveText(ELAPSED)
        // The letter, not the em-dash a `valuePath` binding would render forever.
        await expect(tileValue(page, 'Response grade')).toHaveText(/^[A-G]$/)
        await expect(measured).not.toContainText(/NaN|undefined|Failed to load/i)
      })

      await test.step('ADMIN-DASHBOARD-FOOTPRINT-014: the grade tile is named Response grade and explains its scale under the value', async () => {
        await expect(
          tile(page, 'Response grade').locator('[data-role="kpi-description"]')
        ).toHaveText('A is lightest, G heaviest, graded from the size of the latest response.')
      })

      await test.step('ADMIN-DASHBOARD-FOOTPRINT-004: with only authenticated renders so far, the hit rate is the em-dash, not 0%', async () => {
        // Every render of this process has been authenticated — all bypasses, so
        // no cacheable render has happened yet.
        await expect(tileValue(page, 'Cache hit rate')).toHaveText('—')
        // Positive control: a non-nullable field off the SAME envelope proves the
        // shared fetch resolved, so the em-dash above is a real `null`.
        await expect(tileValue(page, 'Cache size')).toHaveText(/^\d+(\.\d+)? ?(B|KB|MB|GB)$/)
      })

      await test.step('ADMIN-DASHBOARD-FOOTPRINT-006: every storage row names the instrument that sized it', async () => {
        const storage = page.getByRole('table', { name: 'Storage consumers' })
        for (const header of ['Resource', 'Type', 'Size', 'Measured by']) {
          await expect(
            storage.getByRole('columnheader', { name: header, exact: true })
          ).toBeVisible()
        }
        await expect(storage.locator('td[data-field="bytes"]').first()).toHaveText(BYTE_SIZE)
        await expect(storage).toContainText(
          /PostgreSQL catalog|SQLite dbstat|Storage adapter|Not available/
        )
        await expect(storage).not.toContainText(/pg_total_relation_size|sqlite_dbstat/)
      })

      await test.step('ADMIN-DASHBOARD-FOOTPRINT-012: CPU and uptime read as elapsed times, a storage size in binary units', async () => {
        await page.goto(FOOTPRINT_ADDRESS)
        const measured = page.getByRole('region', { name: 'Measured' })
        const ELAPSED = /^(\d+ ms|\d+([.,]\d)? s|\d+ min( \d{2} s)?|\d+ h( \d{2} min)?)$/
        for (const label of [/^CPU/, /^Uptime/]) {
          const value = measured
            .locator('[data-component="kpi"]')
            .filter({ has: page.locator('[data-role="kpi-label"]', { hasText: label }) })
            .first()
            .locator('[data-role="kpi-value"]')
          await expect(value, `the ${label.source} tile`).toHaveText(ELAPSED)
        }
        const storage = page.getByRole('table', { name: 'Storage consumers' })
        const contactsRow = storage.getByRole('row').filter({ hasText: 'contacts' }).first()
        await expect(contactsRow.locator('td').nth(2)).toHaveText(/^\d+([.,]\d+)? ?(B|KB|MB|GB)$/)
      })

      await test.step('ADMIN-DASHBOARD-FOOTPRINT-007: the lever the operator set is attributed to them, an untouched one to the platform', async () => {
        const levers = page.getByRole('table', { name: 'Eco levers' })
        for (const header of ['Setting', 'In force', 'Decided by']) {
          await expect(levers.getByRole('columnheader', { name: header })).toBeVisible()
        }
        const explicitRow = levers.getByRole('row').filter({ hasText: 'ECO_PAGE_CACHE_MAX_MB' })
        await expect(explicitRow).toContainText('8')
        await expect(explicitRow).toContainText('You set it')
        await expect(levers.getByRole('row').filter({ hasText: 'ECO_MODE' }).first()).toContainText(
          'Platform default'
        )
      })

      await test.step('ADMIN-DASHBOARD-FOOTPRINT-015: an eco setting reads in words, its environment variable as a caption, its value as a phrase', async () => {
        const levers = page.getByRole('table', { name: 'Eco levers' })
        const row = levers.getByRole('row').filter({ hasText: 'AI provider tried first' })
        await expect(row.getByTestId('cell-caption')).toHaveText('ECO_AI_PROVIDER_PRECEDENCE')
        await expect(row).toContainText('Local first')
        await expect(row).not.toContainText('local-first')
      })

      await test.step('ADMIN-DASHBOARD-FOOTPRINT-017: on a wide screen no explanatory paragraph runs past about 75 characters a line', async () => {
        const viewport = page.viewportSize()
        await page.setViewportSize({ width: 1600, height: 1000 })
        await page.goto(FOOTPRINT_ADDRESS)
        await expect(page.locator('section[aria-label="Configuration"]')).toBeVisible()
        const paragraphs = await longestLinePerParagraph(page)
        expect(paragraphs.length).toBeGreaterThanOrEqual(4)
        expect(paragraphs.filter((paragraph) => paragraph.longest > 75)).toEqual([])
        if (viewport) await page.setViewportSize(viewport)
      })

      await test.step('ADMIN-DASHBOARD-FOOTPRINT-008: the page closes with the outbound RGESN link and claims no score of its own', async () => {
        const rgesn = page.getByTestId('admin-footprint-rgesn-link')
        await expect(rgesn).toHaveAttribute('href', 'https://sovrium.com/en/docs/rgesn-parity')
        await expect(rgesn).toHaveAttribute('rel', /noopener/)
      })

      // Final phase — a fresh process, because the cache counters are per-process
      // and the phase above deliberately spent this one producing only bypasses.
      await test.step('ADMIN-DASHBOARD-FOOTPRINT-005: after one anonymous miss and one anonymous hit, the rate reads 50%', async () => {
        // The files live on local disk here, so the last step can read the bucket
        // row this boot names; nothing the cache counters read depends on it.
        await startServerWithSchema(buildFootprintApp(), {
          adminBootstrap: ADMIN,
          env: {
            ECO_PAGE_CACHE: 'on',
            STORAGE_PROVIDER: 'local',
            STORAGE_LOCAL_DIRECTORY: LOCAL_STORAGE_DIRECTORY,
          },
        })

        // The session cookie SURVIVES the reboot, and the cache bypasses any
        // request carrying one — so without this sign-out the two renders below
        // are bypasses, not a miss and a hit. This is the one ordering
        // constraint the standalone `-005` gets for free by never signing in.
        await signOut()

        const first = await page.request.get('/about')
        const second = await page.request.get('/about')
        expect([first.headers()['x-render-cache'], second.headers()['x-render-cache']]).toEqual([
          'miss',
          'hit',
        ])

        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(FOOTPRINT_ADDRESS)
        // Bypasses are excluded from the denominator: one hit out of two cacheable
        // renders. Counting the bypasses would give 33% or less.
        await expect(tileValue(page, 'Cache hit rate')).toHaveText('50%')
      })

      await test.step('ADMIN-DASHBOARD-FOOTPRINT-016: no storage row prints a path of the host, on the page or on the wire', async () => {
        await page.goto('/_admin/footprint')
        const storage = page.getByRole('table', { name: 'Storage consumers' })
        await expect(storage.getByRole('row').nth(1)).toBeVisible()
        const resources = await storage.locator('td[data-field="resource"]').allInnerTexts()
        expect(resources.filter((resource) => /[/\\]/.test(resource))).toEqual([])
        const overview = await page.request.get('/api/admin/footprint/overview')
        expect(await overview.text()).not.toContain(LOCAL_STORAGE_DIRECTORY)
      })
    }
  )
})
