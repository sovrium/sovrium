/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures'
import type { AppEncoded } from '@/domain/models/app'
import type { Locator, Page } from '@playwright/test'

/**
 * Shared test helpers for the Sovrium Admin console spec area (`specs/admin/console/`).
 *
 * ─── WHY THESE SPECS DO NOT BOOT `@src/admin/app` ──────────────────────────
 *
 * The suite of a business app boots its own config: it hands that config to
 * `startServerWithSchema`. The admin console cannot
 * be booted that way, and the difference is structural rather than incidental.
 *
 * `src/admin/` is the PRESET the binary embeds. It is not a config an operator runs — it
 * is compiled into the release and MOUNTED into whatever app is running, at the fixed
 * base `/_admin`. The operator's own config never contains it; it only says WHETHER it
 * is served (`admin: false`), and only the `design` key cascades onto it: its page
 * structure and backend stay platform-owned.
 *
 * So the surface under test here is "the embedded preset, as mounted on a real
 * app". A spec therefore boots an ORDINARY, AUTH-ENABLED OPERATOR APP and drives
 * `/_admin/...`. Booting `src/admin/app.ts` directly would test a config nobody
 * ever runs, and would silently drop the mount seam — the exact thing several of
 * these specs exist to assert.
 *
 * ─── WHY THE ADMIN IS SEEDED, NEVER SIGNED UP ───────────────────────────────
 *
 * The generic `signUp` /
 * `createAuthenticatedAdmin` fixtures provision users through the PUBLIC
 * email/password sign-up endpoint, which an operator app may disable — and which
 * would in any case grant the default role rather than `admin`. The console is
 * 404-for-everyone-but-admin (standing rule S1), so the operator has to exist
 * with the `admin` role before the first request.
 *
 * The `adminBootstrap` option on `startServerWithSchema` is that path: it sets
 * the `AUTH_ADMIN_*` env vars, and Sovrium's `bootstrapAdmin` use-case seeds the
 * account at startup through Better Auth's server-side `createUser` API. No
 * sign-up endpoint is involved.
 *
 * ─── WHY EACH SPEC STILL DECLARES ITS OWN CREDENTIALS ───────────────────────
 *
 * `admin` here is a PARAMETER, not a fixed constant the suite shares. The
 * design-system files say so at their own fixtures: every file boots its own app
 * so that a change made for one page cannot silently retune another page's
 * oracle. Each spec gets an isolated database, so a per-file address is free.
 * `DEFAULT_CONSOLE_ADMIN` is only the fallback for a spec with nothing to
 * distinguish.
 *
 * These helpers therefore remove the two-call boilerplate and nothing else —
 * they do not centralise the fixture apps.
 */

/** The path the binary mounts the embedded console at, absent an operator override. */
export const ADMIN_CONSOLE_MOUNT = '/_admin'

/**
 * A path under the default console mount.
 *
 * `consolePath()` is the mount root; `consolePath('design-system', 'brand')` is
 * `/_admin/design-system/brand`. Segments are joined verbatim — a caller passing
 * a query string appends it to the last segment itself.
 */
export const consolePath = (...segments: readonly string[]): string =>
  segments.length === 0 ? ADMIN_CONSOLE_MOUNT : `${ADMIN_CONSOLE_MOUNT}/${segments.join('/')}`

/** Credentials for the seeded operator, for a spec with no reason to pick its own. */
export const DEFAULT_CONSOLE_ADMIN = {
  email: 'console-admin@example.com',
  password: 'AdminPass123!',
  name: 'Console Admin',
} as const

/** The credentials shape `adminBootstrap` and `signIn` both read. */
export interface ConsoleAdmin {
  readonly email: string
  readonly password: string
  readonly name?: string
}

// Minimal structural types for the two fixtures these helpers consume, so they
// stay decoupled from the full Playwright fixture surface.
type StartServerWithSchema = (
  appSchema: AppEncoded,
  options?: { adminBootstrap?: ConsoleAdmin; env?: Record<string, string> }
) => Promise<unknown>

type SignIn = (data: { email: string; password: string }) => Promise<unknown>

interface BootFixtures {
  readonly startServerWithSchema: StartServerWithSchema
  readonly signIn: SignIn
}

/**
 * Boot an operator app with the console's admin seeded at startup.
 *
 * Leaves the session ANONYMOUS — which is what a spec asserting the S1 404, or
 * one driving `/_admin/login` itself, needs. Call `signInConsoleAdmin` after it
 * to reach the console.
 */
export async function bootConsole(
  fixtures: { readonly startServerWithSchema: StartServerWithSchema },
  appSchema: AppEncoded,
  admin: ConsoleAdmin = DEFAULT_CONSOLE_ADMIN
): Promise<void> {
  await fixtures.startServerWithSchema(appSchema, { adminBootstrap: admin })
}

/** Sign in as the seeded operator, leaving an admin session on the page. */
export async function signInConsoleAdmin(
  fixtures: { readonly signIn: SignIn },
  admin: ConsoleAdmin = DEFAULT_CONSOLE_ADMIN
): Promise<void> {
  await fixtures.signIn({ email: admin.email, password: admin.password })
}

