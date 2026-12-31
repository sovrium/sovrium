/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the `/_admin/decisions` console surface.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/decisions-register.md
 * Source: src/admin/config/pages/decisions.ts
 *
 * Validates: US-ADMIN-CONSOLE-DASHBOARD-DECISIONS-REGISTER
 *
 * ─── WHAT THIS FILE IS, AND WHAT IT IS NOT ─────────────────────────────────
 *
 * The PLATFORM half of this feature is covered elsewhere and stays there:
 * `app.decisions[]` and its six lineage refusals are unit-tested beside the
 * schema, and `GET /api/admin/decisions` has its own user story and spec IDs
 * (`ADMIN-DECISIONS-CATALOG-001..010`). Nothing below re-asserts either — a
 * business app's own spec is never the sole coverage of a platform capability.
 *
 * What IS this file's subject is the CONFIG in `src/admin/config/pages/decisions.ts`
 * — what the console draws over that endpoint. Every assertion here would still
 * be meaningful if the endpoint never changed again: which columns the register
 * publishes and in what order, that status is drawn as weight rather than as a
 * box, that narrowing happens in the browser rather than at the server, that a
 * lineage value is a link that round-trips, and that a document naming no record
 * still tells the reader where they are and how to leave.
 */

import { clickRowAction } from '@/specs/admin/_row-actions'
import {
  contentColumnOverflow,
  elementTop as topOf,
  scrollGridBy,
  waitForOverflowingGrid,
} from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { Locator, Page, Response } from '@playwright/test'

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Decisions Admin' }

/** A lower-case value every record rail carries: the transform control for the status row. */
const LOWER_CASE_RAIL_VALUE = 'app.ts › decisions[]'

/** The ink a quiet status word is drawn in. */
const MUTED_INK = ['--color-muted-foreground', '--muted-foreground'] as const

/** The ink kept for damage — a loud status word. */
const DESTRUCTIVE_INK = ['--color-destructive', '--destructive'] as const

/** One row per status the fixture register holds, with the word it reads as. */
const STATUS_WORDS = [
  ['ADR-001', 'Accepted'],
  ['ADR-005', 'Proposed'],
  ['ADR-002', 'Superseded'],
] as const

/** The Status cell of one register row (the third column). */
const statusCellOf = (page: Page, id: string): Locator => registerRow(page, id).locator('td').nth(2)

/** The badge inside that cell — the innermost element carrying the word. */
const statusBadgeOf = (page: Page, id: string, word: string): Locator =>
  statusCellOf(page, id).locator('span').filter({ hasText: word }).last()

/** The computed colour of a badge's status dot, drawn as its `::before`. */
const dotColourOf = (badge: Locator): Promise<string> =>
  badge.evaluate((element) => globalThis.getComputedStyle(element, '::before').backgroundColor)

/**
 * A register with one of everything the surface renders differently.
 *
 * Six records, chosen so that no assertion below needs a second fixture:
 *
 * - **three `accepted`**, which is the resting state and takes no treatment —
 *   they are the CONTROL for the two that do;
 * - **one `superseded` and one `accepted` that replaced it** (`ADR-002` ↔
 *   `ADR-007`), authored from both ends because the decode refuses a one-sided
 *   link — this is the pair every lineage assertion reads;
 * - **two `proposed`**, the weighted state;
 * - **a multi-entry `deciders`** (`ADR-009`, three names) and a **multi-entry
 *   `touches`** (`ADR-004`, two entries), because both are arrays that print
 *   comma-joined and a single entry is structurally indistinguishable from a
 *   joined string until something renders two.
 *
 * The declared ORDER is deliberately not chronological — `ADR-009` is the newest
 * and sits last, `ADR-004` predates `ADR-005` — because the endpoint returns the
 * declared order and this surface does not re-sort it. A register that happened
 * to be in date order would make `-002` pass whether or not that held.
 */
const decisionsApp = {
  name: 'admin-dashboard-decisions-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  decisions: [
    {
      id: 'ADR-001',
      title: 'Email and password before any social provider',
      status: 'accepted',
      date: '2026-01-14',
      deciders: ['Léa Fontaine'],
      touches: ['auth'],
      context:
        'The first operators were internal and had no corporate identity provider to sign in against.',
      decision:
        'Ship email and password, and add a social provider only when a customer asks for one by name.',
      consequences:
        'Sign-in works on day one; anyone federating later pays a migration of existing accounts.',
    },
    {
      id: 'ADR-002',
      title: 'SQLite for the shared instance',
      status: 'superseded',
      date: '2026-02-03',
      deciders: ['Léa Fontaine', 'Basile Roussel'],
      touches: ['engine › DATABASE_URL'],
      context:
        'The shared instance served three internal teams and nobody wanted to operate a database.',
      decision: 'Leave DATABASE_URL unset and run on the embedded SQLite file.',
      consequences: 'Zero operations, at the price of one writer: a second concurrent write waits.',
      supersededBy: 'ADR-007',
    },
    {
      id: 'ADR-004',
      title: 'Quote numbers are allocated at send, never at draft',
      status: 'accepted',
      date: '2026-03-20',
      deciders: ['Basile Roussel'],
      touches: ['tables › quotes', 'tables › invoices'],
      context:
        'Abandoned drafts were burning quote numbers, and the accountant reads a gap as a lost document.',
      decision: 'Allocate the number in the send automation rather than on insert.',
      consequences: 'The sequence is contiguous; a draft has no number to quote over the phone.',
    },
    {
      id: 'ADR-005',
      title: 'Retry a failed webhook three times, then stop',
      status: 'proposed',
      date: '2026-04-02',
      deciders: ['Léa Fontaine'],
      touches: ['automations'],
      context:
        'A partner endpoint was down for an afternoon and the queue retried it for two days.',
      decision:
        'Cap delivery at three attempts with backoff, and surface the failure in the run history.',
      consequences:
        'A transient outage still delivers; a long one needs an operator, which is the honest state.',
    },
    {
      id: 'ADR-007',
      title: 'Postgres for the shared instance',
      status: 'accepted',
      date: '2026-05-11',
      deciders: ['Basile Roussel'],
      touches: ['engine › DATABASE_URL'],
      context: 'The SQLite write lock was hit daily once the third team started importing.',
      decision: 'Point DATABASE_URL at a managed Postgres and keep SQLite for local development.',
      consequences: 'Concurrent writes stop queueing; the instance now has a database to operate.',
      supersedes: 'ADR-002',
    },
    {
      id: 'ADR-009',
      title: 'Exports expire after thirty days',
      status: 'proposed',
      date: '2026-06-01',
      deciders: ['Léa Fontaine', 'Basile Roussel', 'Amina Berthier'],
      touches: ['buckets › exports'],
      context:
        'Generated exports accumulated with no owner and no expiry, and several held personal data.',
      decision:
        'Expire an export thirty days after it is generated, and regenerate rather than archive.',
      consequences:
        'The bucket stops growing without bound; a reader who kept a link loses it after a month.',
    },
  ],
} as const

