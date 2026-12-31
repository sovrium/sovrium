/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard **Changelog** page — the console
 * surface that answers *what has this instance run, and what changed between
 * two of those runs*.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/changelog.md
 * Source: src/admin/config/pages/developers/changelog.ts
 * Endpoint (specified elsewhere): `GET /api/admin/releases` and
 *   `GET /api/admin/releases/:hash`, owned by `specs/admin/releases/ledger.spec.ts`
 *   + US-ADMIN-RELEASES-LEDGER.
 * Authorised by: ADR-022 amendment A6, surface 8.
 *
 * ## SCOPE — the page, never the endpoint
 *
 * This file boots the console's own config and exercises what it DISPLAYS. The
 * ledger's contract — that an unchanged restart writes nothing, that a hash
 * resolves to the newest row carrying it, that a credential never reaches the
 * stored snapshot, that an anonymous caller gets 404 — is the ENDPOINT's subject
 * and is asserted exhaustively next door. Re-asserting any of it here would buy
 * no coverage and cost a boot per assertion, and it would put a platform
 * criterion's only copy inside an app tree: delete `src/admin/` tomorrow and
 * every claim in `specs/admin/releases/` still has to hold.
 *
 * What is left is genuinely this file's, and it is what config alone decides:
 * which of two views a URL opens, which rows carry which markers, which of two
 * mutually exclusive sentences a `visibility.record` gate draws, and whether an
 * address that names no boot reaches the page's own 404 rather than a partial
 * render.
 *
 * ## THE ENDPOINT IS THE ORACLE, NOT A SECOND SOURCE OF TRUTH
 *
 * Every expectation about WHICH boots exist is derived from
 * `/api/admin/releases`, read in the same session. A hardcoded row count rots
 * the moment a fixture changes, and — worse — it cannot tell "the page rendered
 * the wrong rows" from "the page rendered the right rows for a ledger that
 * changed". Addresses are read off the page's own hrefs for the same reason.
 *
 * ## THE OTHER VIEW
 *
 * `?view=current` opens the configuration as booted. Its body is covered in
 * `specs/admin/console/dashboard/developer-docs.spec.ts` (`-021` … `-025`) and in
 * `specs/admin/config/schema.spec.ts` (`-011` … `-014`). `-007` below asserts only the
 * SEAM — that the address reaches that body at all, and that an unknown `?view=` does not
 * strand a reader between the two.
 *
 * ## A CONFIG HASH IS NOT UNIQUE IN A LEDGER
 *
 * The read resolves a hash to the NEWEST row carrying it, which is the documented
 * contract, so nothing below asserts a row COUNT, asserts that two hashes differ, or
 * composes an address out of a hash it did not read off the page.
 *
 * ## NO VISUAL BASELINE
 *
 * No snapshot assertion of any kind. The structural catch here is the grid's accessible
 * name plus its `data-row-id` rows.
 */

import { readFile } from 'node:fs/promises'
import { revealSidebarRow } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { ConfigReflectionResponse } from '@/domain/models/api/admin/config/reflection'
import type { AdminReleasesListResponse } from '@/domain/models/api/admin/releases/ledger'
import type { APIRequestContext, Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Changelog Admin' }
const AUTH = { strategies: [{ type: 'emailAndPassword' }] } as const

/** The console surface under test. */
const SURFACE_PATH = '/_admin/changelog'

/** The read the ledger binds — used only as this file's oracle. */
const LEDGER_ENDPOINT = '/api/admin/releases'

/**
 * The table every fixture below declares, so that a boot which changes only a
 * page can be told apart from one that changes the schema.
 */
const QUOTES = {
  name: 'quotes',
  fields: [
    { name: 'reference', type: 'single-line-text', required: true },
    { name: 'total', type: 'currency', currency: 'EUR' },
  ],
} as const

/** Boot 1 — the baseline. It has no predecessor, so it has no diff to show. */
const baselineApp = {
  name: 'atelier-changelog',
  version: '1.0.0',
  auth: AUTH,
  tables: [QUOTES],
  pages: [{ name: 'Status', path: '/status', components: [] }],
} as const

/**
 * Boot 2 — a SCHEMA change: a second table the engine has to create.
 *
 * This is the boot whose release page renders a non-empty `Tables changed`
 * list, and it is why the fixture set is three boots rather than two.
 */
const tableAddedApp = {
  name: 'atelier-changelog',
  version: '1.1.0',
  auth: AUTH,
  tables: [
    QUOTES,
    {
      name: 'materials',
      fields: [
        { name: 'label', type: 'single-line-text', required: true },
        { name: 'unit_price', type: 'currency', currency: 'EUR' },
      ],
    },
  ],
  pages: [{ name: 'Status', path: '/status', components: [] }],
} as const

/**
 * Boot 3 — a PAGE-only change on the same binary and the same tables.
 *
 * It is the complement of boot 2 and the reason `-004` can assert an
 * alternation rather than a presence: a page is not a table and not an engine
 * upgrade, so this boot's release page must draw BOTH empty sentences while
 * boot 2 draws a real DDL list beside one of them.
 */
const pageOnlyApp = {
  name: 'atelier-changelog',
  version: '1.2.0',
  auth: AUTH,
  tables: [
    QUOTES,
    {
      name: 'materials',
      fields: [
        { name: 'label', type: 'single-line-text', required: true },
        { name: 'unit_price', type: 'currency', currency: 'EUR' },
      ],
    },
  ],
  pages: [
    { name: 'Status', path: '/status', components: [] },
    { name: 'Quotes', path: '/quotes', components: [] },
  ],
} as const

/**
 * How a boot time reads to an English operator on the boot's own page
 * (`-010`): an abbreviated month, a day and a year, then a clock time. Any
 * locale-formatted date and time satisfies it; an ISO stamp satisfies neither
 * half.
 */
// No leading `\b` here or in the ledger's pattern below: in a row's text the
// time follows the config hash with no space between them, and a boundary
// there never matches.
const LOCALE_DATE = /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2}, \d{4}\b/
const LOCALE_TIME = /\b\d{1,2}:\d{2}(\s?[AP]M)?\b/
/**
 * How a boot time reads on the LEDGER (`-010`): the short, day-relative form a
 * feed prints — `Today 06:00`, `Yesterday 23:10`, `Oct 8, 14:02`, and the year
 * only for another year (`Oct 8, 2025, 14:02`). The boot's own page keeps the
 * full date ({@link LOCALE_DATE}). The pattern carries the clock time itself:
 * in a row's text the time runs straight into the next cell (`Today 06:38embedded`),
 * so {@link LOCALE_TIME}'s trailing boundary never matches there.
 */