/**
 * Boot an operator app with the console mounted and sign in as its admin — the
 * two calls that open all but a handful of these specs.
 */
export async function bootAndSignInConsole(
  fixtures: BootFixtures,
  appSchema: AppEncoded,
  admin: ConsoleAdmin = DEFAULT_CONSOLE_ADMIN
): Promise<void> {
  await bootConsole(fixtures, appSchema, admin)
  await signInConsoleAdmin(fixtures, admin)
}

/** A read-only operator, for the specs that ask what the console draws for that tier. */
export const CONSOLE_VIEWER = {
  email: 'console-viewer@example.com',
  password: 'ViewerPass123!',
  name: 'Console Viewer',
} as const

/**
 * Sign up the read-only operator, give the account the console's read-only tier
 * (`admin-viewer`), and sign in as it, leaving that session on the page.
 *
 * The role is written in SQL because no route grants a console tier: Postgres
 * keeps the auth tables in the `auth` schema, SQLite flattens them with an
 * `auth_` prefix.
 */
export async function signInConsoleViewer(fixtures: {
  readonly signUp: (data: { email: string; password: string; name: string }) => Promise<unknown>
  readonly signIn: SignIn
  readonly executeQuery: (sql: string) => Promise<unknown>
}): Promise<void> {
  await fixtures.signUp(CONSOLE_VIEWER)
  const engine = (test.info() as unknown as { _databaseEngine?: string })._databaseEngine
  const userTable = engine === 'sqlite' ? 'auth_user' : 'auth."user"'
  await fixtures.executeQuery(
    `UPDATE ${userTable} SET role = 'admin-viewer' WHERE email = '${CONSOLE_VIEWER.email}'`
  )
  await fixtures.signIn({ email: CONSOLE_VIEWER.email, password: CONSOLE_VIEWER.password })
}

/**
 * The console's ONE scrolling region.
 *
 * The shell is `h-screen overflow-hidden`, so `document.documentElement` never
 * scrolls at all: `window.scrollTo`, a wheel over the chrome, and
 * `scrollIntoView` on a pinned element all leave the page exactly where it was.
 * A spec that scrolls the WINDOW and then asserts a region did not move is
 * therefore green forever — on a console with no fixed regions whatsoever.
 *
 * That is the whole reason the probe below is shared rather than re-derived per
 * file: the obvious instrument reads zero and says nothing.
 */
export const ADMIN_CONTENT_SCROLLER = '#admin-surface-content'

/**
 * The Overview's greeting: the line under its `Overview` heading that names
 * the signed-in operator (`Welcome[, $session.name]. …`). The heading names the PAGE;
 * the greeting is here.
 */
export const consoleGreeting = (page: Page): Locator =>
  page.getByTestId('welcome-greeting').locator('xpath=following-sibling::p[1]')

// ============================================================================
// THE FILL-GEOMETRY PROBES.
//
// `layout: 'fill'` makes a data grid own its own scroll box inside the console's
// fixed viewport frame, instead of rendering at its natural height in the
// shell's one scrolling column — where the grid host's `overflow-hidden` CLIPS
// everything past the fold, column heads and pager included.
//
// Every surface that asks for it needs the same four readings, and they are
// shared rather than re-derived per file for the reason the paragraph above
// gives about `ADMIN_CONTENT_SCROLLER`: the obvious instrument reads zero and
// says nothing.
//
// They measure GEOMETRY — who scrolls, where the header is, where the pager is
// — and never a class name nor which element owns `overflow`. A fill chain can
// legitimately be rebuilt out of different elements, and a spec naming them
// would fail a correct implementation.
// ============================================================================

/** The grid's own styled frame — the outer surface the hydrated view renders into. */
const GRID_HOST = '[data-component="data-table"]'

/**
 * Resolve WHICH grid a geometry probe is talking about.
 *
 * `document.querySelector('table')` takes the FIRST table in the document, and a page
 * can show a second grid: the runs page's history grid lives inside a tab beside the
 * directory. A probe that took the first one could measure a grid nobody asked about
 * and return a plausible number, a wrong reading that no assertion can tell from a
 * right one.
 *
 * So the grid under test is named by the CALLER, which already holds a locator
 * for it (`page.getByRole('table', { name: 'Run history' })`). Either end of the
 * grid works: pass the `<table>` or pass its `${GRID_HOST}` frame.
 *
 * Omitting it stays legal for the single-grid pages that are the common case —
 * but the omission is CHECKED rather than assumed. A page carrying two grids
 * throws and names the ambiguity, so the next caller to inherit this shortcut
 * gets a failure instead of a plausible wrong number.
 */
async function resolveGrid(page: Page, grid: Locator | undefined): Promise<Locator> {
  if (grid !== undefined) return grid
  const tables = page.locator('table')
  const count = await tables.count()
  if (count === 0) throw new Error('the console grid did not render a table')
  if (count > 1) {
    throw new Error(
      `this page renders ${count} grids, so "the grid" is ambiguous — pass the grid under test as the probe's grid argument`
    )
  }
  return tables.first()
}