/**
 * The same console on an app that declares NO register.
 *
 * Decisions exists only where the app declares a `decisions[]` register: on
 * this app the page is not registered at all, so its address answers the same
 * 404 as one nobody declared, and the sidebar offers no Decisions row.
 */
const registerlessApp = {
  name: 'admin-dashboard-decisions-empty-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

/**
 * Twenty-eight subjects, for the ONE spec whose subject is geometry.
 *
 * The fill chain cannot be measured on a grid short enough to fit: with nothing
 * to scroll, "the content column does not scroll" and "the header did not move"
 * are both satisfied by a surface with no fill chain at all. Twenty-eight rows
 * reliably overflow the console's grid box.
 *
 * Only the TITLES are load-bearing here — they are what the grid paints — so
 * they are twenty-eight distinct decisions an application really would record.
 * The prose parts are not read by `-009` and are shaped uniformly on purpose:
 * inventing twenty-eight Nygard bodies nothing asserts would be volume, not
 * coverage.
 */
const TALL_SUBJECTS: readonly (readonly [string, string])[] = [
  ['Postgres for the shared instance', 'engine › DATABASE_URL'],
  ['One bucket per tenant, never one per document type', 'buckets'],
  ['Soft delete on records, hard delete on exports', 'tables'],
  ['Invoices are immutable once sent', 'tables › invoices'],
  ['The margin column is hidden from the workshop role', 'tables › quotes'],
  ['Roles are admin, member and viewer, and no more', 'auth › roles'],
  ['Sessions last thirty days on desktop', 'auth'],
  ['Webhooks carry a signature, never a shared secret in the body', 'automations'],
  ['The nightly export runs at 03:00 Europe/Paris', 'automations'],
  ['Attachments over 25 MB are refused at upload', 'buckets'],
  ['Search indexes titles only, never bodies', 'tables'],
  ['The public site is a separate app, not a page tree', 'pages'],
  ['French is the default locale and English the fallback', 'languages'],
  ['Every list is paginated at fifty', 'pages'],
  ['The API is versioned by path, not by header', 'api'],
  ['Rate limits are per key, never per IP', 'api'],
  ['The AI summary is opt-in per table', 'agents'],
  ['Conversations are retained for ninety days', 'agents'],
  ['Analytics are aggregated nightly, never live', 'analytics'],
  ['No third-party analytics script on any page', 'analytics'],
  ['Emails send from one domain, with one sender', 'email'],
  ['Passwords are never logged, not even truncated', 'auth'],
  ['Backups are restored monthly, not merely taken', 'engine'],
  ['Migrations are forward-only', 'engine'],
  ['The staging instance uses seeded data, never a production copy', 'engine'],
  ['Connections are revoked on role change', 'connections'],
  ['Forms accept a file only from an authenticated visitor', 'forms'],
  ['The changelog is generated from commits, never written by hand', 'pages'],
]

/** The tall register: twenty-eight accepted records, dated in declared order. */
const tallDecisionsApp = {
  name: 'admin-dashboard-decisions-tall-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  decisions: TALL_SUBJECTS.map(([title, touches], index) => ({
    id: `ADR-${String(index + 1).padStart(3, '0')}`,
    title,
    // `as const` on the LITERAL, not on the app object: the object is already
    // `as const`, but a `.map()` widens its element type to `string` and the
    // schema's `status` is a closed set of three.
    status: 'accepted' as const,
    date: `2026-01-${String((index % 28) + 1).padStart(2, '0')}`,
    deciders: ['Basile Roussel'],
    touches: [touches],
    context: 'The choice was open and two teams had answered it differently.',
    decision: title,
    consequences: 'The register now carries one answer rather than two conventions.',
  })),
} as const

/**
 * The console's content column.
 *
 * Every heading assertion below is scoped to it, and that is not tidiness. The
 * sidebar publishes its three section labels as `h2` — System, Application,
 * Developers — so a page-wide `getByRole('heading', { level: 2 })` resolves to
 * FOUR elements on a document and to three on a page with no record at all. An
 * unscoped count would read "3" as "the record rendered" and "4" as a strict-mode
 * violation, which is how a heading-outline claim silently stops being one.
 */
const content = (page: Page): Locator => page.locator('#admin-surface-content')

/** The register grid, by its accessible name. */
const register = (page: Page): Locator => page.getByRole('table', { name: 'Decision register' })

/** The grid's DATA rows — `[data-row-id]` excludes the island's loading bars. */
const registerRows = (page: Page): Locator => page.locator('tbody tr[data-row-id]')

/**
 * ONE row, by the record it carries.
 *
 * Addressed through `data-row-id` — which the island sets from the record's own
 * `id` — rather than through `filter({ hasText })`. A text filter is wrong here
 * in a way that is specific to this grid: the `Superseded by` column PRINTS an
 * id, so `hasText: 'ADR-007'` matches both the ADR-007 row and the ADR-002 row
 * that names it.
 */
const registerRow = (page: Page, id: string): Locator =>
  page.locator(`tbody tr[data-row-id="${id}"]`)

/** The columns the register declares, in the order `decisions.ts` states them. */
const REGISTER_COLUMNS = [
  'ID',
  'Title',
  'Status',
  'Date',
  'Touches',
  'Superseded by',
  'Actions',
] as const

/**
 * The seven columns the register publishes, as an ORDERED sequence.
 *
 * Read off each header's ACCESSIBLE NAME rather than its text content. That is
 * what every other console grid spec does — `footprint.spec.ts` and
 * `automations-runs.spec.ts` both reach their headers through
 * `getByRole('columnheader', { name })` — and it is the only reading the grid
 * is built to support. A sortable column's header contains a sort control
 * holding a glyph: `↕` at rest, `↑`/`↓` once sorted. That glyph is
 * `aria-hidden` BY DESIGN — `body-header.tsx` deliberately contributes no name
 * from the control, so that a column header stays named exactly after its
 * column — so `Date` is the accessible name where `Date↕` is the text.
 *
 * Reading the text would make this criterion answer to the AFFORDANCE rather than to
 * the column. The name is the thing the criterion is about; the glyph beside it is not
 * this surface's subject.
 *
 * Positional rather than a set, because order is load-bearing: a set assertion
 * lets the register permute into a shape where the id is no longer the first
 * thing read. The count is asserted beside it so that an eighth column cannot
 * hide past the end of the list.
 */