const LEDGER_BOOT_TIME =
  /(Today|Yesterday) \d{2}:\d{2}|(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}(, \d{4})?, \d{2}:\d{2}/
/** The machine's spelling of an instant, which no boot time on the page may wear. */
const ISO_STAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

/** A day in the past of any run of this suite, at an hour no time zone moves off it. */
const DEV_CLOCK = '2026-10-15T10:00:00Z'

/** Read the ledger the page binds, as this file's oracle. */
const readLedger = async (request: APIRequestContext): Promise<AdminReleasesListResponse> => {
  const response = await request.get(LEDGER_ENDPOINT)
  expect(response.status(), 'the ledger read the page binds').toBe(200)
  return (await response.json()) as AdminReleasesListResponse
}

/** The ledger grid, by its accessible name. */
const ledgerGrid = (page: Page): Locator => page.getByRole('table', { name: 'Boot ledger' })

/** The grid's DATA rows — `[data-row-id]` excludes the island's loading bars. */
const ledgerRows = (page: Page): Locator => ledgerGrid(page).locator('tbody tr[data-row-id]')

/** One cell of a ledger row, by the field its column binds. */
const ledgerCell = (row: Locator, field: string): Locator =>
  row.locator(`td[data-field="${field}"]`)

/**
 * The addresses the ledger's own rows open, newest first, read off the page.
 *
 * Read rather than taken from the endpoint, because a config hash is not unique
 * in a ledger (see the header) and because the console's mount prefix belongs
 * to the shell rather than to this page: each address is the surface path plus
 * the hash the row's own `Config` cell prints — the hash `Open` carries.
 */
const renderedRowAddresses = async (page: Page): Promise<readonly string[]> => {
  // The grid is an island: wait for its first data row before reading the rest
  await expect(ledgerRows(page).first()).toBeVisible()
  const hashes = await ledgerRows(page).locator('td[data-field="configHash"]').allInnerTexts()
  return hashes.map((hash) => `${SURFACE_PATH}/${hash.trim()}`)
}

/**
 * Open one row the way an operator does: its `…` menu, then `Open`.
 *
 * A menu item rather than a row click — a row's click handler fires before the
 * controls in an action column.
 */
const openLedgerRow = async (page: Page, row: Locator): Promise<void> => {
  await row.locator('[data-row-actions-trigger]').click()
  await page.getByRole('menu').getByRole('menuitem', { name: 'Open', exact: true }).click()
}

/** The read `?view=current` binds — used only as this file's oracle for the counts. */
const REFLECTION_ENDPOINT = '/api/admin/config/reflection'

/**
 * A field name declared only deep inside one table definition. It is in the
 * configuration and in its export, and nowhere a bounded page has a reason to
 * print it — so finding it in the page HTML means the whole document was printed.
 */
const DEEP_FIELD = 'lacquer_finish_grade'

/**
 * An app whose families have DIFFERENT counts — two tables, three pages — so a
 * summary that swapped two figures, or printed one figure twice, is told apart
 * from a correct one.
 */
const summaryApp = {
  name: 'atelier-summary',
  version: '1.0.0',
  auth: AUTH,
  tables: [
    QUOTES,
    {
      name: 'finishes',
      fields: [
        { name: 'label', type: 'single-line-text', required: true },
        { name: DEEP_FIELD, type: 'single-line-text' },
      ],
    },
  ],
  pages: [
    { name: 'Status', path: '/status', components: [] },
    { name: 'Quotes', path: '/quotes', components: [] },
    { name: 'Finishes', path: '/finishes', components: [] },
  ],
} as const

/** The families the summary names, with the reflection count each one prints. */
const SUMMARY_FAMILIES = [
  { id: 'tables', label: 'Tables', countField: 'tableCount' },
  { id: 'pages', label: 'Pages', countField: 'pageCount' },
  { id: 'forms', label: 'Forms', countField: 'formCount' },
  { id: 'automations', label: 'Automations', countField: 'automationCount' },
  { id: 'agents', label: 'Agents', countField: 'agentCount' },
  { id: 'buckets', label: 'Buckets', countField: 'bucketCount' },
  { id: 'connections', label: 'Connections', countField: 'connectionCount' },
] as const

/** Read the reflection the current view binds, as this file's oracle. */
const readReflection = async (request: APIRequestContext): Promise<ConfigReflectionResponse> => {
  const response = await request.get(REFLECTION_ENDPOINT)
  expect(response.status(), 'the reflection read the current view binds').toBe(200)
  return (await response.json()) as ConfigReflectionResponse
}

/** Click `Export JSON` and return the text of the file it saved. */
const exportedConfig = async (page: Page): Promise<{ name: string; text: string }> => {
  const download = page.waitForEvent('download')
  await page.getByTestId('config-schema-export').click()
  const file = await download
  const path = await file.path()
  return { name: file.suggestedFilename(), text: await readFile(path, 'utf8') }
}