/**
 * Read, or drive, the grid's own vertical scroller.
 *
 * ONE resolution, shared by both probes on purpose: the read and the scroll must
 * agree about which element owns the scroll, and two copies of the walk are two
 * chances for them to stop agreeing. `scrollTo === null` reads the overflow;
 * anything else sets `scrollTop` and reports what the browser REALISED.
 *
 * ─── WHY THE WALK GOES UP, AND WHERE IT STOPS ──────────────────────────────
 *
 * The scroller is found by COMPUTED STYLE rather than by class name or `data-` hook:
 * which node ends up owning the scroll is an implementation decision of the fill chain,
 * and a spec naming it would fail a correct implementation that moved it one level.
 *
 * The DIRECTION matters. A scan of `querySelectorAll('*')` in DOCUMENT ORDER takes the
 * OUTERMOST scrolling ancestor, so the moment the shell's content column scrolls it
 * would report the column's overflow as the grid's. Walking up from the table takes the
 * NEAREST scrolling ancestor, which is the one the operator experiences as "the grid
 * scrolls".
 *
 * Two boundaries stop the walk, and both are the same claim from either end:
 * the shell's content column is never the grid's scroller, and neither is
 * anything outside the grid's own frame.
 */
async function probeGridScroller(
  page: Page,
  grid: Locator | undefined,
  scrollTo: number | null
): Promise<number> {
  const handle = await resolveGrid(page, grid)
  return handle.evaluate(
    (node, { hostSelector, columnSelector, amount }) => {
      // A grid draws a table, or, read as items (`phoneLayout: rows`), a list
      const table = node.matches('table, ul') ? node : node.querySelector('table, ul')
      if (!table) throw new Error('the grid under test rendered neither a table nor a list')
      const host = table.closest(hostSelector)
      let scroller: Element | null = null
      for (let cursor: Element | null = table; cursor; cursor = cursor.parentElement) {
        // The shell's own column: outside the grid by definition, and measured
        // separately by `contentColumnOverflow`.
        if (cursor.matches(columnSelector)) break
        if (cursor !== document.body && cursor !== document.documentElement) {
          const { overflowY } = getComputedStyle(cursor)
          if (
            (overflowY === 'auto' || overflowY === 'scroll') &&
            cursor.scrollHeight > cursor.clientHeight + 1
          ) {
            scroller = cursor
            break
          }
        }
        // Past the grid's own frame, a scroller belongs to something else.
        if (host !== null && cursor === host) break
      }
      if (scroller === null) return 0
      if (amount === null) return scroller.scrollHeight - scroller.clientHeight
      scroller.scrollTop = amount
      return scroller.scrollTop
    },
    { hostSelector: GRID_HOST, columnSelector: ADMIN_CONTENT_SCROLLER, amount: scrollTo }
  )
}

/**
 * How far the grid under test can scroll inside its own scroll box.
 *
 * `grid` names that grid — see `resolveGrid`. Omitting it is legal only on a
 * page carrying exactly one grid, and is checked rather than assumed.
 */
export const gridScrollerOverflow = (page: Page, grid?: Locator): Promise<number> =>
  probeGridScroller(page, grid, null)

/** How far the shell's content column can scroll right now. */
export const contentColumnOverflow = (page: Page): Promise<number> =>
  page.evaluate((selector) => {
    const column = document.querySelector(selector)
    if (!column) throw new Error('the console shell rendered no content column')
    return column.scrollHeight - column.clientHeight
  }, ADMIN_CONTENT_SCROLLER)

/**
 * Scroll the grid's own vertical scroller, and report how far it ACTUALLY moved.
 *
 * Returning the realised `scrollTop` rather than a void is the whole point: a
 * header that "did not move because nothing moved" is the null reading every
 * pinned-header assertion would otherwise mistake for the feature.
 *
 * `grid` names the grid under test — see `resolveGrid`.
 */
export const scrollGridBy = (page: Page, delta: number, grid?: Locator): Promise<number> =>
  probeGridScroller(page, grid, delta)

/** The top edge of an element, in viewport coordinates. */
export const elementTop = async (locator: Locator): Promise<number> => {
  const box = await locator.boundingBox()
  if (!box) throw new Error('element has no layout box')
  return box.y
}

/** The bottom edge of an element, in viewport coordinates. */
export const elementBottom = async (locator: Locator): Promise<number> => {
  const box = await locator.boundingBox()
  if (!box) throw new Error('element has no layout box')
  return box.y + box.height
}

/** The height of the window the console is being read in. */
export const viewportHeight = (page: Page): Promise<number> =>
  page.evaluate(() => window.innerHeight)

/**
 * Wait until the grid has hydrated, painted its rows, and overflows its own
 * scroll box — then hand back by how much.
 *
 * THIS IS THE CONTROL EVERY GEOMETRY ASSERTION RESTS ON. With nothing to
 * scroll, "the column does not scroll", "the header did not move" and "the
 * pager is on screen" are all satisfied for free by a grid too short to have
 * shown the defect in the first place — which is exactly how such a test can
 * read green against an EMPTY list while the feature is entirely absent.
 *
 * Polled rather than read once, and for a measured reason: the SSR skeleton
 * renders `tbody tr` before the island mounts, so a single early read can
 * measure an unhydrated grid. Waiting on the measurement itself removes the
 * guess that waiting on some other element would only relocate.
 *
 * `grid` names the grid under test — see `resolveGrid`.
 */