const expectRegisterColumns = async (page: Page): Promise<void> => {
  const headers = register(page).getByRole('columnheader')
  await expect(headers).toHaveCount(REGISTER_COLUMNS.length)
  for (const [index, name] of REGISTER_COLUMNS.entries()) {
    // `ignoreCase: false` keeps the strictness the text assertion had: `ID` is
    // the column's name, and `Id` would be a different reading of it.
    await expect(headers.nth(index)).toHaveAccessibleName(name, { ignoreCase: false })
  }
}

/** One register column header, by its accessible name (the sort glyph is `aria-hidden`). */
const columnHeader = (page: Page, name: string): Locator =>
  register(page).getByRole('columnheader', { name, exact: true })

/** The Status cell of every register row, in rendered order (Status is the third column). */
const statusColumn = (page: Page): Locator => registerRows(page).locator('td:nth-child(3)')

/** The document's record rail — an `<aside>`, so `complementary` by role. */
const recordRail = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'Decision record' })

/** The trail's last crumb, which is what an operator actually reads as the page's name. */
const breadcrumbLeaf = (page: Page): Locator =>
  page.getByRole('navigation', { name: 'Breadcrumb' }).locator('[aria-current="page"]')

// ============================================================================
// THE REGISTER — `/_admin/decisions`
// ============================================================================