test.describe('US-ADMIN-CONSOLE-DASHBOARD-CHANGELOG: the boot ledger, and one boot read in full', () => {
  test(
    'ADMIN-DASHBOARD-CHANGELOG-001: the Developers nav carries a Changelog row that opens the ledger and marks itself current',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an auth-enabled app (the console auto-mounts), admin signed in
      await startServerWithSchema(baselineApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the admin opens a DIFFERENT console surface first
      //
      // Starting elsewhere is the point: a row that marks itself current on
      // every page, or on none, is indistinguishable from a correct one when the
      // only page ever visited is its own destination.
      await page.goto('/_admin/api')
      await revealSidebarRow(page, 'developer-nav-changelog')
      const row = page
        .getByRole('navigation', { name: 'Console' })
        .getByTestId('developer-nav-changelog')
      await expect(row).toBeVisible()
      await expect(row).not.toHaveAttribute('aria-current', 'page')

      // WHEN: the row is followed — an href that 404s is a broken row, and only a
      // navigation can tell a broken row from a correct one
      await row.click()

      // THEN: the ledger is what opens, under the surface's own heading
      await expect(page).toHaveURL(SURFACE_PATH)
      await expect(page.getByRole('heading', { name: 'Changelog', level: 1 })).toBeVisible()
      await expect(ledgerGrid(page)).toBeVisible()

      // AND: the row now says where the reader is
      await expect(row).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'ADMIN-DASHBOARD-CHANGELOG-002: the ledger draws one row per recorded boot, newest first, names its engine and the migrations it applied in words, counts its starts beside the title, and marks exactly the newest as current',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: three boots over one database, so "newest first" has something to
      // be wrong about. One boot cannot tell an ordering apart from an accident.
      await startServerWithSchema(baselineApp, { adminBootstrap: ADMIN })
      await startServerWithSchema(tableAddedApp, { adminBootstrap: ADMIN })
      await startServerWithSchema(pageOnlyApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const ledger = await readLedger(request)

      // WHEN: the operator opens the ledger
      await page.goto(SURFACE_PATH)

      const grid = ledgerGrid(page)
      await expect(grid).toBeVisible()
      const rows = ledgerRows(page)

      // THEN: every boot the endpoint holds is DRAWN, one row each. Asserted
      // against the endpoint's own length rather than a literal: the point is
      // that the page renders the ledger it was given, and a fixture that grows
      // must not silently start proving less.
      await expect(rows).toHaveCount(ledger.releases.length)

      // AND: they are in the endpoint's order, which is newest first. Read as
      // row IDENTITIES rather than as text, because the boot times are the same
      // to the minute on a fast boot and a version need not be unique.
      const rowIds = await rows.evaluateAll((trs) =>
        trs.map((tr) => tr.getAttribute('data-row-id'))
      )
      expect(rowIds).toEqual(ledger.releases.map((release) => release.id))

      // AND: each fact a boot is compared on is a COLUMN, in the order a boot is
      // read — so a change of engine or a run of migrations is a break in one
      // column rather than a fact at a different place on every card.
      const headers = (await grid.locator('thead th').allInnerTexts()).map((h) =>
        h.replace('↕', '').trim()
      )
      expect(headers).toEqual([
        '',
        'Version',
        'Booted',
        'Started by',
        'Engine',
        'Engine migrations',
        'Tables changed',
        'Config',
        // The Open column carries no header, like the first: one Open control
        // per row needs no name above it.
        '',
      ])

      // AND: a row prints its own boot — the version its config declared, the
      // hash, and who started it — and a count of zero reads `—`, not `0`. The
      // page-only boot ran the same engine and touched no table, so both of its
      // counts are zero; the baseline applied every engine migration.
      const pageOnly = ledger.releases[0]!
      const newest = rows.first()
      await expect(ledgerCell(newest, 'version')).toHaveText(pageOnly.version ?? '')
      await expect(ledgerCell(newest, 'configHash')).toHaveText(pageOnly.configHash)
      await expect(ledgerCell(newest, 'bootedBy')).not.toBeEmpty()
      await expect(ledgerCell(newest, 'schemaChangeCount')).toHaveText('—')

      // AND: the engine reads as the product and its version, and the engine's
      // own migrations as what they did — `Sovrium 0.39.1`, `43 engine
      // migrations applied` — with nothing printed for a boot that applied
      // none, rather than a bare figure the operator must interpret. The read
      // carries both phrases ready to print beside the figures they read.
      expect(pageOnly.engineLabel).toBe(`Sovrium ${pageOnly.engineVersion}`)
      expect(pageOnly.engineMigrationsLabel).toBeUndefined()
      await expect(ledgerCell(newest, 'engineLabel')).toHaveText(
        `Sovrium ${pageOnly.engineVersion}`
      )
      await expect(ledgerCell(newest, 'engineMigrationsLabel')).toHaveText(/^—?$/)
      const baseline = ledger.releases.at(-1)!
      expect(baseline.engineMigrationCount, 'the baseline applied migrations').toBeGreaterThan(1)
      const appliedPhrase = `${baseline.engineMigrationCount} engine migrations applied`
      expect(baseline.engineMigrationsLabel).toBe(appliedPhrase)
      await expect(ledgerCell(rows.last(), 'engineMigrationsLabel')).toHaveText(appliedPhrase)

      // AND: how many starts the ledger records stands beside the page title,
      // read off the page's own record (`startsLabel` on the reflection read)
      // and counting exactly the rows the ledger answers.
      const startsPhrase = `${ledger.total} starts`
      expect(ledger.total).toBe(ledger.releases.length)
      expect((await readReflection(request)).startsLabel).toBe(startsPhrase)
      await expect(page.locator('main').getByText(startsPhrase, { exact: true })).toBeVisible()

      // AND: no per-row summary is printed on the ledger — it restates the counts, and
      // the release page reads it beside the diff itself.
      for (const release of ledger.releases) {
        if (release.summary) await expect(grid).not.toContainText(release.summary)
      }

      // AND: what a row IS is said once, UNDER the table rather than above it.
      const caption = page.getByText(
        'One row per start whose version or configuration differed from the one before it.'
      )
      await expect(caption).toBeVisible()
      const gridBox = await grid.boundingBox()
      const captionBox = await caption.boundingBox()
      expect(captionBox!.y).toBeGreaterThanOrEqual(gridBox!.y + gridBox!.height - 1)

      // AND: exactly ONE row is marked current, and it is the first.
      //
      // Both halves are the claim. "The first row is marked" passes on a build
      // that marked every row — which is what an ungated value label produces —
      // and "exactly one row is marked" passes on a build that marked an
      // arbitrary one.
      await expect(grid.getByText('current', { exact: true })).toHaveCount(1)
      await expect(rows.first().getByText('current', { exact: true })).toHaveCount(1)
      await expect(rows.nth(1).getByText('current', { exact: true })).toHaveCount(0)

      // WHEN: the operator reads the console in French
      const saved = await page.request.post('/api/auth/update-user', {
        data: { language: 'fr-FR' },
      })
      expect(saved.status()).toBe(200)

      // THEN: the engine keeps its name, and the migrations and the starts read
      // in French, singular and plural alike
      const french = (await (
        await page.request.get(LEDGER_ENDPOINT)
      ).json()) as AdminReleasesListResponse
      const frenchBaseline = french.releases.at(-1)!
      expect(french.releases[0]!.engineLabel).toBe(`Sovrium ${pageOnly.engineVersion}`)
      expect(frenchBaseline.engineMigrationsLabel).toBe(
        `${baseline.engineMigrationCount} migrations moteur appliquées`
      )
      const frenchReflection = (await (
        await page.request.get(REFLECTION_ENDPOINT)
      ).json()) as ConfigReflectionResponse
      expect(frenchReflection.startsLabel).toBe(`${ledger.total} démarrages`)
      await page.goto(SURFACE_PATH)
      await expect(
        page.locator('main').getByText(`${ledger.total} démarrages`, { exact: true })
      ).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-CHANGELOG-003: following a row opens that boot, named in the trail and described by its own rail',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: two boots, so the row being followed is one of several
      await startServerWithSchema(baselineApp, { adminBootstrap: ADMIN })
      await startServerWithSchema(tableAddedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(SURFACE_PATH)

      // WHEN: the operator opens the newest row from its row menu
      const [newestAddress] = await renderedRowAddresses(page)
      expect(newestAddress, 'the ledger drew at least one row to follow').toBeDefined()
      await openLedgerRow(page, ledgerRows(page).first())

      // THEN: the address is the row's own — which is what makes a boot linkable
      // to a colleague, and what gives the back button something to undo
      await expect(page).toHaveURL(newestAddress!)

      // AND: the page names the KIND of thing it is, and the trail names WHICH
      // one. That split is the object-sub-page convention `/tables/:table` and
      // `/decisions/:id` already follow: a screen-reader user gets "what sort of
      // page is this" from the heading and "which one" from the trail.
      await expect(page.getByRole('heading', { name: 'Release', level: 1 })).toBeVisible()
      const leaf = page
        .getByRole('navigation', { name: 'Breadcrumb' })
        .locator('[aria-current="page"]')
      await expect(leaf).toHaveText(newestAddress!.split('/').pop()!)

      // AND: the rail describes the boot rather than the instance. `Config` is
      // the assertion that bites: it is the one field that must differ row to
      // row, so a rail bound to the wrong record — or to no record — shows
      // itself here rather than on `Engine`, which is the same on every row.
      const rail = page.getByTestId('changelog-boot-rail')
      await expect(rail).toBeVisible()
      await expect(rail).toContainText('Booted')
      await expect(rail).toContainText('Started by')
      await expect(rail).toContainText('Engine')
      await expect(rail).toContainText(newestAddress!.split('/').pop()!)

      // AND: the way back to the ledger is on the page. A sub-page reachable only
      // by the browser's back button is a dead end for anyone who arrived by link.
      await expect(page.getByTestId('changelog-back')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-CHANGELOG-004: a boot that changed tables lists the DDL it applied, and one that changed none says so instead of drawing an empty box',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: a baseline, a boot that ADDS a table, and a boot that changes only
      // a page. The third is what makes this an alternation rather than a
      // presence check — an app where every boot touched a table could not tell
      // "lists what was applied" apart from "always lists something".
      await startServerWithSchema(baselineApp, { adminBootstrap: ADMIN })
      await startServerWithSchema(tableAddedApp, { adminBootstrap: ADMIN })
      await startServerWithSchema(pageOnlyApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const ledger = await readLedger(request)

      // The oracle picks the two boots by what they DID, not by their position:
      // the ledger's ordering is asserted by `-002` and using it here would make
      // this test fail for that reason instead of its own.
      const withTables = ledger.releases.find((release) => release.schemaChangeCount > 0)
      const withoutTables = ledger.releases.find(
        (release) => release.schemaChangeCount === 0 && release.engineMigrationCount === 0
      )
      expect(withTables, 'a boot that derived DDL').toBeDefined()
      expect(withoutTables, 'a boot that derived none and applied no migration').toBeDefined()

      // WHEN: the boot that created a table is opened
      await page.goto(`${SURFACE_PATH}/${withTables!.id}`)

      // THEN: the statements are ROWS, naming the table they touched. A count in
      // a sentence would be cheaper and would not let an operator check the
      // engine's work against their own migration.
      const changes = page.getByTestId('changelog-schema-changes')
      await expect(changes).toBeVisible()
      await expect(changes).toContainText('materials')
      // AND: the empty sentence is NOT drawn beside the list. The two are
      // complementary gates over one array, and a build where both render is a
      // page that says "no table changed" above a list of changed tables.
      await expect(page.getByTestId('changelog-schema-changes-empty')).toHaveCount(0)

      // WHEN: the boot that changed only a page is opened
      await page.goto(`${SURFACE_PATH}/${withoutTables!.id}`)

      // THEN: the sentence stands INSTEAD of the list — not beside an empty one.
      // A `list` whose rows resolve to none deletes its own template, so a
      // bordered empty rectangle is what this gate exists to prevent.
      await expect(page.getByTestId('changelog-schema-changes')).toHaveCount(0)
      const emptyChanges = page.getByTestId('changelog-schema-changes-empty')
      await expect(emptyChanges).toBeVisible()
      await expect(emptyChanges).toContainText('No table changed')

      // AND: the engine migrations obey the same alternation on the same page.
      // This boot ran the same binary as the one before it, so it applied none.
      await expect(page.getByTestId('changelog-engine-migrations')).toHaveCount(0)
      await expect(page.getByTestId('changelog-engine-migrations-empty')).toBeVisible()

      // AND: the baseline draws the OTHER side of that second alternation — every
      // migration the database records, which is the honest statement that this
      // is the engine state the ledger starts from. Without this the migrations
      // half of the test would only ever have seen its empty branch.
      const baseline = ledger.releases.find((release) => release.previousConfigHash === null)
      expect(baseline, 'the first recorded boot').toBeDefined()
      await page.goto(`${SURFACE_PATH}/${baseline!.id}`)
      await expect(page.getByTestId('changelog-engine-migrations')).toBeVisible()
      await expect(page.getByTestId('changelog-engine-migrations-empty')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-CHANGELOG-005: the first recorded boot states it has nothing to compare against, and a later boot prints the size of its diff',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: a baseline and a boot after it
      await startServerWithSchema(baselineApp, { adminBootstrap: ADMIN })
      await startServerWithSchema(tableAddedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      const ledger = await readLedger(request)
      const baseline = ledger.releases.find((release) => release.previousConfigHash === null)
      const successor = ledger.releases.find((release) => release.previousConfigHash !== null)
      expect(baseline, 'the first recorded boot').toBeDefined()
      expect(successor, 'a boot with a predecessor').toBeDefined()

      // WHEN: the baseline is opened
      await page.goto(`${SURFACE_PATH}/${baseline!.id}`)

      // THEN: it says WHY there is no diff, in a sentence, rather than printing
      // `+0 −0`. Those are different claims: `+0 −0` says two configurations were
      // compared and found identical, and nothing was compared here at all.
      const baselineNote = page.getByTestId('changelog-diff-baseline')
      await expect(baselineNote).toBeVisible()
      await expect(baselineNote).toContainText('nothing before it to compare against')
      await expect(page.getByTestId('changelog-diff-counts')).toHaveCount(0)

      // WHEN: the boot that followed it is opened
      await page.goto(`${SURFACE_PATH}/${successor!.id}`)

      // THEN: the counts stand where the sentence stood, and the sentence is gone.
      // Both halves: a build that drew the baseline note on every row would pass a
      // counts-only assertion, and one that drew the counts on every row would
      // pass a note-only assertion on the baseline.
      const counts = page.getByTestId('changelog-diff-counts')
      await expect(counts).toBeVisible()
      await expect(counts).toContainText('+')
      await expect(page.getByTestId('changelog-diff-baseline')).toHaveCount(0)

      // AND: the whole diff is offered as a file rather than rendered. The array
      // has no ceiling — tens of thousands of lines is ordinary — so a page that
      // drew it is a page that sometimes does not load, and the export is what
      // hands the operator the lines without that risk.
      await expect(page.getByTestId('changelog-export-diff')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-CHANGELOG-006: an address naming no recorded boot is a 404, not a page drawn around a missing record',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on an instance that HAS a ledger
      await startServerWithSchema(baselineApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // POSITIVE CONTROL, in the same boot: a real address answers 200.
      //
      // Without it the refusal below proves nothing — an unmounted route and a
      // guard both answer 404, and a page that never shipped would pass this test
      // forever. The control is a REAL row read off the ledger rather than a
      // composed one, for the reason the header gives.
      await page.goto(SURFACE_PATH)
      const [realAddress] = await renderedRowAddresses(page)
      expect(realAddress, 'the ledger drew a row to use as the control').toBeDefined()
      const control = await page.goto(realAddress!)
      expect(control?.status(), 'a real boot address').toBe(200)
      await expect(page.getByTestId('changelog-boot-rail')).toBeVisible()

      // WHEN: an address that names no boot is opened — a stale link, a typo, or
      // a hash whose row retention has pruned
      const missing = await page.goto(`${SURFACE_PATH}/deadbeefdead`)

      // THEN: the page refuses. The alternative is worse than an error: the page
      // binds ONE record, so a build that answered 200 would draw the rail, the
      // diff heading and both section labels around empty values — a boot record
      // for a boot that never happened.
      expect(missing?.status()).toBe(404)
      await expect(page.getByTestId('changelog-boot-rail')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-CHANGELOG-007: ?view=current reaches the configuration as booted, and an unrecognised view falls back to the ledger rather than to nothing',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the ledger
      await startServerWithSchema(baselineApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(SURFACE_PATH)

      // WHEN: the operator follows the one link between the two views
      await page.getByTestId('changelog-to-current').click()

      // THEN: the other view is what opens, and the ledger is GONE rather than
      // scrolled past. Both, because the two views share a route and a `h1`: a
      // build whose gates both passed would render the configuration under the
      // timeline and satisfy a presence-only assertion.
      await expect(page).toHaveURL(`${SURFACE_PATH}?view=current`)
      await expect(
        page.getByRole('heading', { name: 'Configuration as booted', level: 2 })
      ).toBeVisible()
      await expect(ledgerGrid(page)).toHaveCount(0)

      // AND: the way back is offered, and it returns to the timeline.
      await page.getByTestId('changelog-back').click()
      await expect(page).toHaveURL(SURFACE_PATH)
      await expect(ledgerGrid(page)).toBeVisible()

      // WHEN: a stale or hand-typed view is opened
      const clamped = await page.goto(`${SURFACE_PATH}?view=bogus`)

      // THEN: the route answers, on the default view. 404 here would break every
      // `?view=` bookmark the day a view id changed, and a page rendering NEITHER
      // view — the other plausible failure — would be a heading over nothing.
      expect(clamped?.status()).toBe(200)
      await expect(ledgerGrid(page)).toBeVisible()
      await expect(page.getByTestId('config-schema-overview')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-CHANGELOG-008: the retired /schema route is gone from the console, and nothing in the sidebar still points at it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin signed into the console
      await startServerWithSchema(baselineApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // POSITIVE CONTROL: the console is mounted and answering in this boot, so the 404
      // below is an unserved route rather than a console that never started. Every
      // surface answers 404 on an instance with no admin session.
      await page.goto(SURFACE_PATH)
      await expect(ledgerGrid(page)).toBeVisible()

      // WHEN: the address `/schema` is opened
      const retired = await page.goto('/_admin/schema')

      // THEN: it is not served, and not redirected either: this route opens on the
      // ledger, which is not what `/schema` names.
      expect(retired?.status()).toBe(404)

      // AND: no row offers it. A dead href in a sidebar is worse than a dead bookmark,
      // because the console itself is what handed it over.
      await page.goto(SURFACE_PATH)
      await expect(page.getByTestId('developer-nav-schema')).toHaveCount(0)
      await expect(page.locator('a[href="/_admin/schema"]')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-CHANGELOG-009: ?view=current summarises the configuration by family and hands the whole of it over as a JSON download, without printing it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: an app declaring two tables and three pages, one table carrying
      // a field name found nowhere but deep in its definition
      await startServerWithSchema(summaryApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Oracle: the counts the reflection publishes, read in the same session.
      // The literal check is the control that the fixture says what it means —
      // two DIFFERENT figures, so a swapped summary cannot pass.
      const reflection = await readReflection(request)
      expect(reflection.tableCount).toBe(2)
      expect(reflection.pageCount).toBe(3)

      // WHEN: the operator opens the configuration as booted
      await page.goto(`${SURFACE_PATH}?view=current`)

      // THEN: the raw-configuration card is a bounded summary — one figure per
      // declared family, each the count the reflection publishes for it
      const summary = page.getByTestId('config-schema-summary')
      await expect(summary).toBeVisible()
      // named for what it holds — figures per family, not the raw document
      await expect(summary.getByText('Declarations by family', { exact: true })).toBeVisible()
      await expect(summary).not.toContainText('Raw configuration')
      for (const family of SUMMARY_FAMILIES) {
        const count = reflection[family.countField]
        if (count === 0) continue
        const row = summary.getByTestId(`config-schema-summary-${family.id}`)
        await expect(row, `the ${family.id} figure`).toContainText(family.label)
        await expect(row, `the ${family.id} figure`).toContainText(String(count))
      }

      // AND: the card offers the whole configuration as a file
      await expect(summary.getByTestId('config-schema-export')).toHaveText('Export JSON')

      // AND: the whole configuration is NOT printed. No code block holds it, and
      // a name that lives only deep inside a table definition is absent from the
      // page HTML — the half that keeps a configuration of several megabytes
      // from becoming a page of several megabytes. The positive control first:
      // the page did render this app's own counts above, and the name IS in the
      // configuration the reflection carries.
      expect(reflection.appJson).toContain(DEEP_FIELD)
      await expect(page.getByTestId('config-schema-overview').locator('pre')).toHaveCount(0)
      expect(await page.content()).not.toContain(DEEP_FIELD)

      // WHEN: the operator exports the configuration
      const exported = await exportedConfig(page)

      // THEN: the file is the configuration as JSON, whole — the app's name at
      // its root and the deep field the page left out
      expect(exported.name).toBe('app-config.json')
      expect(exported.text).toContain('atelier-summary')
      expect(exported.text).toContain(DEEP_FIELD)
      expect(() => JSON.parse(exported.text)).not.toThrow()
    }
  )

  test(
    'ADMIN-DASHBOARD-CHANGELOG-013: the current row reads the version the boot declared, or Not versioned, and never a dash',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an app declaring no version
      const { version: _version, ...unversionedApp } = baselineApp
      await startServerWithSchema(unversionedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens the ledger
      await page.goto(SURFACE_PATH)
      const current = ledgerCell(ledgerRows(page).first(), 'version')

      // THEN: the cell says so in words
      await expect(current).toHaveText('Not versioned')

      // WHEN: the app boots again declaring a version
      await startServerWithSchema({ ...baselineApp, version: '2.4.0' }, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto(SURFACE_PATH)

      // THEN: the current row prints it
      await expect(ledgerCell(ledgerRows(page).first(), 'version')).toHaveText('2.4.0')
    }
  )

  test(
    'ADMIN-DASHBOARD-CHANGELOG-014: a config hash, twelve characters long, reads whole as short-id keeps an id that short, and a copy button copies it without opening a boot',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, context, signIn, request }) => {
      // GIVEN: one recorded boot, whose config hash is twelve characters — the
      // length up to which the short-id format keeps a value whole
      await startServerWithSchema(baselineApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      const { configHash } = (await readLedger(request)).releases[0]!
      expect(configHash).toHaveLength(12)

      // WHEN: the operator opens the ledger
      await page.goto(SURFACE_PATH)
      const cell = ledgerCell(ledgerRows(page).first(), 'configHash')

      // THEN: the cell reads the whole hash, never cut with an ellipsis
      await expect(cell.getByText(configHash, { exact: true })).toBeVisible()
      await expect(cell).not.toContainText('…')

      // WHEN: the operator copies it
      await cell.getByRole('button', { name: 'Copy config hash' }).click()

      // THEN: the clipboard holds the whole hash, and the page stayed on the ledger
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(configHash)
      await expect(page).toHaveURL(SURFACE_PATH)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression)
  // ONE optimised walk verifying the surface holds together — the nine @spec tests
  // above are the exhaustive criteria.
  //
  // The nine specs need between one and three boots each; three boots over one
  // database supply every fact all nine need, so the setup runs once and every
  // step reads it. That is the whole saving: the @spec tests pay 15 boots
  // between them, this pays 3.
  // ==========================================================================
  // ==========================================================================
  // BOOT TIMES READ AS DATES --
  //
  // An operator reads a boot time to answer "was that before or after the incident", so
  // it is written as a date a person reads, and it is an instant of the clock the rest
  // of the instance runs on.

  test(
    'ADMIN-DASHBOARD-CHANGELOG-010: a boot time reads in the operator’s locale — day-relative on the ledger, a full date and time on the boot’s own page — never as an ISO stamp',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: Two recorded boots on an English console
      await startServerWithSchema(baselineApp, { adminBootstrap: ADMIN })
      await startServerWithSchema(tableAddedApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The operator opens the ledger
      await page.goto(SURFACE_PATH)
      const rows = ledgerRows(page)
      await expect(rows).toHaveCount(2)

      // THEN: Each row's boot time reads the way a feed reads a moment to an
      // English reader — "Today 06:00", "Oct 8, 14:02" — and no ISO stamp is
      // anywhere
      for (const row of await rows.all()) {
        await expect(row).toContainText(LEDGER_BOOT_TIME)
      }
      expect(await page.locator('main').innerText()).not.toMatch(ISO_STAMP)

      // WHEN: The operator opens the newest boot
      await openLedgerRow(page, rows.first())
      const rail = page.getByTestId('changelog-boot-rail')
      await expect(rail).toBeVisible()

      // THEN: Its Booted row reads the same way, and nothing on the page is ISO
      await expect(rail).toContainText('Booted')
      await expect(rail).toContainText(LOCALE_DATE)
      await expect(rail).toContainText(LOCALE_TIME)
      expect(await page.locator('main').innerText()).not.toMatch(ISO_STAMP)
    }
  )

  test(
    'ADMIN-DASHBOARD-CHANGELOG-011: under a dev clock, a boot is recorded at the dev clock’s instant, not the wall clock’s',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: An instance booted with its clock pinned to a day in the past
      await startServerWithSchema(baselineApp, {
        adminBootstrap: ADMIN,
        env: { SOVRIUM_DEV_CLOCK: DEV_CLOCK },
        // The clock is read from the server's own environment at boot, so it
        // needs a server process of its own whatever this file's mode becomes
        mode: 'spawn',
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: The ledger is read
      const ledger = await readLedger(request)

      // THEN: The boot was recorded at the pinned instant — the wall clock is
      // always later, since the pinned day is in the past of any run
      expect(ledger.releases).toHaveLength(1)
      expect(Date.parse(ledger.releases[0]!.bootedAt)).toBe(Date.parse(DEV_CLOCK))

      // AND: The page prints that day, not today
      await page.goto(SURFACE_PATH)
      // (day-relative: a day of the current year is printed without its year)
      await expect(ledgerCell(ledgerRows(page).first(), 'bootedAt')).toContainText(/\bOct 15\b/)
    }
  )

  test(
    'ADMIN-DASHBOARD-CHANGELOG-012: the ledger’s search narrows the rows it holds to the boots that match, and says so when none does',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request }) => {
      // GIVEN: three boots, each declaring a different version
      await startServerWithSchema(baselineApp, { adminBootstrap: ADMIN })
      await startServerWithSchema(tableAddedApp, { adminBootstrap: ADMIN })
      await startServerWithSchema(pageOnlyApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      const ledger = await readLedger(request)
      const middle = ledger.releases.find((release) => release.version === '1.1.0')
      expect(middle, 'the boot that declared 1.1.0').toBeDefined()

      await page.goto(SURFACE_PATH)
      await expect(ledgerRows(page)).toHaveCount(ledger.releases.length)

      // AND: the search sits in the control row above the table, beside the
      // link to the configuration as booted
      const search = page.getByRole('searchbox', { name: 'Search versions' })
      await expect(search).toBeVisible()
      await expect(page.getByTestId('changelog-to-current')).toBeVisible()

      // WHEN: the operator searches for one version
      await search.fill('1.1.0')

      // THEN: only that boot's row is left, and it is the boot that declared it
      await expect(ledgerRows(page)).toHaveCount(1)
      await expect(ledgerRows(page).first()).toHaveAttribute('data-row-id', middle!.id)

      // WHEN: the search matches no boot
      await search.fill('no-such-version-9.9.9')

      // THEN: the grid says so in its own sentence, rather than drawing nothing
      await expect(ledgerRows(page)).toHaveCount(0)
      await expect(ledgerGrid(page)).toContainText('No start matches this search.')

      // WHEN: the search is cleared
      await search.fill('')

      // THEN: every boot is back
      await expect(ledgerRows(page)).toHaveCount(ledger.releases.length)
    }
  )

  test(
    'ADMIN-DASHBOARD-CHANGELOG-REGRESSION: an operator traces three boots from the sidebar to one release and back to the configuration',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, request, context }) => {
      await test.step('Setup: three boots over one database, admin signed in', async () => {
        await startServerWithSchema(baselineApp, { adminBootstrap: ADMIN })
        await startServerWithSchema(tableAddedApp, { adminBootstrap: ADMIN })
        await startServerWithSchema(pageOnlyApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
      })

      const ledger = await readLedger(request)

      await test.step('ADMIN-DASHBOARD-CHANGELOG-001: the Developers row opens the ledger and marks itself current', async () => {
        await page.goto('/_admin/api')
        await revealSidebarRow(page, 'developer-nav-changelog')
        const row = page
          .getByRole('navigation', { name: 'Console' })
          .getByTestId('developer-nav-changelog')
        await expect(row).not.toHaveAttribute('aria-current', 'page')
        await row.click()
        await expect(page).toHaveURL(SURFACE_PATH)
        await expect(page.getByRole('heading', { name: 'Changelog', level: 1 })).toBeVisible()
        await expect(row).toHaveAttribute('aria-current', 'page')
      })

      await test.step('ADMIN-DASHBOARD-CHANGELOG-002: every boot is drawn, newest first, with exactly one marked current', async () => {
        const grid = ledgerGrid(page)
        const rows = ledgerRows(page)
        await expect(rows).toHaveCount(ledger.releases.length)

        const rowIds = await rows.evaluateAll((trs) =>
          trs.map((tr) => tr.getAttribute('data-row-id'))
        )
        expect(rowIds).toEqual(ledger.releases.map((release) => release.id))
        await expect(ledgerCell(rows.first(), 'configHash')).toHaveText(
          ledger.releases[0]!.configHash
        )
        await expect(ledgerCell(rows.first(), 'schemaChangeCount')).toHaveText('—')

        await expect(grid.getByText('current', { exact: true })).toHaveCount(1)
        await expect(rows.first().getByText('current', { exact: true })).toHaveCount(1)
      })

      await test.step('ADMIN-DASHBOARD-CHANGELOG-014: the twelve-character config hash reads whole, and its copy button copies it without opening a boot', async () => {
        const cell = ledgerCell(ledgerRows(page).first(), 'configHash')
        const { configHash } = ledger.releases[0]!
        await context.grantPermissions(['clipboard-read', 'clipboard-write'])
        await expect(cell.getByText(configHash, { exact: true })).toBeVisible()
        await expect(cell).not.toContainText('…')
        await cell.getByRole('button', { name: 'Copy config hash' }).click()
        expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(configHash)
        await expect(page).toHaveURL(SURFACE_PATH)
      })

      await test.step('ADMIN-DASHBOARD-CHANGELOG-003: following a row opens that boot, named in the trail and described by its rail', async () => {
        const [newestAddress] = await renderedRowAddresses(page)
        await openLedgerRow(page, ledgerRows(page).first())
        await expect(page).toHaveURL(newestAddress!)
        await expect(page.getByRole('heading', { name: 'Release', level: 1 })).toBeVisible()
        await expect(
          page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')
        ).toHaveText(newestAddress!.split('/').pop()!)
        const rail = page.getByTestId('changelog-boot-rail')
        await expect(rail).toBeVisible()
        await expect(rail).toContainText(newestAddress!.split('/').pop()!)
      })

      await test.step('ADMIN-DASHBOARD-CHANGELOG-004: the DDL and migration lists each alternate with their own empty sentence', async () => {
        const withTables = ledger.releases.find((release) => release.schemaChangeCount > 0)
        const withoutTables = ledger.releases.find(
          (release) => release.schemaChangeCount === 0 && release.engineMigrationCount === 0
        )
        expect(withTables, 'a boot that derived DDL').toBeDefined()
        expect(withoutTables, 'a boot that derived none').toBeDefined()

        await page.goto(`${SURFACE_PATH}/${withTables!.id}`)
        await expect(page.getByTestId('changelog-schema-changes')).toContainText('materials')
        await expect(page.getByTestId('changelog-schema-changes-empty')).toHaveCount(0)

        await page.goto(`${SURFACE_PATH}/${withoutTables!.id}`)
        await expect(page.getByTestId('changelog-schema-changes')).toHaveCount(0)
        await expect(page.getByTestId('changelog-schema-changes-empty')).toBeVisible()
        await expect(page.getByTestId('changelog-engine-migrations-empty')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-CHANGELOG-005: the first boot says it has nothing to compare against, a later one prints its size', async () => {
        const baseline = ledger.releases.find((release) => release.previousConfigHash === null)
        const successor = ledger.releases.find((release) => release.previousConfigHash !== null)
        expect(baseline, 'the first recorded boot').toBeDefined()
        expect(successor, 'a boot with a predecessor').toBeDefined()

        await page.goto(`${SURFACE_PATH}/${baseline!.id}`)
        await expect(page.getByTestId('changelog-diff-baseline')).toBeVisible()
        await expect(page.getByTestId('changelog-diff-counts')).toHaveCount(0)
        // The baseline is also the one boot carrying real engine migrations.
        await expect(page.getByTestId('changelog-engine-migrations')).toBeVisible()

        await page.goto(`${SURFACE_PATH}/${successor!.id}`)
        await expect(page.getByTestId('changelog-diff-counts')).toBeVisible()
        await expect(page.getByTestId('changelog-diff-baseline')).toHaveCount(0)
        await expect(page.getByTestId('changelog-export-diff')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-CHANGELOG-006: an address naming no boot is a 404, against a real one that answers 200', async () => {
        await page.goto(SURFACE_PATH)
        const [realAddress] = await renderedRowAddresses(page)
        const control = await page.goto(realAddress!)
        expect(control?.status(), 'a real boot address').toBe(200)

        const missing = await page.goto(`${SURFACE_PATH}/deadbeefdead`)
        expect(missing?.status()).toBe(404)
        await expect(page.getByTestId('changelog-boot-rail')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-CHANGELOG-007: the two views reach each other, and an unknown view falls back to the ledger', async () => {
        await page.goto(SURFACE_PATH)
        await page.getByTestId('changelog-to-current').click()
        await expect(page).toHaveURL(`${SURFACE_PATH}?view=current`)
        await expect(
          page.getByRole('heading', { name: 'Configuration as booted', level: 2 })
        ).toBeVisible()
        await expect(ledgerGrid(page)).toHaveCount(0)

        await page.getByTestId('changelog-back').click()
        await expect(page).toHaveURL(SURFACE_PATH)
        await expect(ledgerGrid(page)).toBeVisible()

        const clamped = await page.goto(`${SURFACE_PATH}?view=bogus`)
        expect(clamped?.status()).toBe(200)
        await expect(ledgerGrid(page)).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-CHANGELOG-008: the retired /schema route is gone, and no row still points at it', async () => {
        const retired = await page.goto('/_admin/schema')
        expect(retired?.status()).toBe(404)

        await page.goto(SURFACE_PATH)
        await expect(page.getByTestId('developer-nav-schema')).toHaveCount(0)
        await expect(page.locator('a[href="/_admin/schema"]')).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-CHANGELOG-009: the current view summarises the configuration and exports it whole, without printing it', async () => {
        const reflection = await readReflection(request)
        await page.goto(`${SURFACE_PATH}?view=current`)
        const summary = page.getByTestId('config-schema-summary')
        await expect(summary.getByTestId('config-schema-summary-tables')).toContainText(
          String(reflection.tableCount)
        )
        await expect(summary.getByTestId('config-schema-summary-pages')).toContainText(
          String(reflection.pageCount)
        )
        await expect(page.getByTestId('config-schema-overview').locator('pre')).toHaveCount(0)

        // `unit_price` lives only inside the `materials` table of the last boot
        expect(reflection.appJson).toContain('unit_price')
        expect(await page.content()).not.toContain('unit_price')

        const exported = await exportedConfig(page)
        expect(exported.text).toContain('atelier-changelog')
        expect(exported.text).toContain('unit_price')
      })

      await test.step('ADMIN-DASHBOARD-CHANGELOG-010: every boot time on the ledger reads day-relative in the operator’s locale, never an ISO stamp', async () => {
        await page.goto(SURFACE_PATH)
        const rows = ledgerRows(page)
        await expect(rows).toHaveCount(3)
        for (const row of await rows.all()) {
          await expect(row).toContainText(LEDGER_BOOT_TIME)
        }
        expect(await page.locator('main').innerText()).not.toMatch(ISO_STAMP)
      })

      await test.step('ADMIN-DASHBOARD-CHANGELOG-012: the search narrows the ledger to one version, and names an empty result', async () => {
        const search = page.getByRole('searchbox', { name: 'Search versions' })
        await search.fill('1.1.0')
        await expect(ledgerRows(page)).toHaveCount(1)
        await expect(ledgerCell(ledgerRows(page).first(), 'version')).toHaveText('1.1.0')
        await search.fill('no-such-version-9.9.9')
        await expect(ledgerRows(page)).toHaveCount(0)
        await expect(ledgerGrid(page)).toContainText('No start matches this search.')
        await search.fill('')
        await expect(ledgerRows(page)).toHaveCount(3)
      })

      await test.step('ADMIN-DASHBOARD-CHANGELOG-011: under a dev clock, the boot is recorded at the dev clock instant', async () => {
        await startServerWithSchema(baselineApp, {
          adminBootstrap: ADMIN,
          freshDatabase: true,
          env: { SOVRIUM_DEV_CLOCK: DEV_CLOCK },
          mode: 'spawn',
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const ledger = await readLedger(request)
        expect(ledger.releases).toHaveLength(1)
        expect(Date.parse(ledger.releases[0]!.bootedAt)).toBe(Date.parse(DEV_CLOCK))
      })

      await test.step('ADMIN-DASHBOARD-CHANGELOG-013: the current row reads the version the boot declared, or Not versioned, and never a dash', async () => {
        const { version: _version, ...unversionedApp } = baselineApp
        await startServerWithSchema(unversionedApp, { adminBootstrap: ADMIN, freshDatabase: true })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.goto(SURFACE_PATH)
        await expect(ledgerCell(ledgerRows(page).first(), 'version')).toHaveText('Not versioned')
        await startServerWithSchema({ ...baselineApp, version: '2.4.0' }, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        // Wait for the second boot's row rather than read whichever row is first:
        // under load the page could be read while the ledger still held one boot.
        // The ledger the page binds must hold both boots, newest first …
        await expect
          .poll(async () => (await readLedger(request)).releases.map((boot) => boot.version), {
            timeout: 60_000,
          })
          .toEqual(['2.4.0', null])
        // … and the page draws both before its current row is read.
        await expect(async () => {
          await page.goto(SURFACE_PATH)
          await expect(ledgerRows(page)).toHaveCount(2)
        }).toPass({ timeout: 60_000 })
        await expect(ledgerCell(ledgerRows(page).first(), 'version')).toHaveText('2.4.0')
      })
    }
  )
})