export async function waitForOverflowingGrid(page: Page, grid?: Locator): Promise<number> {
  await expect
    .poll(() => gridScrollerOverflow(page, grid), {
      message:
        'the grid never overflowed a scroll box of its own — with nothing to scroll, every geometry assertion here would be vacuous',
    })
    .toBeGreaterThan(100)
  return gridScrollerOverflow(page, grid)
}

// ============================================================================
// THE FLOW-GEOMETRY PROBES.
//
// The console's users, runs, records, forms, buckets and decisions grids do not ask for
// `layout: 'fill'`: a grid follows its rows, and whatever scrolls the page around it —
// the shell's content column, or a tab panel that scrolls on its own — carries the
// overflow. The two criteria a fill grid answers — "every row and the pager are
// reachable" and "the column heads stay with the rows" — are asked of that shape here,
// in the same vocabulary as the fill probes above: geometry, never a class, and never a
// guess at which ancestor scrolls.
// ============================================================================

/**
 * Scroll the nearest ancestor OUTSIDE the grid's own frame that scrolls
 * vertically — the page scroller the operator moves — to `to` (`'end'` for its
 * bottom), and report how far it actually moved. `-1` when nothing around the
 * grid scrolls.
 */
async function scrollAroundGrid(grid: Locator, to: number | 'end'): Promise<number> {
  return grid.evaluate(
    (node, { hostSelector, target }) => {
      const table = node.matches('table') ? node : node.querySelector('table')
      const host = (table ?? node).closest(hostSelector) ?? node
      for (let cursor = host.parentElement; cursor; cursor = cursor.parentElement) {
        const { overflowY } = getComputedStyle(cursor)
        if (
          (overflowY === 'auto' || overflowY === 'scroll') &&
          cursor.scrollHeight > cursor.clientHeight + 1
        ) {
          cursor.scrollTop = target === 'end' ? cursor.scrollHeight : target
          return cursor.scrollTop
        }
      }
      return -1
    },
    { hostSelector: GRID_HOST, target: to }
  )
}

/**
 * Assert a grid that flows in its page: it owns no scroller of its own, the
 * page around it carries the overflow, and scrolling that page reaches the
 * last row and the pager whole.
 *
 * The control comes first: the page has to scroll at all, or "the pager is
 * reachable" is true of a grid too short to have hidden it.
 */
export async function expectGridFlowsInContentColumn(
  page: Page,
  input: { readonly grid: Locator; readonly lastRow: Locator; readonly pager?: Locator }
): Promise<void> {
  await expect(input.lastRow).toBeAttached()

  // THEN: the grid owns no vertical scroller of its own: it is as tall as its rows
  expect(await gridScrollerOverflow(page, input.grid)).toBe(0)

  // CONTROL: there is a fold — the page around the grid scrolls
  const reached = await scrollAroundGrid(input.grid, 'end')
  expect(
    reached,
    'nothing around the grid scrolls — with nothing past the fold, reachability says nothing'
  ).toBeGreaterThan(0)

  // AND: scrolled to its end, the last row — and the pager, when the grid
  // pages — are whole in the window: nothing past the fold is clipped
  const windowHeight = await viewportHeight(page)
  await expect
    .poll(async () => await elementBottom(input.lastRow))
    .toBeLessThanOrEqual(windowHeight + 1)
  expect(await elementTop(input.lastRow)).toBeGreaterThanOrEqual(0)
  if (input.pager !== undefined) {
    await expect(input.pager).toBeVisible()
    expect(await elementBottom(input.pager)).toBeLessThanOrEqual(windowHeight + 1)
    // AND: the pager sits after the rows, not over them
    expect(await elementTop(input.pager)).toBeGreaterThanOrEqual(
      (await elementBottom(input.lastRow)) - 1
    )
  }

  await scrollAroundGrid(input.grid, 0)
}

/**
 * Assert that a flowing grid's column heads stay on screen, uncovered, while
 * the page scrolls its rows away — the claim a fill grid's sticky header made,
 * asked of the page's scroll instead of the grid's own.
 *
 * The first row is the moving control: it must travel, or a header that "did
 * not move" is a reading of a page on which nothing moved.
 */