test.describe('US-ADMIN-CONSOLE-DASHBOARD-DECISIONS-REGISTER: the Decisions console surface', () => {
  test(
    'ADMIN-DASHBOARD-DECISIONS-001: the register renders in the shell and names itself once',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an operator on an app that declares a register
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the surface is opened
      await page.goto('/_admin/decisions')

      // THEN: it stays put — there is no first-object redirect here, because a
      // register is a list an operator scans rather than a set of objects one of
      // which is "first".
      await expect(page).toHaveURL('/_admin/decisions')

      // AND: exactly ONE `h1`, and it names the SURFACE.
      //
      // The count is the load-bearing half. The `h1` lives in an `sr-only`
      // wrapper — a 1px clip, not `display: none`, so it stays in the
      // accessibility tree and `toBeVisible()` returns true for it. A visibility
      // assertion would therefore pass whether the heading were drawn, clipped,
      // or clipped to nothing. It is read by TEXT, and what an operator can
      // actually SEE is read off the trail's leaf.
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Decisions')
      await expect(breadcrumbLeaf(page)).toHaveText('Decisions')
      // AND: the tab names the HOST app and then the page — `$app.label`, the
      // operator's own name, never the engine's — so two consoles open side by
      // side can be told apart
      await expect(page).toHaveTitle('Admin Dashboard Decisions App — Decisions')
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-002: the grid publishes one row per declared decision, in the declared order, under seven columns',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: six declared decisions
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the register loads
      await page.goto('/_admin/decisions')
      await expect(register(page)).toBeVisible()

      // THEN: every record is a row. The count is asserted rather than the
      // presence of one id, because a projection that dropped the records with
      // no lineage — the easiest way to write this endpoint's consumer wrongly —
      // would still show the pair.
      await expect(registerRows(page)).toHaveCount(6)

      // AND: the columns are the seven this surface declares, in order — read by
      // ACCESSIBLE NAME, and asserted as a SEQUENCE rather than as a set. See
      // `expectRegisterColumns`.
      await expectRegisterColumns(page)

      // AND: the rows are in the order `app.ts` states them, which is NOT date
      // order in this fixture. The endpoint returns the declared order by design
      // — "ordering is a reading choice and belongs to the surface that makes
      // it" — and this surface deliberately makes no such choice, because the
      // table schema has no `defaultSort`. A register that silently re-sorted
      // would be telling the operator a fact about nothing.
      await expect(registerRows(page).locator('td').first()).toHaveText('ADR-001')
      await expect(registerRows(page).nth(5).locator('td').first()).toHaveText('ADR-009')
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-003: status is a quiet badge — its word in muted ink beside a dot that tells the three statuses apart',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a register holding all three statuses
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the register loads
      await page.goto('/_admin/decisions')
      await expect(register(page)).toBeVisible()

      // THEN: each status renders its own word rather than the raw enum value
      for (const [id, word] of STATUS_WORDS) {
        await expect(statusCellOf(page, id)).toHaveText(word)
      }

      // AND: every word is QUIET — muted ink, never the destructive ink. No
      // status of a decision is a failure: the loud badge is kept for what
      // broke (a failed run, an expired token), so a register drawn loud would
      // spend the one signal the console keeps for damage.
      for (const [id, word] of STATUS_WORDS) {
        const badge = statusBadgeOf(page, id, word)
        await expectTokenBound(badge, 'color', MUTED_INK)
        await expectTokenNotBound(badge, 'color', DESTRUCTIVE_INK)
      }

      // AND: the statuses are told apart by their DOT, each its own colour —
      // accepted, proposed and superseded are three readings, not one. Read as
      // a set of three, so a rule painting every dot alike cannot pass.
      const dots = await Promise.all(
        STATUS_WORDS.map(([id, word]) => dotColourOf(statusBadgeOf(page, id, word)))
      )
      expect(dots.every((colour) => colour !== '' && colour !== 'rgba(0, 0, 0, 0)')).toBe(true)
      expect(new Set(dots).size).toBe(3)
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-004: search narrows the register IN THE BROWSER, over a response that still carries every row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a register worth searching
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // Capture the BODIES, not merely the urls.
      //
      // The island sends `?q=` unconditionally — it cannot know in advance
      // whether an endpoint searches — so the url alone says nothing about where
      // the narrowing happened. What decides it is the tri-state contract: the
      // endpoint ignores the term, returns the register whole, and emits no
      // `appliedQuery`, which is the signal that tells the grid to filter in
      // memory. That is a claim about the RESPONSE, so the response is what is
      // read here.
      const bodies: Response[] = []
      page.on('response', (response) => {
        if (response.url().includes('/api/admin/decisions')) bodies.push(response)
      })

      await page.goto('/_admin/decisions')
      await expect(registerRows(page)).toHaveCount(6)

      // WHEN: the operator searches for a word that appears in exactly one title.
      // The box is the page's own `search-input`, in the control row above the
      // grid, publishing `q` on the channel the grid subscribes to — so it is
      // addressed by its accessible name, not reached through the grid.
      const search = page.getByRole('searchbox', { name: 'Search decisions' })
      await expect(search).toBeVisible()
      await search.fill('Postgres')

      // THEN: the register narrows to the one record
      await expect(registerRows(page)).toHaveCount(1)
      await expect(registerRows(page).first()).toContainText('ADR-007')

      // AND: the server never narrowed anything. The read carrying the term came
      // back with ALL SIX records and no `appliedQuery`, so the six-to-one step
      // happened in the browser — which is the only reason this surface may
      // offer search at all. The two conditions that make a paginated grid lie
      // about its own search are both absent here: the register is bounded by
      // the config so the grid holds every row, and the fields an operator
      // searches by are all rendered columns so the in-memory filter can match
      // them.
      await expect
        .poll(() => bodies.filter((b) => b.url().includes('q=Postgres')).length, {
          message: 'the grid never re-read with the search term, so this assertion has no subject',
        })
        .toBeGreaterThan(0)
      const searched = (await bodies
        .filter((b) => b.url().includes('q=Postgres'))
        .at(-1)
        ?.json()) as Record<string, unknown> | undefined
      expect(searched?.['decisions'] as unknown[]).toHaveLength(6)
      expect(searched).not.toHaveProperty('appliedQuery')

      // AND: clearing restores every row — the control that separates "filtered"
      // from "lost the rows".
      await search.fill('')
      await expect(registerRows(page)).toHaveCount(6)
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-005: each of the six field columns sorts from its header and the Actions column does not, and sorting by Status really reorders the register',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the register, in the declared order (ADR-001 … ADR-009)
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/decisions')
      await expect(registerRows(page)).toHaveCount(6)

      // THEN: the six FIELD columns declare themselves sortable (`aria-sort`),
      // and the Actions column — which binds no field — declares nothing. The
      // two-sided half matters: a header that dropped its sort and one that
      // promised an ordering over an action cluster are both defects.
      for (const name of ['ID', 'Title', 'Status', 'Date', 'Touches', 'Superseded by']) {
        await expect(columnHeader(page, name)).toHaveAttribute('aria-sort', 'none')
      }
      await expect(columnHeader(page, 'Actions')).not.toHaveAttribute('aria-sort', /.*/)

      // WHEN: the operator sorts by Status from its header.
      //
      // The register carries no Filter/Sort overlay pair: the console composes its
      // controls on the page, and a system source has no filter-bar to compose. Sorting
      // stays where every grid keeps it — on the column header — and it is the honest
      // substitute for an `all · accepted · proposed · superseded` chip row: the
      // statuses gather into runs a reader scans, over rows the grid holds in full
      // because the register is config-bounded and the endpoint never pages.
      await columnHeader(page, 'Status').click()

      // THEN: the header says so, and the rows really moved — grouped by status
      // in ascending order. The fixture's declared order interleaves the
      // statuses (ADR-002, the only `superseded`, is SECOND), so a grid that
      // merely flipped `aria-sort` without reordering fails the sequence.
      await expect(columnHeader(page, 'Status')).toHaveAttribute('aria-sort', 'ascending')
      await expect(statusColumn(page)).toHaveText([
        'Accepted',
        'Accepted',
        'Accepted',
        'Proposed',
        'Proposed',
        'Superseded',
      ])
      await expect(registerRows(page).last()).toContainText('ADR-002')

      // AND: a second click reverses it — the superseded record leads.
      await columnHeader(page, 'Status').click()
      await expect(columnHeader(page, 'Status')).toHaveAttribute('aria-sort', 'descending')
      await expect(registerRows(page).first()).toContainText('ADR-002')

      // AND: every row survived both sorts — the control that separates
      // "reordered" from "lost the rows".
      await expect(registerRows(page)).toHaveCount(6)
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-006: the surface says where the register lives, where an edit control would stand',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the register
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: it loads
      await page.goto('/_admin/decisions')
      await expect(register(page)).toBeVisible()

      // THEN: one visible sentence names the file. "Read-only" alone answers the
      // wrong question — an operator who cannot edit here needs to know WHERE the
      // record is instead, and the answer is their own config file.
      await expect(
        page.getByText('Declared in your config file. Change it there and redeploy.')
      ).toBeVisible()

      // AND: nothing offers to change a decision. ADR-022 amendment A6 authorises
      // this surface as INTROSPECTION: reading the running configuration is
      // observability, mutating it is authoring, and there is no second address
      // to author against.
      await expect(page.getByRole('button', { name: /^(Edit|Delete|New decision)$/ })).toHaveCount(
        0
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-007: an app that declares no register has no Decisions destination — the page answers 404 and the sidebar offers no Decisions row',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an app with no `decisions[]` at all
      await startServerWithSchema(registerlessApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the register's address is opened anyway
      const response = await page.goto('/_admin/decisions')

      // THEN: it answers exactly what an undeclared address answers. A register
      // the app does not keep is absent, never an empty page
      expect(response?.status()).toBe(404)
      expect((await page.request.get('/_admin/no-such-destination')).status()).toBe(404)

      // AND: the console still serves, and offers no row leading to the absent page
      expect((await page.goto('/_admin/users'))?.status()).toBe(200)
      await expect(page.getByTestId('data-nav-users')).toBeVisible()
      await expect(page.getByTestId('data-nav-decisions')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-008: Open is an item of the row menu, reached from the keyboard, that reaches the decision its row names',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the register
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/decisions')
      await expect(registerRows(page)).toHaveCount(6)

      // WHEN: the operator opens one row's action FROM THE KEYBOARD — the row's
      // actions are the items of one `…` menu (the library row-actions block),
      // whose trigger is in the tab order
      const trigger = registerRow(page, 'ADR-007').locator('[data-row-actions-trigger]')
      await trigger.focus()
      await expect(trigger).toBeFocused()
      await page.keyboard.press('Enter')
      const open = page.getByRole('menu').getByRole('menuitem', { name: 'Open', exact: true })
      await expect(open).toBeVisible()
      await open.focus()
      await page.keyboard.press('Enter')

      // THEN: it reaches the record that row names, under the mount.
      //
      // A BUTTON rather than a clickable row, and the distinction is not
      // cosmetic: a row's click handler fires before the controls inside an
      // action column, so every button in that column would become a navigation
      // instead. A row click is also reachable by pointer only; this one has an
      // accessible name, and its menu's trigger has a place in the tab order.
      await expect(page).toHaveURL('/_admin/decisions/ADR-007')
      await expect(content(page).getByRole('heading', { level: 2 })).toHaveText(
        'Postgres for the shared instance'
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-009: the grid owns its own scroll box, so the shell column never scrolls',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a register long enough to overflow. Required, not incidental: with
      // nothing to scroll, every reading below is satisfied by a surface with no
      // fill chain whatsoever.
      await startServerWithSchema(tallDecisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator opens the register
      await page.goto('/_admin/decisions')
      await expect(register(page)).toBeVisible()

      // THEN: the grid overflows a scroller of its own — asserted FIRST, because
      // every reading below is a difference this one proves is measurable.
      expect(await waitForOverflowingGrid(page, register(page))).toBeGreaterThan(100)

      // THEN: the shell's content column is NOT what scrolls. The two readings
      // are the same defect seen from either end: `layout: 'fill'`, `fillHost`
      // and `withShell(…, { fill: true })` are three links of one chain, and no two of
      // them do it without the third.
      expect(await contentColumnOverflow(page)).toBe(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-019: the register’s column heads stay over their columns while the decisions scroll under them',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the same long register, filling the page
      await startServerWithSchema(tallDecisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/decisions')
      await expect(register(page)).toBeVisible()
      await waitForOverflowingGrid(page, register(page))

      // WHEN: the operator scrolls the grid
      const header = page.locator('thead').first()
      const headerBefore = await topOf(header)
      const firstRowBefore = await topOf(registerRows(page).first())
      const scrolled = await scrollGridBy(page, 400, register(page))

      // THEN: the grid really moved — the control, without which "the header
      // stayed" is a null reading rather than the feature
      expect(scrolled, 'the grid owns no vertical scroller, so nothing moved').toBeGreaterThan(0)

      // THEN: the rows travelled and the header did not follow them, so a
      // decision read below the fold is still under a labelled column
      expect(await topOf(registerRows(page).first())).toBeLessThan(firstRowBefore)
      expect(Math.abs((await topOf(header)) - headerBefore)).toBeLessThanOrEqual(1)
    }
  )

  // ==========================================================================
  // ONE DECISION — `/_admin/decisions/:id`
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-DECISIONS-010: the document names the SURFACE in its heading and the RECORD in its trail',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an operator opening one record
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the document loads
      await page.goto('/_admin/decisions/ADR-007')

      // THEN: exactly one `h1`, and it names the kind of page rather than the
      // record — the object-sub-page convention `/tables/:table` and
      // `/forms/:form` already follow. A screen-reader user gets "what kind of
      // page is this" from the heading and "which one" from the trail.
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Decision')
      // AND: the tab names the HOST app and then the page — `$app.label`, the
      // operator's own name, never the engine's — so two consoles open side by
      // side can be told apart
      await expect(page).toHaveTitle('Admin Dashboard Decisions App — Decision')

      // AND: the trail is `<app> / Decisions / ADR-007`. The id segment carries
      // NO label, deliberately: a derived trail prints an unlabelled segment
      // verbatim, and the record's own identifier is precisely what should name
      // the document.
      //
      // `exact: true` on the register link: the trail's first crumb is the app's
      // own name, and this fixture's app is called "Admin Dashboard Decisions
      // App" — a substring match resolves both and reports a strict-mode
      // violation rather than a failing claim.
      const trail = page.getByRole('navigation', { name: 'Breadcrumb' })
      await expect(trail.getByRole('link', { name: 'Decisions', exact: true })).toBeVisible()
      await expect(breadcrumbLeaf(page)).toHaveText('ADR-007')
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-011: the document reads as one outline — the surface, the decision, and its four parts',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an operator on a console with a register
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open one record in full
      await page.goto('/_admin/decisions/ADR-004')

      // THEN: the visible title is an `h2`, because it is the RECORD's name and
      // not the page's — the page already named itself one level up
      await expect(content(page).getByRole('heading', { level: 2 })).toHaveText(
        'Quote numbers are allocated at send, never at draft'
      )

      // AND: the three Nygard parts and the record rail sit under it, in the
      // order the ADR form states them. Asserted as a SEQUENCE: consequences
      // read before the decision they follow from is a different document.
      await expect(content(page).getByRole('heading', { level: 3 })).toHaveText([
        'Context',
        'Decision',
        'Consequences',
        'Record',
      ])

      // AND: each part carries the record's own prose, not a label over nothing
      await expect(
        page.getByText('Abandoned drafts were burning quote numbers', { exact: false })
      ).toBeVisible()
      await expect(
        page.getByText('Allocate the number in the send automation', { exact: false })
      ).toBeVisible()
      await expect(page.getByText('The sequence is contiguous', { exact: false })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-012: the record rail carries who, when and what it touched, printing its date as a locale date and a multi-entry array joined by a comma and a space, and spelling status the way the grid spells it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an operator on a console with a register
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: they open the record taken by three people
      await page.goto('/_admin/decisions/ADR-009')

      const rail = recordRail(page)
      await expect(rail).toBeVisible()

      // THEN: the five always-present rows. `Source` names the FILE rather than
      // the index: `decisions[7]` would be a position the endpoint does not
      // publish, and an index that moves the moment a record is inserted above it
      // is worse than the file name alone.
      for (const label of ['Status', 'Date', 'Deciders', 'Touches', 'Source']) {
        await expect(rail.getByText(label, { exact: true })).toBeVisible()
      }
      await expect(rail.getByText('app.ts › decisions[]')).toBeVisible()
      await expect(rail.getByText('proposed', { exact: true })).toBeVisible()
      // The date reads as a date, in the operator's locale — `June 1, 2026` —
      // never the ISO `2026-06-01` the record declares. The ISO spelling's absence is
      // the half that bites: a rail printing both would satisfy the first assertion
      // alone.
      await expect(rail.getByText('June 1, 2026', { exact: true })).toBeVisible()
      await expect(rail.getByText('2026-06-01')).toHaveCount(0)

      // AND: a three-entry `deciders` prints all three, in one exact string.
      //
      // Two claims in one assertion, and the exactness carries the second. The
      // first is that every entry survives: one name joined is the bare string
      // `'Basile Roussel'`, structurally indistinguishable from a correct value
      // until something renders two. The second is HOW they are joined: a comma
      // and a space, the way a reader writes a list. An array reaching the DOM through
      // `String(value)` carries no space, and `Léa Fontaine,Basile Roussel` reads as
      // one run-on name. A loose `/Léa.*Basile.*Amina/` would pass on any separator;
      // the exact string is what makes a change of separator land here, read.
      await expect(
        rail.getByText('Léa Fontaine, Basile Roussel, Amina Berthier', { exact: true })
      ).toBeVisible()

      // AND: a two-entry `touches` prints the same way on another record
      await page.goto('/_admin/decisions/ADR-004')
      await expect(
        recordRail(page).getByText('tables › quotes, tables › invoices', { exact: true })
      ).toBeVisible()

      // AND: the status row reproduces the GRID's spelling of the same value.
      //
      // The instrument is the RENDERED text (`innerText`, which applies the CSS
      // transform), NOT the DOM text, and that choice is the whole assertion. The grid renders `status` through
      // `valueLabels` — `Superseded` — while a rail value is a `text` component
      // that takes none, so the config leans on `capitalize` to reproduce the
      // label; all three statuses are one word, so the CSS reproduces all three.
      // But CSS does not touch `textContent`. The DOM still reads `superseded`,
      // which strands both text oracles: `toHaveText('Superseded')` FAILS on a
      // page that renders correctly, and `toHaveText('superseded')` PASSES on
      // one whose `capitalize` has been deleted, leaving the operator reading two spellings of one
      // value on one surface. Only the rendered text tells the two apart.
      await page.goto('/_admin/decisions/ADR-002')
      const supersededStatus = recordRail(page).getByText('superseded', { exact: true })
      await expect(supersededStatus).toBeVisible()
      await expect(supersededStatus).toHaveText('Superseded', { useInnerText: true })

      // AND the control that makes that a claim about the STATUS row rather than
      // about the rail: a lower-case value elsewhere in the same rail renders as
      // written. Without this, a rail-wide rule — or a `capitalize` that drifted
      // onto the shared value class — would satisfy the assertion above while
      // saying nothing about status, which is the one field whose spelling has
      // to agree with a second surface.
      await expect(recordRail(page).getByText(LOWER_CASE_RAIL_VALUE, { exact: true })).toHaveText(
        LOWER_CASE_RAIL_VALUE,
        { useInnerText: true }
      )
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-013: a lineage row is drawn only where the record has one — both directions, on both ends of one pair',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: a pair whose two ends carry opposite halves of the same link
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the replacing record is read
      await page.goto('/_admin/decisions/ADR-007')
      const replacing = recordRail(page)
      await expect(replacing).toBeVisible()

      // THEN: it shows what it replaced, and NOT the row it has no value for.
      // Both halves, because the absence is the point: without the gate the rail
      // prints a label over nothing, and a bare `Superseded by` with no id after
      // it is a word not doing work — and, worse, reads as "this decision has
      // been replaced" on a record that is in force.
      await expect(replacing.getByText('Supersedes', { exact: true })).toBeVisible()
      await expect(replacing.getByText('Superseded by', { exact: true })).toHaveCount(0)

      // WHEN: the replaced record is read
      await page.goto('/_admin/decisions/ADR-002')
      const replaced = recordRail(page)

      // THEN: exactly the mirror image
      await expect(replaced.getByText('Superseded by', { exact: true })).toBeVisible()
      await expect(replaced.getByText('Supersedes', { exact: true })).toHaveCount(0)

      // AND: a record with no lineage at all shows neither — the control that
      // makes the two absences above a gate rather than a rendering failure
      await page.goto('/_admin/decisions/ADR-001')
      await expect(recordRail(page).getByText('Supersedes', { exact: true })).toHaveCount(0)
      await expect(recordRail(page).getByText('Superseded by', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-014: a lineage value is a link, and following it lands on the record it names',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the replacing record
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/decisions/ADR-007')

      // WHEN: the operator follows the lineage
      const link = recordRail(page).getByRole('link', { name: 'ADR-002' })
      await expect(link).toBeVisible()
      await link.click()

      // THEN: it lands on the superseded record, inside the mount.
      //
      // Rendering this as a LINK rather than as an id to go and find is only
      // safe because both directions are authored and the decode refuses a
      // one-sided link — so a lineage link here can never point at a record that
      // does not exist.
      await expect(page).toHaveURL('/_admin/decisions/ADR-002')
      await expect(content(page).getByRole('heading', { level: 2 })).toHaveText(
        'SQLite for the shared instance'
      )

      // AND: the chain is walkable back the other way, from the record that was
      // replaced to the one that replaced it
      await recordRail(page).getByRole('link', { name: 'ADR-007' }).click()
      await expect(page).toHaveURL('/_admin/decisions/ADR-007')
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-015: the URL selects exactly ONE record out of the whole register',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: six records, all of which the document's binding holds — there is
      // no per-id read, so the page fetches the register whole and selects from it
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: one id is addressed
      await page.goto('/_admin/decisions/ADR-005')

      // THEN: exactly one document body renders.
      //
      // `visibility.record { field: 'id', eq: '$param.id' }` over a rows binding
      // is the only idiom that marks a FETCHED row — `activeWhen` runs before the
      // rows are expanded and compares literals, so `$record.id` would still be a
      // raw token when it fired. The count is what proves the selection happened
      // at all: a predicate that silently matched everything would render six
      // documents down the page, and asserting only that ADR-005 is present would
      // pass on that.
      await expect(content(page).getByRole('heading', { level: 2 })).toHaveCount(1)
      await expect(content(page).getByRole('heading', { level: 2 })).toHaveText(
        'Retry a failed webhook three times, then stop'
      )
      await expect(recordRail(page)).toHaveCount(1)

      // AND: no other record's prose reached the page
      await expect(page.getByText('Postgres for the shared instance')).toHaveCount(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-016: an id naming no record still tells the reader where they are and how to leave',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an operator following a stale link — a bookmark to a record that
      // was renamed, or an id typed by hand
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: an unknown id is addressed
      const response = await page.goto('/_admin/decisions/NOPE')

      // THEN: 200 rather than 404 — the ROUTE exists and is a legitimate console
      // page; it is the record inside it that does not
      expect(response?.status()).toBe(200)

      // AND: no document body at all. This is how the SSR row template behaves: the
      // template is deleted at zero surviving rows and that path has no `emptyMessage`
      // slot. Pinned as the honest contract of this page rather than left to be
      // discovered — if the platform later grows an empty slot here, this assertion is
      // the thing that says so.
      await expect(recordRail(page)).toHaveCount(0)
      await expect(content(page).getByRole('heading', { level: 2 })).toHaveCount(0)

      // AND: the page still names itself and still has a way out, because the
      // heading and the back link sit deliberately OUTSIDE that binding. Without
      // that placement a stale link would land the operator on a blank page with
      // no name and no exit.
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Decision')
      await expect(page.getByRole('link', { name: 'Back to decisions' })).toBeVisible()
      await expect(breadcrumbLeaf(page)).toHaveText('NOPE')
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-017: the back link returns to the register',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: an operator reading one record
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await page.goto('/_admin/decisions/ADR-001')

      // WHEN: they leave it
      await page.getByRole('link', { name: 'Back to decisions' }).click()

      // THEN: they are back on the register, with every row. The document has no
      // sidebar row of its own — the Decisions row matches by prefix and stays
      // current — so this link is the one exit the page draws for itself.
      await expect(page).toHaveURL('/_admin/decisions')
      await expect(registerRows(page)).toHaveCount(6)
    }
  )

  // ==========================================================================
  // THE WHOLE READING
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-DECISIONS-018: the register’s Date column reads each date in the operator’s locale, and still sorts in calendar order',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      // GIVEN: the register, whose six records are dated across six months
      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the operator reads it
      await page.goto('/_admin/decisions')
      await expect(registerRows(page)).toHaveCount(6)

      // THEN: the Date cells read as dates — `June 1, 2026` — and none wears the
      // ISO spelling the records declare
      const dateColumn = registerRows(page).locator('td:nth-child(4)')
      await expect(registerRow(page, 'ADR-009').locator('td:nth-child(4)')).toHaveText(
        'June 1, 2026'
      )
      for (const cell of await dateColumn.all()) {
        await expect(cell).not.toHaveText(/\d{4}-\d{2}-\d{2}/)
      }

      // AND: sorting by Date still orders by the calendar, not by the label —
      // alphabetically `Apr 2` sorts before `Jan 14`, which a label sort would
      // put first
      await columnHeader(page, 'Date').click()
      await expect(columnHeader(page, 'Date')).toHaveAttribute('aria-sort', 'ascending')
      await expect(registerRows(page).first()).toContainText('ADR-001')
      await expect(registerRows(page).last()).toContainText('ADR-009')
    }
  )

  test(
    'ADMIN-DASHBOARD-DECISIONS-REGRESSION: an operator scans the register, finds the decision behind a property, reads it, and walks its lineage',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, signIn, page }) => {
      test.setTimeout(100_000)

      await startServerWithSchema(decisionsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('ADMIN-DASHBOARD-DECISIONS-001: the register opens and names itself', async () => {
        await page.goto('/_admin/decisions')
        await expect(page).toHaveURL('/_admin/decisions')
        // The `h1` is `sr-only` — a 1px clip, not `display: none` — so it is read
        // by TEXT, and the VISIBLE name is the breadcrumb leaf. See `-001`.
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Decisions')
        await expect(breadcrumbLeaf(page)).toHaveText('Decisions')
        await expect(page).toHaveTitle('Admin Dashboard Decisions App — Decisions')
      })

      await test.step('ADMIN-DASHBOARD-DECISIONS-002: every declared decision is a row, under seven columns', async () => {
        await expect(registerRows(page)).toHaveCount(6)
        await expectRegisterColumns(page)
      })

      await test.step('ADMIN-DASHBOARD-DECISIONS-018: the Date column reads locale dates', async () => {
        await expect(registerRow(page, 'ADR-009').locator('td:nth-child(4)')).toHaveText(
          'June 1, 2026'
        )
        for (const cell of await registerRows(page).locator('td:nth-child(4)').all()) {
          await expect(cell).not.toHaveText(/\d{4}-\d{2}-\d{2}/)
        }
      })

      await test.step('ADMIN-DASHBOARD-DECISIONS-003: status is a quiet badge, told apart by its dot', async () => {
        for (const [id, word] of STATUS_WORDS) {
          await expect(statusCellOf(page, id)).toHaveText(word)
          await expectTokenNotBound(statusBadgeOf(page, id, word), 'color', DESTRUCTIVE_INK)
        }
        const dots = await Promise.all(
          STATUS_WORDS.map(([id, word]) => dotColourOf(statusBadgeOf(page, id, word)))
        )
        expect(new Set(dots).size).toBe(3)
      })

      await test.step('ADMIN-DASHBOARD-DECISIONS-006: the surface says where the register is authored', async () => {
        await expect(
          page.getByText('Declared in your config file. Change it there and redeploy.')
        ).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-DECISIONS-005: Status sorts from its header and really reorders the register', async () => {
        for (const name of ['ID', 'Title', 'Status', 'Date', 'Touches', 'Superseded by']) {
          await expect(columnHeader(page, name)).toHaveAttribute('aria-sort', 'none')
        }
        await expect(columnHeader(page, 'Actions')).not.toHaveAttribute('aria-sort', /.*/)
        await columnHeader(page, 'Status').click()
        await expect(columnHeader(page, 'Status')).toHaveAttribute('aria-sort', 'ascending')
        await expect(statusColumn(page)).toHaveText([
          'Accepted',
          'Accepted',
          'Accepted',
          'Proposed',
          'Proposed',
          'Superseded',
        ])
        await expect(registerRows(page).last()).toContainText('ADR-002')
      })

      await test.step('ADMIN-DASHBOARD-DECISIONS-008: Open reaches the decision its row names', async () => {
        await clickRowAction(registerRow(page, 'ADR-007'), 'Open')
        await expect(page).toHaveURL('/_admin/decisions/ADR-007')
      })

      await test.step('ADMIN-DASHBOARD-DECISIONS-010 + ADMIN-DASHBOARD-DECISIONS-011: the document names the surface, the record, and its four parts', async () => {
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Decision')
        await expect(page).toHaveTitle('Admin Dashboard Decisions App — Decision')
        await expect(breadcrumbLeaf(page)).toHaveText('ADR-007')
        await expect(content(page).getByRole('heading', { level: 2 })).toHaveText(
          'Postgres for the shared instance'
        )
        await expect(content(page).getByRole('heading', { level: 3 })).toHaveText([
          'Context',
          'Decision',
          'Consequences',
          'Record',
        ])
      })

      await test.step('ADMIN-DASHBOARD-DECISIONS-015: exactly one record renders out of six', async () => {
        await expect(content(page).getByRole('heading', { level: 2 })).toHaveCount(1)
        await expect(recordRail(page)).toHaveCount(1)
      })

      await test.step('ADMIN-DASHBOARD-DECISIONS-012 + ADMIN-DASHBOARD-DECISIONS-013: the rail carries the record, and only the lineage row it has', async () => {
        const rail = recordRail(page)
        await expect(rail.getByText('app.ts › decisions[]')).toBeVisible()
        // The date as a locale date, never the declared ISO spelling
        await expect(rail.getByText('May 11, 2026', { exact: true })).toBeVisible()
        await expect(rail.getByText('2026-05-11')).toHaveCount(0)
        await expect(rail.getByText('Supersedes', { exact: true })).toBeVisible()
        await expect(rail.getByText('Superseded by', { exact: true })).toHaveCount(0)
      })

      await test.step('ADMIN-DASHBOARD-DECISIONS-014: the lineage link walks to the record it replaced', async () => {
        await recordRail(page).getByRole('link', { name: 'ADR-002' }).click()
        await expect(page).toHaveURL('/_admin/decisions/ADR-002')
        await expect(content(page).getByRole('heading', { level: 2 })).toHaveText(
          'SQLite for the shared instance'
        )
        await expect(recordRail(page).getByText('Superseded by', { exact: true })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-DECISIONS-016: a stale id still names the page and offers a way out', async () => {
        await page.goto('/_admin/decisions/NOPE')
        await expect(recordRail(page)).toHaveCount(0)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Decision')
        await expect(page.getByRole('link', { name: 'Back to decisions' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-DECISIONS-017: the back link returns to the register', async () => {
        await page.getByRole('link', { name: 'Back to decisions' }).click()
        await expect(page).toHaveURL('/_admin/decisions')
        await expect(registerRows(page)).toHaveCount(6)
      })

      // ── Story: ADMIN-DASHBOARD-DECISIONS-REGRESSION-2 ──
      {
        await test.step('ADMIN-DASHBOARD-DECISIONS-REGRESSION-2: an operator looks for the register on an app that declares none, and finds no such destination', async () => {
          await startServerWithSchema(registerlessApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('ADMIN-DASHBOARD-DECISIONS-007: the page answers 404 and no Decisions row is offered', async () => {
          const response = await page.goto('/_admin/decisions')
          expect(response?.status()).toBe(404)
          expect((await page.goto('/_admin/users'))?.status()).toBe(200)
          await expect(page.getByTestId('data-nav-decisions')).toHaveCount(0)
        })
      }

      // ── Story: ADMIN-DASHBOARD-DECISIONS-REGRESSION-3 ──
      {
        await test.step('ADMIN-DASHBOARD-DECISIONS-REGRESSION-3: an operator scans a register long enough to scroll, and reads it without the shell moving under them', async () => {
          await startServerWithSchema(tallDecisionsApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/decisions')
          await expect(register(page)).toBeVisible()
        })

        await test.step('ADMIN-DASHBOARD-DECISIONS-009 + ADMIN-DASHBOARD-DECISIONS-019: the grid owns the scroll and keeps its header over its columns', async () => {
          expect(await waitForOverflowingGrid(page, register(page))).toBeGreaterThan(100)
          expect(await contentColumnOverflow(page)).toBe(0)

          const header = page.locator('thead').first()
          const headerBefore = await topOf(header)
          const firstRowBefore = await topOf(registerRows(page).first())
          // The control: a header that "stayed" because nothing moved is the null
          // reading this step would otherwise mistake for the feature.
          expect(await scrollGridBy(page, 400, register(page))).toBeGreaterThan(0)
          expect(await topOf(registerRows(page).first())).toBeLessThan(firstRowBefore)
          expect(Math.abs((await topOf(header)) - headerBefore)).toBeLessThanOrEqual(1)
        })
      }

      // ── Story: ADMIN-DASHBOARD-DECISIONS-REGRESSION-4 ──
      {
        // The register's response BODIES — see `-004` for why the url alone cannot
        // answer where the narrowing happened.
        const bodies: Response[] = []
        page.on('response', (response) => {
          if (response.url().includes('/api/admin/decisions')) bodies.push(response)
        })

        await test.step('Setup: boot the register and sign in', async () => {
          await startServerWithSchema(decisionsApp, { freshDatabase: true, adminBootstrap: ADMIN })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/decisions')
          await expect(registerRows(page)).toHaveCount(6)
        })

        await test.step('ADMIN-DASHBOARD-DECISIONS-004: searching narrows in the browser and clearing restores', async () => {
          const search = page.getByRole('searchbox', { name: 'Search decisions' })
          await search.fill('Postgres')
          await expect(registerRows(page)).toHaveCount(1)

          // The server narrowed nothing: the read carrying the term came back with
          // all six and no `appliedQuery`, so the six-to-one step was the grid's.
          await expect
            .poll(() => bodies.filter((b) => b.url().includes('q=Postgres')).length)
            .toBeGreaterThan(0)
          const searched = (await bodies
            .filter((b) => b.url().includes('q=Postgres'))
            .at(-1)
            ?.json()) as Record<string, unknown> | undefined
          expect(searched?.['decisions'] as unknown[]).toHaveLength(6)
          expect(searched).not.toHaveProperty('appliedQuery')

          await search.fill('')
          await expect(registerRows(page)).toHaveCount(6)
        })

        await test.step('Search still narrows a register long enough to scroll — Setup: boot the 28-record register', async () => {
          await startServerWithSchema(tallDecisionsApp, {
            freshDatabase: true,
            adminBootstrap: ADMIN,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await page.goto('/_admin/decisions')
          await expect(register(page)).toBeVisible()
        })

        await test.step('Search still narrows a register this long, and clearing restores it', async () => {
          // The in-memory filter is only defensible because the grid holds EVERY
          // row — asserted at the scale where a paginated grid would start lying.
          const search = page.getByRole('searchbox', { name: 'Search decisions' })
          await search.fill('Migrations are forward-only')
          await expect(registerRows(page)).toHaveCount(1)
          await search.fill('')
          await expect(registerRows(page)).toHaveCount(28)
        })
      }
    }
  )
})