export async function expectHeaderHeldThroughContentScroll(input: {
  readonly grid: Locator
  readonly header: Locator
  readonly firstRow: Locator
  readonly by?: number
}): Promise<void> {
  const headerBefore = await elementTop(input.header)
  const rowBefore = await elementTop(input.firstRow)
  const reached = await scrollAroundGrid(input.grid, input.by ?? 400)
  expect(reached, 'nothing around the grid scrolled, so nothing moved').toBeGreaterThan(0)
  await expect.poll(async () => await elementTop(input.firstRow)).toBeLessThan(rowBefore - 100)

  // THEN: the header is still on screen and is what the reader sees there —
  // not covered by the console's own top bar, which a header that merely
  // slid under it would be.
  //
  // POLLED, not read once: the rows move the instant `scrollTop` is set, but
  // the pin that holds the header is placed by the scroll event, which fires
  // with the next rendered frame. A single read can land in that one
  // unpainted frame, which no reader ever sees. A header that really scrolls
  // away never comes back, so the poll still fails on it.
  await expect
    .poll(async () => await elementTop(input.header), {
      message: 'the column heads scrolled away with the rows',
    })
    .toBeGreaterThanOrEqual(0)
  const headerAfter = await elementTop(input.header)
  expect(headerAfter, 'the column heads scrolled away with the rows').toBeGreaterThanOrEqual(0)
  expect(headerAfter).toBeLessThanOrEqual(headerBefore + 1)
  expect(
    await input.header.evaluate((head) => {
      const box = head.getBoundingClientRect()
      const hit = document.elementFromPoint(box.left + 24, box.top + box.height / 2)
      return hit !== null && head.contains(hit)
    }),
    'the column heads are under something else'
  ).toBe(true)
  await scrollAroundGrid(input.grid, 0)
}

/** The viewport-relative top edge of one element, as a number a comparison can use. */
async function topOf(locator: Locator, name: string): Promise<number> {
  const box = await locator.boundingBox()
  expect(box, `'${name}' is not rendered, so its position says nothing`).not.toBeNull()
  return Math.round(box?.y ?? Number.NaN)
}

/**
 * Assert that the named regions survive a scroll of the console's content column.
 *
 * Three regions are fixed — the sidebar's header, the sidebar's operator menu, and the
 * breadcrumb bar — and, on a kit page, the navigation column is pinned beside them. All
 * four claims are one sentence: the reader scrolls `#admin-surface-content` and this
 * element does not move.
 *
 * ─── IT ASSERTS BEHAVIOUR, NOT COORDINATES ─────────────────────────────────
 *
 * Each region is measured before and after and compared against ITSELF. No
 * expected `y` is passed in and none should be: the bar's height, the sidebar's
 * padding and the viewport all move the real numbers, and a spec carrying a
 * literal `104` fails the day a breadcrumb wraps to a second line — reporting a
 * layout change as a pinning regression.
 *
 * ─── THE TWO CONTROLS ARE NOT OPTIONAL ─────────────────────────────────────
 *
 * `moves` is an element that MUST travel. Without it every assertion here passes
 * on a page that never scrolled, which is the most likely way this quietly stops
 * testing anything. It is POLLED rather than read once, which also serves as the
 * settle: the comparisons below run only once the scroll has landed.
 *
 * The second control is the document itself, asserted still at zero. If the
 * shell ever loses `overflow-hidden` the whole page scrolls, every region moves
 * together with the content, and a before/after comparison would go green while
 * the reader watched the sidebar slide off the top of the screen.
 *
 * ─── AND WHY THE DEFAULT DISTANCE IS A FRACTION, NOT A NUMBER ──────────────
 *
 * A `sticky` region is bounded by its own frame and legitimately releases at the
 * bottom of it — which on a SHORT page is only a few thousand pixels down.
 * A `button` type page bottoms out around 3,000px and its pinned column steps from 104
 * to 72, while a `table` page has 39,000 and holds. A fixed 3,000 therefore reports
 * correct CSS as a regression on half the corpus.
 *
 * So the default is half of whatever the column actually has, which is deep
 * enough to catch the defect this exists for, a column that leaves the window with the
 * scroll, and never the last pixel of the frame. A caller with a region that is
 * genuinely fixed rather than sticky (the sidebar, the bar: they live outside the
 * scroller and cannot move at any offset) may pass a literal.
 *
 * @param input.regions - what must not move, each named for the failure message.
 * @param input.moves - an element inside the scrolling column that must.
 * @param input.by - how far to scroll; default half the column's own range.
 */
export async function expectFixedThroughContentScroll(
  page: Page,
  input: {
    readonly regions: readonly { readonly name: string; readonly locator: Locator }[]
    readonly moves: Locator
    readonly by?: number
  }
): Promise<void> {
  const before = await Promise.all(
    input.regions.map(async (region) => await topOf(region.locator, region.name))
  )
  const movesBefore = await topOf(input.moves, 'the moving control')

  const available = await page
    .locator(ADMIN_CONTENT_SCROLLER)
    .evaluate((element) => element.scrollHeight - element.clientHeight)
  expect(
    available,
    'the content column has nothing to scroll, so nothing below is a test of anything'
  ).toBeGreaterThan(0)

  const reached = await page.locator(ADMIN_CONTENT_SCROLLER).evaluate(
    (element, target) => {
      element.scrollTop = target
      return element.scrollTop
    },
    input.by ?? Math.floor(available / 2)
  )
  expect(
    reached,
    'the content column did not scroll at all, so nothing below is a test of anything'
  ).toBeGreaterThan(0)

  // THE FIRST CONTROL, polled so that it doubles as the wait for the scroll to
  // land. Half the achieved distance, not all of it: a sticky element INSIDE the
  // content legitimately travels less than the full scroll.
  await expect
    .poll(async () => await topOf(input.moves, 'the moving control'), {
      message: 'the content did not travel with its own scrollbar',
    })
    .toBeLessThan(movesBefore - reached / 2)

  // THE SECOND CONTROL: the document is still where it was, which is what makes
  // "this region did not move" a statement about the region rather than about a
  // page on which nothing moved.
  expect(
    await page.evaluate(() => document.documentElement.scrollTop),
    'the document itself scrolled — the shell has lost its fixed viewport frame'
  ).toBe(0)

  const after = await Promise.all(
    input.regions.map(async (region) => await topOf(region.locator, region.name))
  )
  const moved = input.regions
    .map((region, index) => ({ name: region.name, from: before[index], to: after[index] }))
    .filter((region) => region.from !== region.to)
  expect(
    moved,
    `a fixed region scrolled away with the content: ${moved
      .map((region) => `${region.name} ${String(region.from)} -> ${String(region.to)}`)
      .join(', ')}`
  ).toEqual([])
}

// ============================================================================
// THE BREATHING-ROOM PROBES.
//
// They all measure ONE mechanism. `buildEmptyElementStyles`
// (`src/presentation/render/props/props-builder.ts`) stamps an inline
// `style="min-height:1px;min-width:1px;display:inline-block"` on every contentless
// component reference. An INLINE `display` beats a class, so a recipe asking for
// `inline-flex` + `items-center` + `gap-1` gets a box that is not a flex container at
// all: the alignment properties stay in the computed style and go inert, and `gap`
// computes to its declared pixels and PAINTS NOTHING.
//
// So the initials of an avatar can sit off their circle's centre, and two key caps, a
// swatch and its label, or a preview's three lines can touch edge to edge, while every
// computed `gap` reads right.
//
// These probes therefore read GEOMETRY and never a class name or an inline
// style: the defect is the painted result, and an implementation that reaches
// the same result another way is a correct implementation, not a failure.
// ============================================================================

/** A bounding box that must exist, with the element named if it does not. */
const boxOf = async (locator: Locator, what: string): Promise<DOMRect> => {
  const box = await locator.boundingBox()
  expect(box, `${what} has no bounding box — it did not render`).not.toBeNull()
  return box as DOMRect
}

/**
 * The five computed channels a state cell, or a hover, can actually change.
 *
 * Read as ONE object so a criterion can compare two cells wholesale
 * (`expect(after).toEqual(before)`) instead of asserting five properties and
 * silently omitting the sixth. The set is closed on purpose: these are the
 * channels the `link` and `button-group` recipes and the state vocabulary
 * between them paint, and a criterion asserting "nothing changed" over a channel nobody
 * paints would be a slower way of asserting nothing.
 */
export interface Paint {
  readonly color: string
  readonly background: string
  readonly textDecorationLine: string
  readonly textDecorationColor: string
  readonly boxShadow: string
}

/** Every painted channel of one element, in one round trip. */
export const paintOf = (locator: Locator): Promise<Paint> =>
  locator.evaluate((element) => {
    const style = globalThis.getComputedStyle(element)
    return {
      color: style.color,
      background: style.backgroundColor,
      textDecorationLine: style.textDecorationLine,
      textDecorationColor: style.textDecorationColor,
      boxShadow: style.boxShadow,
    }
  })

/**
 * Put the pointer over an element BY COORDINATES, not by `locator.hover()`.
 *
 * `locator.hover()` runs Playwright's actionability checks, one of which is
 * "receives pointer events". An inert control expresses itself with
 * `pointer-events: none` — so the very property a disabled-state criterion
 * exists to confirm is the one that would make `hover()` throw, and the test
 * would fail for the right reason with the wrong message, or be written to
 * avoid the check and then assert nothing.
 *
 * Moving the mouse to the element's centre asks the browser the question
 * directly: the CSS `:hover` rule matches, or it does not.
 *
 * ─── AND IT SCROLLS FIRST, WHICH IS NOT A CONVENIENCE ──────────────────────
 *
 * `page.mouse.move` takes VIEWPORT coordinates. An element below the fold has a
 * bounding box whose `y` is outside the viewport, so the pointer lands on
 * whatever is at that position — usually nothing — and the element under test
 * is never hovered. It then reads exactly like an element that answers a
 * pointer with nothing, which is the failure a hover criterion is built to
 * report.
 *
 * So the scroll belongs HERE rather than at one call site: every caller wants
 * the pointer genuinely over the element, and a caller that forgets gets a
 * false accusation rather than an error.
 *
 * `scrollIntoViewIfNeeded()` is safe for the inert controls this helper exists
 * for. Its actionability checks are `visible` and `stable` only — it does NOT
 * wait for "receives pointer events" or "enabled", so a `pointer-events: none`
 * control scrolls into view like any other and the whole reason this helper
 * avoids `locator.hover()` survives intact.
 */
export const moveMouseOver = async (page: Page, locator: Locator): Promise<void> => {
  await locator.scrollIntoViewIfNeeded()
  const box = await boxOf(locator, 'the element the pointer was moved over')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  // One frame, so a `transition-colors` recipe has resolved before it is read.
  await page.waitForTimeout(250)
}

// ============================================================================
// THE TWO CONSOLE CHROME GESTURES THAT ARE NOT WHAT THEY LOOK LIKE.
//
// Both are shared rather than re-derived per file for the same reason: each has an
// obvious spelling that is silently wrong, and four spec files reach for them. One
// definition is what stops the next change from breaking four files independently.
// ============================================================================

/**
 * The console's language control: the design system's Select, so this is its
 * TRIGGER (role `combobox`, carrying the field's name as `data-name`) — what a
 * reader sees, opens and hears described.
 *
 * The `profile-language` testid names the FORM, not this. A form FIELD carries
 * no `props` bag — the schema enumerates its accepted keys and `props` is not
 * among them — so no testid can be put on the control itself. Its option VALUES
 * are locales (`en-US` / `fr-FR`) rather than codes: that is what
 * `$session.language` reads back, so the control re-opens on what it last saved.
 */
export const CONSOLE_LANGUAGE_SELECT = '[role="combobox"][data-name="language"]'

/** The form control named after the field, holding the language the Select holds. */
export const CONSOLE_LANGUAGE_VALUE = '[name="language"]'

/** The label each console locale is offered under. */
const CONSOLE_LANGUAGE_LABELS: Readonly<Record<string, string>> = {
  'en-US': 'English',
  'fr-FR': 'Français',
}

/** Take `locale` in the console's language Select: open it, then take the option by its name. */
export async function chooseConsoleLanguage(page: Page, locale: string): Promise<void> {
  await page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_SELECT).click()
  await page
    .getByRole('listbox')
    .getByRole('option', { name: CONSOLE_LANGUAGE_LABELS[locale] ?? locale, exact: true })
    .click()
}

/**
 * The languages the console's language Select offers, by name: it is opened,
 * read and closed again with Escape, which chooses nothing and sends nothing.
 */
export async function consoleLanguageOptions(page: Page): Promise<readonly string[]> {
  const trigger = page.getByTestId('profile-language').locator(CONSOLE_LANGUAGE_SELECT)
  await trigger.click()
  const options = page.getByRole('listbox').getByRole('option')
  await expect(options.first()).toBeVisible()
  const names = await options.allTextContents()
  await page.keyboard.press('Escape')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  return names.map((name) => name.trim())
}

/**
 * Choose the console's language on `/_admin/profile` AND save it.
 *
 * The row is an endpoint form, and it can commit two ways: on its own submit button, or — when the
 * row declares `submitOn: 'change'` — by the choice itself, with no button drawn. This helper
 * serves both, because its callers are about TRANSLATION, not about how the row commits: it
 * chooses the option, presses the row's submit only if the row still draws one, and waits for the
 * reload either way. Whether the row draws a button is `ADMIN-DASHBOARD-PROFILE-023`'s criterion,
 * and `-025` is the one that saves by the choice alone.
 *
 * A submit, when there is one, is found by TYPE inside the language form, and both halves of that
 * are load-bearing. Scoped to the form, because the settings list has one submit
 * per row and six of them on the page. By `type="submit"` rather than by the
 * word "Save", because this helper's every caller is a spec about TRANSLATION, and on a French
 * console the button reads "Enregistrer". A spec that locates a control by copy cannot assert that
 * the copy changed.
 *
 * Returns once the RELOAD this row performs has landed and the new document
 * shows the saved locale, which is what makes a following `page.request.get` a
 * read of a settled server rather than a race with an in-flight `POST`.
 *
 * The caller is responsible for being on the profile page already: several
 * callers arrive there by an SPA swap, which is their own subject.
 */
export async function saveConsoleLanguage(page: Page, locale: string): Promise<void> {
  // WAIT OUT THE SESSION FILL BEFORE TOUCHING THE CONTROL, or this silently
  // saves the WRONG language.
  //
  // The select's value is not in the served bytes: `defaultValue:
  // '$session.language'` ships as a TEMPLATE and `hydrateSessionBindings` fills
  // it client-side, after `GET /api/auth/get-session` answers. A choice
  // that lands before that fill is simply OVERWRITTEN by it — the helper then
  // submits whatever the session held, the row reports success, and the test
  // reads a language nobody chose. It fails as "the console did not switch",
  // which is the wrong end of the defect entirely, and it fails intermittently,
  // because whether the fill wins is a race with the network.
  //
  // The identity line is the barrier: `hydrateSessionBindings` resolves ONE
  // session and then fills texts, avatars and control values in a single
  // synchronous pass, texts first. So an identity line with text means the
  // values in that same pass are already set, and the select is ours to change.
  await expect(page.getByTestId('profile-identity-email')).not.toHaveText('')

  const form = page.getByTestId('profile-language')
  const select = form.locator(CONSOLE_LANGUAGE_VALUE)
  const submit = form.locator('button[type="submit"]')
  const sendsOnChange = (await submit.count()) === 0

  // THE BARRIER IS THE RELOAD, and it is armed BEFORE the gesture that sends —
  // the choice itself on a row that sends on change, the click otherwise.
  //
  // This row's `onSuccess` is `{ type: 'toast', reload: true }` and names no
  // `status` target — `FetchSuccessResponseSchema` refuses the two together,
  // because the reload destroys the document a status region would live in. So
  // `#profile-language-status` never fills, and waiting on it could only ever time out:
  // the node is kept as `PROFILE-005`'s negative control and reporting nothing is its
  // whole job.
  //
  // `window.location.reload()` runs in `applyFetchSuccessEffects` and ONLY on a
  // 2xx, so a new document arriving is itself evidence the save was accepted — which is
  // exactly the barrier a caller needs. The listener is created before the click
  // because the `POST` can resolve inside a few milliseconds, and a promise made
  // afterwards would wait for a second reload that never comes.
  const reloaded = page.waitForEvent('load')
  await chooseConsoleLanguage(page, locale)
  if (!sendsOnChange) {
    // Prove the choice took before sending it. This is the assertion that names the
    // race above. (On a row that sends on change the choice is already on its way, and
    // the reload below is the proof.)
    await expect(select).toHaveValue(locale)
    await submit.click()
  }
  await reloaded

  // AND THE ROUND TRIP IS PROVEN RATHER THAN ASSUMED. A reload on its own says
  // a document arrived; it does not say the server kept anything. The select on
  // the NEW document is filled from `$session.language` — from what
  // `GET /api/auth/get-session` reads off the operator's own row — so its value
  // is the PERSISTED choice and not the one this helper typed a moment ago. The
  // document that carried the typed value is gone, so this cannot be satisfied
  // by the state the click left behind.
  //
  // It is also the hydration barrier for the new page, for the reason the top
  // of this function gives at length: the value ships as a template and is
  // filled client-side, so a caller reading the console immediately after a
  // bare reload would race the very fill this asserts.
  await expect(select).toHaveValue(locale)
}

/**
 * Open the operator menu, and wait out hydration while doing it.
 *
 * `data-testid="operator-menu"` names the island's WRAPPING DIV, not its
 * trigger — `island-overlay-components.tsx` puts the testid on the `<div>` and
 * the trigger inside — and the pre-hydration placeholder is a **disabled**
 * button. So clicking the wrapper is always "actionable" and does nothing at all
 * until the island has mounted: a race, and one that reads as the menu being
 * broken rather than as the click being early.
 *
 * Clicking the BUTTON makes Playwright's own actionability check wait for it to
 * be enabled, so hydration is the barrier rather than a guessed timeout.
 */
export async function openOperatorMenu(page: Page): Promise<void> {
  await page.getByTestId('operator-menu').getByRole('button').first().click()
}

/**
 * Open the run history's Filters panel and return it.
 *
 * The runs toolbar keeps (DEC-1300) its search and the automation filter in view, and the
 * trigger, status, period and routine-run filters live in a panel the Filters button opens.
 * The trigger is read as the toolbar's one popover trigger because the button's word follows
 * the operator's language (Filters, Filtres). A panel already open is returned as it is, so a
 * spec may call this before each filter it uses.
 */
export async function openRunFilters(page: Page): Promise<Locator> {
  const panel = page.getByTestId('runs-filters-panel')
  if (await panel.isVisible()) return panel
  await page.getByTestId('admin-toolbar-row').locator('[data-slot="popover-trigger"]').click()
  await expect(panel).toBeVisible()
  return panel
}

/**
 * A sidebar row, drawn: its group opened first when it is shut.
 *
 * Each named group of the console's sidebar folds behind its label (DEC-1689
 * point 10): only the group holding the current page, or one carrying a
 * failure count, opens on arrival. A spec about a row, not about the folding,
 * reaches it through here. The label is drawn disabled until its island wires
 * it, and a count may open the group between a read and a press, hence the
 * retry.
 */
export async function revealSidebarRow(page: Page, testid: string): Promise<Locator> {
  const sidebar = page.getByTestId('admin-sidebar')
  const row = sidebar.getByTestId(testid)
  const trigger = sidebar
    .locator('[data-sidebar-collapsible]')
    .filter({ has: page.getByTestId(testid) })
    .locator('[data-slot="collapsible-trigger"]')
  await expect(async () => {
    if (
      !(await row.isVisible()) &&
      (await trigger.count()) === 1 &&
      (await trigger.isEnabled()) &&
      (await trigger.getAttribute('aria-expanded')) !== 'true'
    ) {
      await trigger.click()
    }
    await expect(row).toBeVisible({ timeout: 1000 })
  }).toPass()
  return row
}

/** Open one named group of the console's sidebar, by its label. */
export async function openSidebarGroup(page: Page, label: string): Promise<void> {
  const trigger = page
    .getByTestId('admin-sidebar')
    .getByRole('button', { name: label, exact: true })
  await expect(trigger).toBeEnabled()
  await expect(async () => {
    if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
    await expect(trigger).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 })
  }).toPass()
}
