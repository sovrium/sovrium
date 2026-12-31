/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs for the Native Admin Dashboard responsive behavior.
 *
 * Source story: docs/user-stories/as-business-admin/admin/console/dashboard/responsive.md
 * Source: src/admin/config/components/console-shell.ts
 *
 * The shell must collapse its sidebar behind a menu button ("Menu") at small
 * viewports and keep the desktop sidebar at wide widths, where the operator can
 * fold it to an icon strip with its fold control ("Toggle sidebar"). Assertions
 * are STRUCTURAL, taken at the two viewports (desktop 1440×900, mobile 390×844):
 * which landmarks are visible or hidden, and what the menu button reveals. The
 * frame is the library `console-shell` block — shadcn's sidebar that collapses to
 * icons, with a sticky header across the content column. No snapshot assertion.
 *
 * The dashboard is a pure operational Data console (config code-only, ADR-022):
 * the sidebar is one navigation landmark (`navigation 'Console'`) holding the
 * groups an operator watches, and nothing that edits the config.
 *
 * ─── THE CHROME'S GEOMETRY IS PART OF THIS US, NOT A SEPARATE ONE ──────────
 *
 * `-004` .. `-006` extend the two-posture story into the chrome bar itself: it
 * is ONE height and ONE gutter at every width, and the menu button appears
 * exactly below the `md` breakpoint. They live here rather than in a new file because
 * they are the same claim the file already makes — "the shell reflows, and
 * every surface inherits the frame" — measured on the frame rather than on
 * which landmarks are visible. They are MEASURED (computed box metrics), not
 * snapshotted: a number is the more direct reading of a geometry claim.
 */

import { itemTitled } from '@/specs/admin/_items'
import { bootAndSignInConsole, saveConsoleLanguage } from '@/specs/admin/console/_helpers'
import { test, expect } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Dashboard Admin' }

const responsiveApp = {
  name: 'admin-dashboard-responsive-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'contacts', fields: [{ name: 'email', type: 'single-line-text' }] }],
  // One reusable component, so `/design-system/components` is served (it
  // requires `components`) and draws the nav column -008 measures.
  components: [
    {
      name: 'site-header',
      type: 'container',
      children: [{ type: 'text', element: 'h2', content: 'Responsive Wordmark' }],
    },
  ],
} as const

const DESKTOP = { width: 1440, height: 900 }
const MOBILE = { width: 390, height: 844 }

/**
 * The four widths the console's chrome is held at.
 *
 * 375 is the narrowest phone still worth supporting; 768 is the `md` breakpoint
 * EXACTLY, which is the one width where an off-by-one in the menu button's
 * `md:hidden` shows up; 1024 and 1440 are the two desktop postures. A pair of
 * widths would prove the two postures exist; four prove the transition between
 * them happens where it is declared to.
 */
const CHROME_WIDTHS = [375, 768, 1024, 1440] as const

/**
 * The console's ONE bar height, in CSS pixels, border included.
 *
 * ─── WHY A SINGLE NUMBER RATHER THAN A PER-WIDTH TABLE ─────────────────────
 *
 * The chrome bar is the only vertical chrome a surface pays before its own
 * content, and the whole argument for keeping it at 48px (the `h-12` sticky header,
 * shadcn's dashboard-01 height) is that the
 * console has ONE header row. A bar that is 48px on a laptop and
 * something else on a phone is not one row — it is two designs sharing a
 * selector, and the number a reader would then quote is whichever width they
 * happened to measure at.
 *
 * So this is asserted as one constant across every width, and a width that
 * disagrees fails NAMING ITSELF rather than being absorbed into a tolerance.
 */
const CHROME_BAR_HEIGHT_PX = 48

/**
 * The console's gutter, in CSS pixels — the same 16 at the bar's end and on
 * both sides of the body.
 *
 * A console is read at the density of its data, and every pixel of air on each side of
 * a grid is one the grid does not get. The bar carries its own copy so its hairline
 * runs edge to edge; the scrolling column carries none, so a rule that stopped short
 * would read as an underline belonging to the breadcrumb rather than as the lid of the
 * chrome.
 *
 * The bar's START is the one edge that does not carry it: the sidebar's control
 * (the fold control at and above `md`, the menu button below it) sits there, so
 * the bar reserves room for it rather than a gutter. `-005` reads that edge as
 * "the control is inside the bar and the breadcrumb starts after it".
 */
const CHROME_GUTTER_PX = 16

/**
 * The BODY's horizontal gutter at a viewport width: the one body frame, `px-4 lg:px-6`,
 * on every console page — 16px below Tailwind's `lg` (1024px), 24px from it up. The
 * chrome bar keeps its own 16px offset, so the two are asserted separately and never as
 * equal.
 */
const bodyGutterAt = (width: number): number => (width >= 1024 ? 24 : CHROME_GUTTER_PX)

/**
 * The folded sidebar's width, in CSS pixels — the icon strip the operator folds
 * the sidebar into with its fold control (or Ctrl/Cmd+B).
 *
 * `48` is shadcn's `--sidebar-width-icon: 3rem`, not a number derived from what
 * the icons happen to measure. It is written down because it is the difference
 * between an icon strip and a narrow sidebar: at 48 the labels cannot be drawn
 * at all, which is what `-010` reads back, while at 120 a build could clip them
 * and still look deliberate.
 *
 * The sidebar never narrows on its own at any width — folding is the operator's choice,
 * and it is remembered.
 */
const ICON_STRIP_WIDTH_PX = 48

/** The expanded sidebar's width, in CSS pixels — shadcn's `--sidebar-width: 16rem`. */
const EXPANDED_SIDEBAR_WIDTH_PX = 256

/**
 * Every destination the console's nav offers THIS host, and how many there are.
 *
 * Written down rather than read off the page, because "the icon strip kept its
 * rows" is the claim: a count derived from the rendered nav agrees with itself at
 * every width including the one where half of it vanished.
 *
 * A row exists only when the host declares its feature, and `responsiveApp`
 * declares auth and one table — so its nav is the home row plus Records,
 * Analytics, the two People & access rows, the three Instance rows and the two
 * Developers rows every host has. They are counted with every row drawn: the
 * icon strip forces every group's region open, since a rail draws no label to
 * press, and the drawer's groups are opened by their labels before the count.
 *
 * The Design group's first row is named `Design system`, so that name is a LINK here.
 */
const CONSOLE_NAV_NAMES = [
  // The home row, outside every group, at `/`. Same destination and same
  // `data-nav-overview` testid, and a name that says what the page is.
  'Overview',
  'Records',
  'Analytics',
  'Users',
  'Access',
  'Environment',
  'Audit log',
  'Changelog',
  // The words the app was taught, drawn on every host
  'Glossary',
  // Footprint, a page of its own, closes the Instance group;
  // it is drawn on every host, since every instance has a footprint
  'Footprint',
  'API',
  'MCP',
  // The Design group's own rows — no "Design system" parent between its heading
  // and them. Its first row is named after the section, Design system.
  'Design system',
  'Foundations',
  'Components',
] as const

/**
 * Open every group of the sidebar. Each named group folds behind its label
 * (DEC-1689 point 10) and only the current page's group, or one carrying a
 * failure count, opens on arrival, so a reading about every row opens the
 * others first. A label is drawn disabled until its island wires it; a count
 * landing between the read and the press may already have opened its group,
 * hence the retry.
 */
const openSidebarGroups = async (page: Page): Promise<void> => {
  const triggers = page
    .getByTestId('admin-sidebar')
    .locator('nav [data-slot="collapsible-trigger"]')
  await expect(triggers.first()).toBeVisible()
  await expect(
    page.getByTestId('admin-sidebar').locator('nav [data-slot="collapsible-trigger"]:disabled')
  ).toHaveCount(0)
  for (const trigger of await triggers.all()) {
    await expect(async () => {
      if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
      await expect(trigger).toHaveAttribute('aria-expanded', 'true', { timeout: 1000 })
    }).toPass()
  }
}

const CONSOLE_NAV_LINK_COUNT = CONSOLE_NAV_NAMES.length

/**
 * The floors that separate a DRAWN label from an `sr-only` one.
 *
 * An `sr-only` node measures 1x1. These are deliberately far above that rather
 * than at `> 1`: the point of the drawn reading is that a sighted reader can
 * READ the word, and a 3px sliver would satisfy `> 1` while being just as
 * unreadable as the clip. On the console's own nav the home row's label is ~60px wide
 * drawn and 0px folded, and a group heading fills the 240px the 256px sidebar leaves
 * inside its gutters.
 */
const DRAWN_LABEL_MIN_WIDTH_PX = 40
const DRAWN_HEADING_MIN_WIDTH_PX = 100

/**
 * The chrome bar, the scrolling content column, and the body block inside it.
 *
 * Every number is read off BOXES, never a computed style: a gutter is how far
 * inside an element's own border box its first (left) and last (right) drawn
 * content starts and ends. A 1px box — a screen-reader-only node, clipped with
 * a -1px margin — is not drawn content and is skipped.
 */
const chromeGeometry = async (page: Page) =>
  page.evaluate(() => {
    const insets = (el: Element): { left: number; right: number } | null => {
      const box = el.getBoundingClientRect()
      const innerLeft = box.left + el.clientLeft
      const innerRight = innerLeft + el.clientWidth
      const drawn = [...el.children]
        .map((child) => child.getBoundingClientRect())
        .filter((child) => child.width > 1 && child.height > 1)
      if (drawn.length === 0) return null
      return {
        left: Math.round(Math.min(...drawn.map((child) => child.left)) - innerLeft),
        right: Math.round(innerRight - Math.max(...drawn.map((child) => child.right))),
      }
    }
    const bar = document.querySelector('[data-testid="design-system-topbar"]')
    const scroller = document.querySelector('#admin-surface-content')
    if (!bar || !scroller) return null
    const body = [...scroller.children].find((child) => child !== bar)
    const barInsets = insets(bar)
    const bodyInsets = body === undefined ? null : insets(body)
    return {
      barHeight: Math.round(bar.getBoundingClientRect().height),
      barInsetLeft: barInsets?.left ?? null,
      barInsetRight: barInsets?.right ?? null,
      barIsDirectChildOfScroller: bar.parentElement === scroller,
      bodyInsetLeft: bodyInsets?.left ?? null,
      bodyInsetRight: bodyInsets?.right ?? null,
      documentOverflowX:
        document.documentElement.scrollWidth - document.documentElement.clientWidth,
      scrollerOverflowX: scroller.scrollWidth - scroller.clientWidth,
    }
  })

/**
 * A comfortable reading width, in CSS pixels (Tailwind's `max-w-5xl`). No page is
 * capped at it; it is the control `-015` measures against — a column wider than it.
 */
const DOCUMENT_WIDTH_PX = 1024

/**
 * The body block's box against the scrolling column it sits in, plus the
 * widths of the body's own blocks and of the widest table inside it.
 *
 * The body is the scrolling column's first child that is not the chrome bar —
 * the same block {@link chromeGeometry} reads the gutters of. Its direct
 * children are the page's blocks: a 1px `sr-only` header is not a drawn block
 * and is skipped.
 */
const bodyWidthGeometry = async (page: Page) =>
  page.evaluate(() => {
    const scroller = document.querySelector('#admin-surface-content')
    const bar = document.querySelector('[data-testid="design-system-topbar"]')
    if (!scroller) return null
    const body = [...scroller.children].find((child) => child !== bar)
    if (!body) return null
    const column = scroller.getBoundingClientRect()
    const box = body.getBoundingClientRect()
    const tables = [
      ...body.querySelectorAll(
        'table, [role="grid"], [role="table"], [data-component-type="data-table"]'
      ),
    ].map((table) => table.getBoundingClientRect().width)
    return {
      columnLeft: Math.round(column.left + scroller.clientLeft),
      columnWidth: scroller.clientWidth,
      bodyLeft: Math.round(box.left),
      bodyWidth: Math.round(box.width),
      blockWidths: [...body.children]
        .map((child) => child.getBoundingClientRect())
        .filter((child) => child.width > 1 && child.height > 1)
        .map((child) => Math.round(child.width)),
      widestTable: tables.length === 0 ? null : Math.round(Math.max(...tables)),
    }
  })

/**
 * The sidebar control at the bar's start — the fold control at and above `md`,
 * the menu button below it — read against the bar and its breadcrumb.
 *
 * Whichever of the two is drawn at this width is measured; the other is
 * `display: none` and has no box. `null` when neither is drawn, which is itself
 * a failure: the bar's start would then be reserved for nothing.
 */
const barStartControl = async (page: Page) => {
  const bar = await page.getByTestId('design-system-topbar').boundingBox()
  const crumbs = await page.getByTestId('breadcrumb').boundingBox()
  // Only the DRAWN control is measured: `boundingBox()` waits for an element
  // that is not in the document at all, so each is filtered to the visible one
  // first and read only when it exists.
  const drawn = async (name: string) => {
    const control = page.getByRole('button', { name, exact: true }).filter({ visible: true })
    return (await control.count()) === 0 ? null : control.first().boundingBox()
  }
  const control = (await drawn('Toggle sidebar')) ?? (await drawn('Menu'))
  if (bar === null || crumbs === null || control === null) return null
  return {
    insideBar:
      control.x >= bar.x &&
      control.x + control.width <= bar.x + bar.width &&
      control.y >= bar.y &&
      control.y + control.height <= bar.y + bar.height,
    clearsBreadcrumb: control.x + control.width <= crumbs.x,
  }
}

/**
 * Where a pinned column comes to REST once the content column has scrolled
 * past it: its top edge below the scroller's top. That is the sticky offset as
 * a reader sees it, read off boxes rather than off the `top` declaration.
 *
 * A page whose content fits the window never scrolls, and there a pinned
 * column's natural place (bar + gutter) is indistinguishable from its pin. So
 * the measurement lengthens the column's own row with a temporary 3000px
 * spacer, scrolls the content column 1000px — far past any natural place, far
 * short of the row's end — reads the edge, and removes the spacer.
 * `scrolled` is how far the column actually moved, the control that keeps the
 * reading from being the natural place after all.
 */
const pinnedEdge = async (page: Page, testId: string) =>
  page.evaluate((id) => {
    const scroller = document.querySelector('#admin-surface-content')
    const pinned = document.querySelector(`[data-testid="${id}"]`)
    const row = pinned?.parentElement
    if (!scroller || !pinned || !row) return null
    const spacer = document.createElement('div')
    spacer.style.cssText = 'height:3000px;width:1px;flex:none'
    row.append(spacer)
    try {
      scroller.scrollTop = 1000
      return {
        scrolled: scroller.scrollTop,
        offset: Math.round(
          pinned.getBoundingClientRect().top - scroller.getBoundingClientRect().top
        ),
      }
    } finally {
      spacer.remove()
      scroller.scrollTop = 0
    }
  }, testId)

test.describe('US-ADMIN-CONSOLE-DASHBOARD-RESPONSIVE: sidebar collapse and content reflow', () => {
  test(
    'ADMIN-DASHBOARD-RESPONSIVE-001: at desktop width the Data-nav sidebar is visible',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted app at desktop width, admin signed in
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await page.setViewportSize(DESKTOP)

      // WHEN: the admin opens the shell
      await page.goto('/_admin')

      // THEN: the desktop Data-nav sidebar renders alongside the content
      await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
      await expect(page.getByRole('main')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-002: at mobile width the desktop sidebar is hidden behind a burger toggle',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted app at mobile width
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await page.setViewportSize(MOBILE)

      // WHEN: the admin opens the shell
      await page.goto('/_admin')

      // THEN: the desktop sidebar is collapsed and a burger toggle is shown
      await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible()
      await expect(page.getByRole('navigation', { name: 'Console' })).toBeHidden()
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-003: opening the burger reveals the Data-nav sidebar in a drawer',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted app at mobile width with the collapsed sidebar
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await page.setViewportSize(MOBILE)
      await page.goto('/_admin')

      // WHEN: the admin opens the burger menu
      await page.getByRole('button', { name: 'Menu', exact: true }).click()

      // THEN: the Data-nav sidebar appears in the drawer
      await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-004: the chrome bar is ONE height — 48px, border included — at every width',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted console with an admin signed in
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)

      // WHEN/THEN: the bar is measured at each of the four widths.
      //
      // A measured height rather than a class assertion: `h-12` says what the
      // author asked for, and the number a reader sees is what
      // the box model produced from it. The two diverge the moment a child is
      // taller than the bar and the bar's height is a MINIMUM — which is
      // exactly the failure mode a fixed header invites, because the control
      // that grows is usually one that only exists at one breakpoint.
      for (const width of CHROME_WIDTHS) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto('/_admin/users')
        const geometry = await chromeGeometry(page)
        expect(geometry, `no chrome bar at ${width}px`).not.toBeNull()
        expect(geometry?.barHeight, `chrome bar height at ${width}px`).toBe(CHROME_BAR_HEIGHT_PX)

        // AND: it is still a DIRECT child of the scrolling column. `sticky
        // top-0` pins to the nearest scrolling ancestor, so a wrapper inserted
        // between them would leave the bar pinned to a box that itself scrolls
        // away — visually identical until the page is long enough to scroll.
        expect(geometry?.barIsDirectChildOfScroller, `bar parentage at ${width}px`).toBe(true)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-005: the end of the bar keeps a 16px gutter and the body takes 16px below 1024px and 24px from it up, the start of the bar holds the sidebar control clear of the breadcrumb, nothing overflows horizontally at any width, and only the content column scrolls',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted console with an admin signed in
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)

      // WHEN/THEN: the gutters are measured at each width.
      //
      // BOTH boxes, not either: the bar pads itself so its hairline reaches the
      // edges, and the body pads itself because the scroller between them pads
      // nothing. They differ from 1024px up — the body widens to 24px there (`lg:px-6`) while
      // the bar keeps 16 — so each is held to its own value. Assert only one of the three and
      // the arrangement can silently become "the scroller pads, the bar does not" — which
      // draws a rule that stops 16px short on each side and reads as an underline under the
      // breadcrumb rather than as the lid of the chrome.
      for (const width of CHROME_WIDTHS) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto('/_admin/users')
        const geometry = await chromeGeometry(page)
        expect(geometry, `no chrome bar at ${width}px`).not.toBeNull()

        expect(geometry?.barInsetRight, `bar right gutter at ${width}px`).toBe(CHROME_GUTTER_PX)
        expect(geometry?.bodyInsetLeft, `body left gutter at ${width}px`).toBe(bodyGutterAt(width))
        expect(geometry?.bodyInsetRight, `body right gutter at ${width}px`).toBe(
          bodyGutterAt(width)
        )

        // AND: the bar's START is where the sidebar's control sits — the fold
        // control at and above `md`, the menu button below it — so it carries no
        // gutter of its own. Read as "the control is inside the bar, and the
        // breadcrumb begins after it" rather than as a number: the reserved room
        // is the control's, and the defect it guards is a control drawn over
        // the first crumb, or floating outside the bar it belongs to.
        const start = await barStartControl(page)
        expect(start, `no sidebar control at the bar's start at ${width}px`).not.toBeNull()
        expect(start?.insideBar, `sidebar control inside the bar at ${width}px`).toBe(true)
        expect(start?.clearsBreadcrumb, `sidebar control clears the breadcrumb at ${width}px`).toBe(
          true
        )

        // AND: nothing is pushed off the side. A console is a fixed-viewport
        // app frame, so a horizontal document scrollbar is not a cosmetic
        // defect — it means the frame itself stopped fitting the window, and
        // the sidebar or the bar is partly unreachable. Measured on the
        // document AND on the scrolling column, because a wide grid overflows
        // the column while the document stays clean.
        expect(geometry?.documentOverflowX, `document overflow at ${width}px`).toBe(0)
        expect(geometry?.scrollerOverflowX, `content column overflow at ${width}px`).toBe(0)
      }

      // AND: the console scrolls in ONE place. The window itself never scrolls —
      // a second, document-level scrollbar behind the content column runs past
      // the page's end and moves the whole frame — while a page longer than the
      // window scrolls inside its content column. The Overview, then a long
      // reference page, whose column overflowing is the control that the
      // window's stillness is not just a short page.
      await page.setViewportSize(DESKTOP)
      for (const path of ['/_admin', '/_admin/api']) {
        await page.goto(path)
        await expect(page.getByTestId('design-system-topbar')).toBeVisible()
        const scroll = await page.evaluate(() => {
          const column = document.querySelector('#admin-surface-content')
          return {
            documentHeight: document.documentElement.scrollHeight,
            windowHeight: window.innerHeight,
            columnOverflows: column !== null && column.scrollHeight > column.clientHeight,
          }
        })
        expect(
          scroll.documentHeight,
          `${path}: the window scrolls behind the content column`
        ).toBeLessThanOrEqual(scroll.windowHeight)
        if (path === '/_admin/api') {
          expect(
            scroll.columnOverflows,
            `${path}: the long page does not overflow its column`
          ).toBe(true)
        }
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-006: the burger appears only BELOW the md breakpoint, and the desktop sidebar and its fold control are its exact complement',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted console with an admin signed in
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)

      // WHEN/THEN: the two chrome affordances are read at each width.
      //
      // ─── WHY 768 IS IN THE LIST AND 767 IS NOT ──────────────────────────
      //
      // `md:hidden` takes effect AT 768, not above it, so 768 is the width
      // where an off-by-one in the breakpoint is visible and 1024 is not.
      // -002 and -003 already assert the mobile posture at 390; what this adds
      // is the BOUNDARY, which no pair of comfortable widths can see.
      //
      // The two are asserted as complements rather than independently: a build
      // that showed both at once, or neither, satisfies "the burger is visible
      // at 375" and "the sidebar is visible at 1440" while leaving the operator
      // with two navigations or none.
      //
      // The sidebar is read through its NAVIGATION, not its box: below `md` the
      // box survives as the 1px-high strip the drawer hangs from, so a box
      // reading would call it visible. And the fold control is the desktop
      // sidebar's own affordance — on a phone the menu button takes its place,
      // so the two controls are complements too.
      for (const width of CHROME_WIDTHS) {
        await page.setViewportSize({ width, height: 900 })
        await page.goto('/_admin/users')

        const burger = page.getByRole('button', { name: 'Menu', exact: true })
        const fold = page.getByRole('button', { name: 'Toggle sidebar' })
        const sidebarNav = page.getByRole('navigation', { name: 'Console' })
        const belowMd = width < 768

        if (belowMd) {
          await expect(burger, `burger at ${width}px`).toBeVisible()
          await expect(fold, `fold control at ${width}px`).toBeHidden()
          await expect(sidebarNav, `sidebar at ${width}px`).toBeHidden()
        } else {
          await expect(burger, `burger at ${width}px`).toBeHidden()
          await expect(fold, `fold control at ${width}px`).toBeVisible()
          await expect(sidebarNav, `sidebar at ${width}px`).toBeVisible()
        }
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-007: the mobile drawer navigates INSIDE the /_admin mount, not at the host root',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted console at mobile width, where the sidebar is collapsed
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await page.setViewportSize(MOBILE)
      await page.goto('/_admin')

      // WHEN: the operator opens the burger drawer
      await page.getByRole('button', { name: 'Menu', exact: true }).click()

      // THEN: the drawer's rows point under the mount base.
      //
      // The drawer holds the SAME sidebar the desktop posture shows — it is
      // toggled, not rebuilt — so this could read as redundant with the
      // desktop mount-prefix assertion. It is not: the drawer is the one
      // posture where an operator navigates the console on a device that
      // cannot show the sidebar, and a row that resolved to the host root
      // would drop them out of the console onto the operator's own site with
      // no way back except the URL bar.
      const drawerHrefs = await page
        .locator('[data-testid="admin-sidebar"] nav a[href]')
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))
      // Lower bound first: `every()` over an empty list passes, and a drawer
      // that opened onto nothing is precisely what would produce one.
      expect(drawerHrefs.length).toBeGreaterThan(0)
      for (const href of drawerHrefs) {
        expect(href === '/_admin' || href.startsWith('/_admin/')).toBe(true)
      }

      // AND: following one actually lands inside the console. Users lives in
      // People, which is shut on the landing page, so it is unfolded first.
      await openSidebarGroups(page)
      await page.locator('[data-testid="admin-sidebar"]').getByTestId('data-nav-users').click()
      await expect(page).toHaveURL('/_admin/users')
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-008: everything pinned beside the chrome bar clears it by ONE offset — the shell nav column and the design-system rail share an edge',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted console at a width where BOTH pinned columns exist.
      //
      // 1440 rather than the 1024 the rest of this file is happy at: the shell's
      // nav column appears at `lg` (1024) and the on-this-page rail at `xl`
      // (1280), so 1024 is the one desktop width where only one of the two is
      // drawn — and a comparison with an absent second term proves nothing.
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await page.setViewportSize(DESKTOP)

      // WHEN: the two pinned columns are measured on the two pages that draw
      // them.
      //
      // ─── WHY `components` AND `foundations` --
      //
      // The two offsets are authored in two different config modules —
      // `components/shell.ts` for the column and `pages/design-system/sections.ts` for
      // the rail — and that is the seam a bar-height change breaks. `components` draws
      // the column and no rail; `foundations` draws the rail and no column; so the pair
      // still measures two files against each other rather than one file against
      // itself.
      //
      // Each offset is where the column comes to REST once the content column
      // has scrolled past it — the pin, never the column's natural place (see
      // `pinnedEdge`).
      await page.goto('/_admin/design-system/components')
      await expect(page.getByTestId('design-system-nav-column-scroller')).toBeVisible()
      const navColumnPin = await pinnedEdge(page, 'design-system-nav-column-scroller')

      await page.goto('/_admin/design-system/foundations')
      await expect(page.getByTestId('design-system-rail')).toBeVisible()
      const railPin = await pinnedEdge(page, 'design-system-rail')

      // The control: both pages really scrolled, so each column was pinned.
      expect(navColumnPin?.scrolled, 'the components page never scrolled').toBeGreaterThan(0)
      expect(railPin?.scrolled, 'the foundations page never scrolled').toBeGreaterThan(0)

      // THEN: they clear the bar by the same distance.
      //
      // ─── WHY THIS IS ITS OWN SPEC, AND NOT A DETAIL OF -004 ────────────────
      //
      // The offset is derived from the bar's height, and it is read in two places:
      // `components/shell.ts` for this column and `pages/design-system/sections.ts` for
      // the rail. `-004` measures the bar and would stay green if only one of them
      // followed it: a number copied into two files is not a property of either one,
      // and no assertion about the bar can see the copy that did not follow it.
      //
      // Compared against EACH OTHER rather than against a literal `64px`. The
      // claim is that there is one offset, not that the offset is any
      // particular number — a bar that changes height should move both columns
      // together and leave this spec green, which is precisely the outcome the shared
      // constant makes possible.
      expect(navColumnPin?.offset, 'the shell nav column and the rail pin to different edges').toBe(
        railPin?.offset
      )

      // AND: the offset genuinely clears the bar rather than being two copies of
      // nothing. `top: 0` on both would satisfy the equality above while pinning
      // each column under the bar it is supposed to sit beside.
      const barHeight = (await chromeGeometry(page))?.barHeight ?? 0
      expect(barHeight, 'no chrome bar to clear').toBe(CHROME_BAR_HEIGHT_PX)
      expect(
        railPin?.offset ?? 0,
        'the pinned columns do not clear the chrome bar'
      ).toBeGreaterThanOrEqual(barHeight)
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-009: the operator folds the desktop sidebar to an icon strip with its fold control, the content takes the column back, the fold survives a reload, and Ctrl/Cmd+B unfolds it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted console with an admin signed in, on a laptop-width window
      //
      // ─── WHY A FOLD CONTROL AND NOT A BREAKPOINT ───────────────────────────
      //
      // The `console-shell` block is shadcn's sidebar that collapses to icons: the
      // sidebar keeps its full width at every desktop width, and the OPERATOR folds it,
      // with the "Toggle sidebar" control at the start of the bar, the rail handle on
      // its edge, or Ctrl/Cmd+B. The choice is remembered in the `sidebar_state`
      // cookie. 1024 is the width where an automatic rail would show, so it is where
      // its absence is read.
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      const sidebar = page.getByTestId('admin-sidebar')
      const fold = page.getByRole('button', { name: 'Toggle sidebar' })
      await page.setViewportSize({ width: 1024, height: 900 })
      await page.goto('/_admin/users')

      // THEN (control): the sidebar starts EXPANDED — full width, and its fold
      // control says so. Taken first, because every folded reading below is
      // also true of a sidebar that started folded and never moved.
      await expect(sidebar).toHaveAttribute('data-state', 'expanded')
      await expect(fold).toHaveAttribute('aria-expanded', 'true')
      const expandedBox = await sidebar.boundingBox()
      expect(expandedBox).not.toBeNull()
      expect(Math.round(expandedBox!.width), 'the sidebar did not start expanded').toBe(
        EXPANDED_SIDEBAR_WIDTH_PX
      )

      // WHEN: the operator presses the fold control
      await fold.click()

      // THEN: the sidebar is the icon strip, and the control reports it
      await expect(sidebar).toHaveAttribute('data-state', 'collapsed')
      await expect(sidebar).toHaveAttribute('data-collapsible', 'icon')
      await expect(fold).toHaveAttribute('aria-expanded', 'false')
      await expect
        .poll(async () => Math.round((await sidebar.boundingBox())?.width ?? -1))
        .toBe(ICON_STRIP_WIDTH_PX)

      // AND: the column the strip gave back is the CONTENT's. Read on the
      // scrolling column's own left edge rather than on the sidebar alone: a
      // sidebar narrowed by `overflow: hidden` while the frame kept its 256px
      // track would satisfy the width above and give the operator nothing.
      await expect
        .poll(async () =>
          Math.round((await page.locator('#admin-surface-content').boundingBox())?.x ?? -1)
        )
        .toBe(ICON_STRIP_WIDTH_PX)

      // AND: the navigation is still a navigation — rows resolve by name, and
      // the operator menu is still reachable. A strip that dropped either has
      // hidden the chrome rather than folded it.
      await expect(page.getByTestId('data-nav-overview')).toHaveCount(1)
      await expect(sidebar.getByRole('button', { name: 'Account' })).toBeVisible()

      // WHEN: the operator reloads the page
      await page.reload()

      // THEN: the fold survived — the choice is the operator's, and a reload
      // that threw it away would make them fold the sidebar on every page.
      await expect(sidebar).toHaveAttribute('data-state', 'collapsed')
      expect(Math.round((await sidebar.boundingBox())!.width)).toBe(ICON_STRIP_WIDTH_PX)
      expect(
        (await page.context().cookies()).find((cookie) => cookie.name === 'sidebar_state')?.value
      ).toBe('false')

      // WHEN: the operator presses Ctrl/Cmd+B
      await page.keyboard.press('ControlOrMeta+b')

      // THEN: the sidebar unfolds to its full width again
      await expect(sidebar).toHaveAttribute('data-state', 'expanded')
      await expect(fold).toHaveAttribute('aria-expanded', 'true')
      await expect
        .poll(async () => Math.round((await sidebar.boundingBox())?.width ?? -1))
        .toBe(EXPANDED_SIDEBAR_WIDTH_PX)
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-010: the icon strip hides the console nav labels from sight without hiding them from a screen reader, and the phone drawer is not folded',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted console with an admin signed in
      //
      // ─── WHY THIS IS A SEPARATE CRITERION FROM `-009` ──────────────────────
      //
      // `-009` reads the fold's GEOMETRY: 256px expanded, 48 folded. Every one
      // of those readings is also satisfied by a strip that dropped half its
      // rows on the way down — a narrower sidebar is a narrower sidebar whether
      // it carries nine destinations or four. This reads the strip's
      // CONTRACT instead: nothing left, nothing became unreachable to a screen
      // reader, and the phone drawer — which is the same sidebar under a
      // different posture — kept its words.
      //
      // That second half is the one worth having. The fold is remembered in a
      // cookie that every width reads, so an operator who folded the sidebar on
      // a laptop and then opens the console on a phone carries `collapsed` into
      // the drawer. A drawer that obeyed it would be a 48px column of
      // unlabelled glyphs inside a 288px sheet — shadcn's mobile sheet always
      // shows the full sidebar, and so must the console's.
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      const sidebarRoot = page.locator('[data-sidebar-root]')
      // The home row is the label this reading follows across the three
      // postures. It is the FIRST row in the nav, so a strip that clipped from
      // the top down would show here first — and it is one of the two rows
      // that sits outside a group, so its label is not carried by a group label.
      const homeLabel = sidebarRoot
        .getByRole('link', { name: 'Overview', exact: true })
        .locator('span')
        .first()
      // The first group's label: the element shadcn fades under the icon strip
      const firstHeading = sidebarRoot.locator('nav [data-slot="sidebar-group-label"]').first()

      // WHEN: the operator reads the console on a wide desktop
      // THEN (control): the labels and the group headings are DRAWN. Taken
      // first, because every reading below is also true of a build that hid
      // the labels at every width — which would be a strip the operator can
      // never leave, not the two postures this story describes.
      await page.setViewportSize(DESKTOP)
      await page.goto('/_admin/users')
      await expect(sidebarRoot).toBeVisible()
      // Every group unfolded: a shut group draws no row, and the count below is
      // about the FOLD keeping rows, not about which groups happen to be open
      await openSidebarGroups(page)
      const desktopLabel = await homeLabel.boundingBox()
      const desktopHeading = await firstHeading.boundingBox()
      expect(desktopLabel, 'no label on the desktop sidebar').not.toBeNull()
      expect(desktopLabel!.width, 'the desktop label is not drawn').toBeGreaterThan(
        DRAWN_LABEL_MIN_WIDTH_PX
      )
      expect(desktopHeading).not.toBeNull()
      expect(desktopHeading!.width, 'the desktop group heading is not drawn').toBeGreaterThan(
        DRAWN_HEADING_MIN_WIDTH_PX
      )
      await expect(sidebarRoot.getByRole('link'), 'the desktop sidebar lost rows').toHaveCount(
        CONSOLE_NAV_LINK_COUNT
      )

      // WHEN: the operator folds the sidebar to its icon strip
      await page.getByRole('button', { name: 'Toggle sidebar' }).click()
      await expect(page.getByTestId('admin-sidebar')).toHaveAttribute('data-state', 'collapsed')

      // THEN: the labels stop being PAINTED — read as a BOUNDING RECT, never as
      // `toBeHidden()`, because a clipped label is "visible" to Playwright and
      // asserting visibility here would pass on a fold that changed nothing.
      // The group headings fade rather than shrink (shadcn moves them up under
      // the strip at zero opacity), so they are read by their opacity.
      await expect
        .poll(async () => (await homeLabel.boundingBox())?.width ?? -1, {
          message: 'the icon strip still paints its labels',
        })
        .toBeLessThanOrEqual(1)
      await expect(firstHeading, 'the icon strip still paints its group headings').toHaveCSS(
        'opacity',
        '0'
      )

      // AND: every destination is still THERE, and still resolves by the name a
      // screen reader announces. `display: none` on the rows would satisfy the
      // two readings above and take every destination off the
      // accessibility tree with them.
      await expect(sidebarRoot.getByRole('link')).toHaveCount(CONSOLE_NAV_LINK_COUNT)
      for (const name of new Set(CONSOLE_NAV_NAMES)) {
        await expect(
          sidebarRoot.getByRole('link', { name, exact: true }),
          `${name} is unreachable in the icon strip`
        ).toHaveCount(CONSOLE_NAV_NAMES.filter((each) => each === name).length)
      }

      // WHEN: the same operator — the fold still remembered — opens the console
      // on a phone and pulls the drawer
      await page.setViewportSize(MOBILE)
      await page.goto('/_admin/users')
      await page.getByRole('button', { name: 'Menu', exact: true }).click()
      await expect(sidebarRoot).toBeVisible()

      // THEN: the drawer is NOT folded. The words are back, and so are the
      // group headings.
      await expect
        .poll(async () => (await homeLabel.boundingBox())?.width ?? -1, {
          message: 'the phone drawer was folded',
        })
        .toBeGreaterThan(DRAWN_LABEL_MIN_WIDTH_PX)
      await expect(firstHeading, 'the phone drawer lost its group headings').toHaveCSS(
        'opacity',
        '1'
      )
      const drawerHeading = await firstHeading.boundingBox()
      expect(drawerHeading).not.toBeNull()
      expect(drawerHeading!.width, 'the phone drawer lost its group headings').toBeGreaterThan(
        DRAWN_HEADING_MIN_WIDTH_PX
      )
      // A fresh document opens its groups from the page alone, so they are
      // unfolded again before the drawer's rows are counted
      await openSidebarGroups(page)
      await expect(sidebarRoot.getByRole('link')).toHaveCount(CONSOLE_NAV_LINK_COUNT)
    }
  )

  // ==========================================================================
  // REGRESSION (@regression) — the desktop and mobile landmark sets, then the
  // burger drawer, the chrome geometry and the fold. No snapshot assertion.
  // ==========================================================================
  test(
    'ADMIN-DASHBOARD-RESPONSIVE-REGRESSION: desktop sidebar, then mobile collapse + drawer',
    { tag: ['@regression', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      await test.step('ADMIN-DASHBOARD-RESPONSIVE-001: at desktop width the Data-nav sidebar renders alongside the content', async () => {
        await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
        await page.setViewportSize(DESKTOP)
        await page.goto('/_admin')
        await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
        await expect(page.getByRole('main')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-002: at mobile width the desktop sidebar is hidden behind the burger toggle', async () => {
        await page.setViewportSize(MOBILE)
        await page.goto('/_admin')
        await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible()
        await expect(page.getByRole('navigation', { name: 'Console' })).toBeHidden()
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-003: the burger drawer reveals the Data-nav sidebar', async () => {
        await page.getByRole('button', { name: 'Menu', exact: true }).click()
        await expect(page.getByRole('navigation', { name: 'Console' })).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-007: the drawer navigates inside the /_admin mount', async () => {
        // Still at MOBILE with the drawer open from the previous step.
        const drawerHrefs = await page
          .locator('[data-testid="admin-sidebar"] nav a[href]')
          .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href') ?? ''))
        expect(drawerHrefs.length).toBeGreaterThan(0)
        for (const href of drawerHrefs) {
          expect(href === '/_admin' || href.startsWith('/_admin/')).toBe(true)
        }
        await openSidebarGroups(page)
        await page.locator('[data-testid="admin-sidebar"]').getByTestId('data-nav-users').click()
        await expect(page).toHaveURL('/_admin/users')
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-004 + ADMIN-DASHBOARD-RESPONSIVE-005 + ADMIN-DASHBOARD-RESPONSIVE-006: one 48px bar, a 16px bar gutter and a 16/24px body gutter, the sidebar control at the bar start, no overflow, and the burger only below md — at all four widths', async () => {
        for (const width of CHROME_WIDTHS) {
          await page.setViewportSize({ width, height: 900 })
          await page.goto('/_admin/users')

          const geometry = await chromeGeometry(page)
          expect(geometry, `no chrome bar at ${width}px`).not.toBeNull()
          expect(geometry?.barHeight, `chrome bar height at ${width}px`).toBe(CHROME_BAR_HEIGHT_PX)
          expect(geometry?.barIsDirectChildOfScroller, `bar parentage at ${width}px`).toBe(true)

          expect(geometry?.barInsetRight, `bar right gutter at ${width}px`).toBe(CHROME_GUTTER_PX)
          expect(geometry?.bodyInsetLeft, `body left gutter at ${width}px`).toBe(
            bodyGutterAt(width)
          )
          expect(geometry?.documentOverflowX, `document overflow at ${width}px`).toBe(0)
          const start = await barStartControl(page)
          expect(start?.insideBar, `sidebar control inside the bar at ${width}px`).toBe(true)
          expect(
            start?.clearsBreadcrumb,
            `sidebar control clears the breadcrumb at ${width}px`
          ).toBe(true)

          const burger = page.getByRole('button', { name: 'Menu', exact: true })
          const fold = page.getByRole('button', { name: 'Toggle sidebar' })
          const sidebarNav = page.getByRole('navigation', { name: 'Console' })
          if (width < 768) {
            await expect(burger, `burger at ${width}px`).toBeVisible()
            await expect(fold, `fold control at ${width}px`).toBeHidden()
            await expect(sidebarNav, `sidebar at ${width}px`).toBeHidden()
          } else {
            await expect(burger, `burger at ${width}px`).toBeHidden()
            await expect(fold, `fold control at ${width}px`).toBeVisible()
            await expect(sidebarNav, `sidebar at ${width}px`).toBeVisible()
          }
        }
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-008: the shell nav column and the design-system rail pin to the same edge, and it clears the bar', async () => {
        await page.setViewportSize(DESKTOP)

        // `components` — see the rationale on the `-008` @spec test above.
        await page.goto('/_admin/design-system/components')
        await expect(page.getByTestId('design-system-nav-column-scroller')).toBeVisible()
        const navColumnPin = await pinnedEdge(page, 'design-system-nav-column-scroller')

        await page.goto('/_admin/design-system/foundations')
        await expect(page.getByTestId('design-system-rail')).toBeVisible()
        const railPin = await pinnedEdge(page, 'design-system-rail')

        expect(navColumnPin?.scrolled).toBeGreaterThan(0)
        expect(railPin?.scrolled).toBeGreaterThan(0)
        expect(navColumnPin?.offset).toBe(railPin?.offset)
        expect(railPin?.offset ?? 0).toBeGreaterThanOrEqual(CHROME_BAR_HEIGHT_PX)
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-014: the fold control sits on the vertical centre of the header bar, expanded and folded', async () => {
        await page.setViewportSize(DESKTOP)
        await page.goto('/_admin/users')
        const fold = page.getByRole('button', { name: 'Toggle sidebar' })
        const bar = page.getByTestId('design-system-topbar')
        await expect(fold).toHaveAttribute('aria-expanded', 'true')
        const centreGap = async (): Promise<number> => {
          const control = await fold.boundingBox()
          const header = await bar.boundingBox()
          if (control === null || header === null) return Number.POSITIVE_INFINITY
          return Math.abs(control.y + control.height / 2 - (header.y + header.height / 2))
        }
        expect(await centreGap(), 'expanded').toBeLessThanOrEqual(1)
        await fold.click()
        await expect(fold).toHaveAttribute('aria-expanded', 'false')
        expect(await centreGap(), 'folded').toBeLessThanOrEqual(1)
        // Unfold again: the fold is remembered, and the next step starts expanded.
        await fold.click()
        await expect(fold).toHaveAttribute('aria-expanded', 'true')
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-015: every page fills the content column, a reference as a data table does', async () => {
        await page.setViewportSize(DESKTOP)
        for (const path of ['/_admin/api', '/_admin/records/contacts']) {
          await page.goto(path)
          await expect(page.getByTestId('design-system-topbar')).toBeVisible()
          const geometry = await bodyWidthGeometry(page)
          expect(geometry?.columnWidth ?? 0).toBeGreaterThan(DOCUMENT_WIDTH_PX + 100)
          expect(
            Math.abs((geometry?.bodyWidth ?? 0) - (geometry?.columnWidth ?? 0))
          ).toBeLessThanOrEqual(1)
        }
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-009 + ADMIN-DASHBOARD-RESPONSIVE-010: the fold control folds the sidebar to a 48px icon strip that keeps every destination reachable by name, the fold survives a reload, Ctrl/Cmd+B unfolds it, and the phone drawer is not folded', async () => {
        const sidebar = page.getByTestId('admin-sidebar')
        const fold = page.getByRole('button', { name: 'Toggle sidebar' })
        const sidebarRoot = page.locator('[data-sidebar-root]')
        const homeLabel = sidebarRoot
          .getByRole('link', { name: 'Overview', exact: true })
          .locator('span')
          .first()

        // The expanded control first: a full sidebar drawing its labels.
        await page.setViewportSize({ width: 1024, height: 900 })
        await page.goto('/_admin/users')
        await expect(sidebar).toHaveAttribute('data-state', 'expanded')
        await openSidebarGroups(page)
        expect(Math.round((await sidebar.boundingBox())!.width)).toBe(EXPANDED_SIDEBAR_WIDTH_PX)
        expect((await homeLabel.boundingBox())!.width).toBeGreaterThan(DRAWN_LABEL_MIN_WIDTH_PX)

        // Folded: 48px, the column handed back to the content, every
        // destination still resolving by name, and the labels no longer painted.
        await fold.click()
        await expect(sidebar).toHaveAttribute('data-state', 'collapsed')
        await expect(fold).toHaveAttribute('aria-expanded', 'false')
        await expect
          .poll(async () => Math.round((await sidebar.boundingBox())?.width ?? -1))
          .toBe(ICON_STRIP_WIDTH_PX)
        await expect
          .poll(async () =>
            Math.round((await page.locator('#admin-surface-content').boundingBox())?.x ?? -1)
          )
          .toBe(ICON_STRIP_WIDTH_PX)
        await expect
          .poll(async () => (await homeLabel.boundingBox())?.width ?? -1)
          .toBeLessThanOrEqual(1)
        await expect(sidebarRoot.getByRole('link')).toHaveCount(CONSOLE_NAV_LINK_COUNT)
        await expect(sidebarRoot.getByRole('link', { name: 'Users', exact: true })).toHaveCount(1)
        await expect(sidebar.getByRole('button', { name: 'Account' })).toBeVisible()

        // The fold is remembered across a reload, and Ctrl/Cmd+B undoes it.
        await page.reload()
        await expect(sidebar).toHaveAttribute('data-state', 'collapsed')
        await page.keyboard.press('ControlOrMeta+b')
        await expect(sidebar).toHaveAttribute('data-state', 'expanded')
        await expect(fold).toHaveAttribute('aria-expanded', 'true')

        // Folded again, then the phone drawer — which must NOT be folded even
        // though the remembered state says `collapsed`.
        await fold.click()
        await expect(sidebar).toHaveAttribute('data-state', 'collapsed')
        await page.setViewportSize(MOBILE)
        await page.goto('/_admin/users')
        await expect(page.getByRole('navigation', { name: 'Console' })).toBeHidden()
        await page.getByRole('button', { name: 'Menu', exact: true }).click()
        await expect(sidebarRoot).toBeVisible()
        await expect
          .poll(async () => (await homeLabel.boundingBox())?.width ?? -1)
          .toBeGreaterThan(DRAWN_LABEL_MIN_WIDTH_PX)
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-011: at 390px the trail keeps the app and the current page, and search is a button named Search without its placeholder', async () => {
        await page.setViewportSize(MOBILE)
        await page.goto(RECORDS_PAGE)
        const trail = page.getByTestId('breadcrumb')
        const current = trail.locator('[aria-current="page"]')
        await expect(current).toBeInViewport()
        expect(
          await current.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)
        ).toBe(true)
        await expect(trail.getByRole('link', { name: 'Records' })).toBeHidden()
        const search = page.getByRole('button', { name: /^Search…?$/ })
        await expect(search).toBeVisible()
        await expect(search.getByText('Search…')).toBeHidden()
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-013: the phone drawer closes from its own named close button', async () => {
        await page.goto('/_admin/users')
        const open = page.getByRole('button', { name: 'Menu', exact: true })
        await open.click()
        await page
          .getByRole('dialog')
          .getByRole('button', { name: 'Close menu', exact: true })
          .click()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(open).toBeFocused()
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-012: a long sidebar scrolls above its pinned footer, its ground spanning the screen in dark', async () => {
        await page.setViewportSize({ width: 1280, height: 600 })
        await page.emulateMedia({ colorScheme: 'dark' })
        await page.goto('/_admin/users')
        const sidebar = page.getByTestId('admin-sidebar')
        // The fold step above left the sidebar folded and remembered: unfold it.
        if ((await sidebar.getAttribute('data-state')) === 'collapsed') {
          await page.keyboard.press('ControlOrMeta+b')
          await expect(sidebar).toHaveAttribute('data-state', 'expanded')
        }
        await openSidebarGroups(page)
        const last = page.locator('[data-sidebar-root]').getByRole('link').last()
        await last.scrollIntoViewIfNeeded()
        await expect(last).toBeInViewport()
        await expect(sidebar.getByRole('button', { name: 'Account' })).toBeInViewport()
        const ground = await sidebarGround(page)
        expect(ground.isSidebarColour && ground.top <= 0.5 && ground.bottom >= 599.5).toBe(true)
        await page.emulateMedia({ colorScheme: null })
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-018: at 390px Add a record stays wholly on screen on a table holding a record', async () => {
        await executeQuery("INSERT INTO contacts (email) VALUES ('ada@northwind.example')")
        await page.setViewportSize(MOBILE)
        await page.goto(RECORDS_PAGE)
        await expect(
          page
            .getByRole('toolbar', { name: 'Record controls', exact: true })
            .getByRole('button', { name: 'Add a record' })
        ).toBeInViewport({ ratio: 1 })
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-020: at 390px the records and Users are lists of items, each opening its record or person', async () => {
        await page.goto(RECORDS_PAGE)
        await phoneItem(page, 'ada@northwind.example').click()
        await expect(page.getByRole('dialog', { name: 'ada@northwind.example' })).toBeVisible()
        await page.goto('/_admin/users')
        await phoneItem(page, ADMIN.email).click()
        await expect(page).toHaveURL(/\/_admin\/users\/[^/?]+$/)
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-021: a person’s page shows Back to Users, in view on a phone, returning to the list', async () => {
        const back = page.locator('main').getByRole('link', { name: 'Back to Users', exact: true })
        await expect(back).toBeInViewport()
        expect(await targetHeight(back)).toBeGreaterThanOrEqual(24)
        await back.click()
        await expect(page).toHaveURL(/\/_admin\/users$/)
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-023: at 390px the header shows Menu and Search, the current page readable', async () => {
        await page.setViewportSize(MOBILE)
        await page.goto(RECORDS_PAGE)
        for (const [name, word] of [
          [/^Menu$/, 'Menu'],
          [/^Search…?$/, 'Search'],
        ] as const) {
          const button = page.getByRole('button', { name })
          const drawn = await button.evaluate((element, text) => {
            const holder = [...element.querySelectorAll('*')].find(
              (node) => node.children.length === 0 && node.textContent?.trim() === text
            )
            return holder?.getBoundingClientRect().width ?? 0
          }, word)
          expect(drawn, `the word « ${word} » is drawn`).toBeGreaterThan(20)
        }
        const current = page.getByTestId('breadcrumb').locator('[aria-current="page"]')
        expect(
          await current.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)
        ).toBe(true)
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-016: on the Overview, the records and Users the page heading is 24px at 1280 and 20px at 390, the typical text 14px, and no text under 12px', async () => {
        for (const [viewport, heading] of [
          [LAPTOP, 24],
          [MOBILE, 20],
        ] as const) {
          await page.setViewportSize(viewport)
          for (const path of SCALE_PAGES) {
            await page.goto(path)
            await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
            const reading = await readingSizes(page, 12)
            const where = `${path} at ${viewport.width}px`
            expect(reading.heading, `${where}: the page heading`).toBe(heading)
            expect(reading.median, `${where}: the typical text`).toBe(14)
            expect(reading.under, `${where}: text under 12px`).toEqual([])
          }
        }
        await page.setViewportSize(LAPTOP)
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-017: at 1280 and 390 every control on the Overview, the records and Users offers a target of at least 24px', async () => {
        for (const viewport of [LAPTOP, MOBILE]) {
          await page.setViewportSize(viewport)
          for (const path of SCALE_PAGES) {
            await page.goto(path)
            await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
            if (path === RECORDS_PAGE) {
              await expect(page.getByText('ada@northwind.example').first()).toBeVisible()
            }
            expect(
              await controlsUnder(page, 24),
              `${path} at ${viewport.width}px: under 24px`
            ).toEqual([])
          }
        }
        await page.setViewportSize(LAPTOP)
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-025: the records page offers Add a record and one More holding Download a copy and Import a file', async () => {
        await page.goto(RECORDS_PAGE)
        const toolbar = page.getByRole('toolbar', { name: 'Record controls', exact: true })
        await expect(toolbar.getByRole('button', { name: 'Add a record' })).toBeVisible()
        await expect(toolbar.getByRole('button', { name: 'Download a copy' })).toHaveCount(0)
        await toolbar.getByRole('button', { name: 'More', exact: true }).click()
        await expect(page.getByRole('menuitem', { name: 'Download a copy' })).toBeVisible()
        await page.getByRole('menuitem', { name: 'Import a file' }).click()
        await expect(page.getByRole('dialog')).toBeVisible()
        await page.keyboard.press('Escape')
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-022: on a host declaring no design the records toolbar draws every control between 32 and 36px, at 1280 and 390', async () => {
        for (const viewport of [LAPTOP, MOBILE]) {
          await page.setViewportSize(viewport)
          await page.goto(RECORDS_PAGE)
          const controls = await expectSettledRecordControls(page, viewport)
          expect(controls.length).toBeGreaterThan(1)
          expect(
            controls.filter(({ height }) => height < 32 || height > 36),
            `at ${viewport.width}px`
          ).toEqual([])
        }
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-024: from sm up the records and Users are tables with sorting column headers, a row opening its record or person', async () => {
        await executeQuery("INSERT INTO contacts (email) VALUES ('grace@northwind.example')")
        for (const viewport of [SM_BREAKPOINT, LAPTOP]) {
          await page.setViewportSize(viewport)
          await page.goto(RECORDS_PAGE)
          const content = page.locator('#admin-surface-content')
          const header = content.getByRole('columnheader', { name: /Email/ })
          await expect(header).toBeVisible()
          await expect(content.locator('[data-table-phone-row]')).toHaveCount(0)
          await header.click()
          const emails = content.getByRole('row').filter({ hasText: '@northwind.example' })
          await expect(emails.first()).toContainText('ada@northwind.example')
          await emails.filter({ hasText: 'grace@northwind.example' }).click()
          await expect(page.getByRole('dialog', { name: 'grace@northwind.example' })).toBeVisible()
          await page.keyboard.press('Escape')
          await page.goto('/_admin/users')
          await expect(content.getByRole('columnheader').first()).toBeVisible()
          await content.getByRole('row').filter({ hasText: ADMIN.email }).click()
          await expect(page).toHaveURL(/\/_admin\/users\/[^/?]+$/)
        }
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-026: on the records the cells read at 0.875rem, 14px at the default root and 17.5px at a 20px root', async () => {
        await page.setViewportSize(LAPTOP)
        await page.goto(RECORDS_PAGE)
        const cell = page
          .locator('#admin-surface-content')
          .getByText('ada@northwind.example', { exact: true })
          .first()
        await expect(cell).toBeVisible()
        expect(await fontSizeOf(cell)).toBe(14)
        await page.addStyleTag({ content: 'html { font-size: 20px !important; }' })
        await expect.poll(() => fontSizeOf(cell)).toBe(17.5)
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-027: at 1280 × 800 a table of 40 records shows at least 15 wholly in view, as table rows', async () => {
        const values = Array.from(
          { length: 40 },
          (_, index) => `('contact-${String(index + 1).padStart(2, '0')}@northwind.example')`
        ).join(', ')
        await executeQuery(`INSERT INTO contacts (email) VALUES ${values}`)
        await page.setViewportSize(LAPTOP)
        await page.goto(RECORDS_PAGE)
        const content = page.locator('#admin-surface-content')
        await expect(content.getByText('@northwind.example').first()).toBeVisible()
        const inView = await content.locator('tbody tr').evaluateAll(
          (rows) =>
            rows.filter((row) => {
              const box = row.getBoundingClientRect()
              return (
                box.height > 0 &&
                box.top >= 0 &&
                box.bottom <= window.innerHeight &&
                (row.textContent ?? '').includes('@northwind.example')
              )
            }).length
        )
        expect(inView, 'records wholly in view at 1280 × 800').toBeGreaterThanOrEqual(15)
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-030: at 1280 × 800, 15 of 40 records are wholly visible in the grid, on a table with a description and three views and on one with neither', async () => {
        // A host whose table describes itself and declares three views, booted
        // fresh: neither the responsive host nor the stock host declares one
        await startServerWithSchema(viewsApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        const movements = Array.from(
          { length: 40 },
          (_, index) =>
            `('MV-${String(index + 1).padStart(3, '0')}', '${index % 4 === 0 ? 'Received' : 'Dispatched'}')`
        ).join(', ')
        await executeQuery(`INSERT INTO movements (reference, kind) VALUES ${movements}`)
        await page.setViewportSize(LAPTOP)
        await page.goto('/_admin/records/movements')
        const content = page.locator('#admin-surface-content')
        await expect(content.getByText('MV-0', { exact: false }).first()).toBeVisible()
        await expect(content.getByText('Deliveries only', { exact: true })).toBeVisible()
        expect(
          await expectWhollyVisibleRows(content, 'MV-'),
          'records wholly visible at 1280 × 800'
        ).toBeGreaterThanOrEqual(15)
        const companies = Array.from(
          { length: 40 },
          (_, index) => `('CO-${String(index + 1).padStart(3, '0')}')`
        ).join(', ')
        await executeQuery(`INSERT INTO companies (company) VALUES ${companies}`)
        await page.goto('/_admin/records/companies')
        await expect(content.getByText('CO-0', { exact: false }).first()).toBeVisible()
        expect(
          await expectWhollyVisibleRows(content, 'CO-'),
          'companies wholly visible at 1280 × 800'
        ).toBeGreaterThanOrEqual(15)
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-028 + ADMIN-DASHBOARD-RESPONSIVE-029: on a stock app at 1440 × 900 the sidebar fits without scrolling, the current group open, the others shut until pressed', async () => {
        // A host of a stock app's size, booted fresh: the folding is read on it
        await startServerWithSchema(stockApp, { freshDatabase: true, adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await page.setViewportSize(DESKTOP)
        await page.goto('/_admin/records/products')
        const sidebar = page.getByTestId('admin-sidebar')
        await expect(sidebar.getByRole('link', { name: /Products/ }).first()).toHaveAttribute(
          'aria-current',
          'page'
        )
        const overflow = await sidebar.evaluate((root) =>
          Math.max(
            0,
            ...[root, ...root.querySelectorAll('*')]
              .filter((element) => /auto|scroll/.test(getComputedStyle(element).overflowY))
              .map((element) => element.scrollHeight - element.clientHeight)
          )
        )
        expect(overflow, 'the sidebar navigation scrolls').toBeLessThanOrEqual(1)
        await expect(sidebar.getByRole('button', { name: 'Account' })).toBeInViewport()
        await expect(sidebar.getByRole('button', { name: 'Data', exact: true })).toHaveAttribute(
          'aria-expanded',
          'true'
        )
        await expect(
          sidebar.getByRole('button', { name: 'Instance', exact: true })
        ).toHaveAttribute('aria-expanded', 'false')
        const developers = sidebar.getByRole('button', { name: 'Developers', exact: true })
        await expect(developers).toHaveAttribute('aria-expanded', 'false')
        await expect(page.getByTestId('developer-nav-api')).toBeHidden()
        await expect(developers).toBeEnabled()
        await developers.click()
        await expect(developers).toHaveAttribute('aria-expanded', 'true')
        await expect(page.getByTestId('developer-nav-api')).toBeVisible()
      })

      await test.step('ADMIN-DASHBOARD-RESPONSIVE-019: the console sign-in page draws its fields and Sign in between 32 and 36px, at 1280 and 390', async () => {
        await page.context().clearCookies()
        for (const viewport of [LAPTOP, MOBILE]) {
          await page.setViewportSize(viewport)
          await page.goto('/_admin/login')
          for (const control of [
            page.locator('form input[type="email"]'),
            page.locator('form input[type="password"]'),
            page.locator('form button[type="submit"]'),
          ]) {
            await expect(control).toBeVisible()
            const height = Math.round((await control.boundingBox())?.height ?? 0)
            expect(height).toBeGreaterThanOrEqual(32)
            expect(height).toBeLessThanOrEqual(36)
          }
        }
      })
    }
  )
})

// ==========================================================================
// The phone header, the long sidebar and the drawer's own chrome
// (ADMIN-DASHBOARD-RESPONSIVE-011 … -013)
//
// At 390px the breadcrumb draws its current page in full and starts on no orphan
// separator, and search is a button; a long sidebar scrolls its groups above the pinned
// account footer; the dark sidebar's ground reaches the screen's foot; and the phone
// drawer has a close button and a rule above its footer. The platform halves — a
// sidebar's scrolling content and the drawer's close button — are
// APP-PAGES-SIDEBAR-SECTIONS-009 and APP-PAGES-SIDEBAR-DRAWER-010/-011; these hold the
// console that composes them.
// ==========================================================================

/** The same host, declaring the two languages the console is read in. */
const responsiveLanguagesApp = {
  ...responsiveApp,
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-US', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
} as const

/** A records page three crumbs deep: the app, Records, the table. */
const RECORDS_PAGE = '/_admin/records/contacts'

/**
 * The element that paints the console sidebar's ground — the first one, from
 * the sidebar's inner box out to the sidebar itself, whose background is not
 * transparent — with whether that background is the `--sidebar` colour and
 * where its box starts and ends on the screen.
 */
const sidebarGround = (page: Page) =>
  page.getByTestId('admin-sidebar').evaluate((sidebar) => {
    const normalise = (value: string): string => {
      const scratch = document.createElement('span')
      scratch.style.color = value
      sidebar.append(scratch)
      const colour = getComputedStyle(scratch).color
      scratch.remove()
      return colour
    }
    // eslint-disable-next-line unicorn/consistent-function-scoping -- runs in the page; hoisting it out of the serialised callback would make it unreachable at runtime
    const transparent = (value: string): boolean =>
      value === 'transparent' || /,\s*0\)$/.test(value) || /\/\s*0\)$/.test(value)
    const inner = sidebar.querySelector('[data-sidebar="sidebar"]') ?? sidebar
    for (let node: Element | null = inner; node !== null; node = node.parentElement) {
      const background = getComputedStyle(node).backgroundColor
      if (!transparent(background)) {
        const box = node.getBoundingClientRect()
        return {
          isSidebarColour: normalise(background) === normalise('var(--sidebar)'),
          top: box.top,
          bottom: box.bottom,
        }
      }
      if (node === sidebar) break
    }
    return { isSidebarColour: false, top: Number.NaN, bottom: Number.NaN }
  })

test.describe('US-ADMIN-CONSOLE-DASHBOARD-RESPONSIVE: the phone header, the long sidebar and the drawer chrome', () => {
  test(
    'ADMIN-DASHBOARD-RESPONSIVE-011: at 390px the breadcrumb keeps the app and the current page readable, drops the middle crumbs with no orphan separator, and search is a button named Search without its placeholder',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the console on a phone, on a records page three crumbs deep
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await page.setViewportSize(MOBILE)
      await page.goto(RECORDS_PAGE)
      // WHEN: the operator reads the header bar
      const trail = page.getByTestId('breadcrumb')
      const current = trail.locator('[aria-current="page"]')
      await expect(current).toHaveText(/contacts/i)

      // THEN: the current page is drawn and readable — its text is not cut down
      // to an initial and an ellipsis
      await expect(current).toBeInViewport()
      expect(
        await current.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
        'the current page is truncated'
      ).toBe(true)

      // AND: the root crumb is drawn, the middle crumb is not
      const crumbs = trail.locator('li[data-slot="breadcrumb-item"]')
      await expect(crumbs.first()).toBeVisible()
      await expect(trail.getByRole('link', { name: 'Records' })).toBeHidden()

      // AND: no separator is drawn before the first visible crumb, and none
      // stands next to another
      const drawnSlots = await trail
        .locator('li')
        .evaluateAll((items) =>
          items
            .filter((item) => item.getBoundingClientRect().width > 0)
            .map((item) => item.getAttribute('data-slot'))
        )
      expect(drawnSlots[0], 'the trail starts on a separator').toBe('breadcrumb-item')
      expect(drawnSlots.at(-1), 'the trail ends on a separator').toBe('breadcrumb-item')
      for (let index = 1; index < drawnSlots.length; index += 1) {
        expect(
          drawnSlots[index] === 'breadcrumb-separator' &&
            drawnSlots[index - 1] === 'breadcrumb-separator',
          'two separators stand side by side'
        ).toBe(false)
      }

      // AND: search is a button still named Search, its placeholder text not
      // drawn: not the wide placeholder pill. Whether it shows the word « Search »
      // beside its icon is -023's (DEC-1336), so its shape is not read here.
      const search = page.getByRole('button', { name: /^Search…?$/ })
      await expect(search).toBeVisible()
      await expect(search.getByText('Search…')).toBeHidden()

      // AND — THE CONTROL: on a desktop the same trail draws the middle crumb,
      // and the search control shows its placeholder text
      await page.setViewportSize(DESKTOP)
      await page.goto(RECORDS_PAGE)
      await expect(trail.getByRole('link', { name: 'Records' })).toBeVisible()
      await expect(
        page.getByRole('button', { name: /^Search…?$/ }).getByText('Search…')
      ).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-012: with every group open the sidebar scrolls between its head and its pinned account footer, and its ground spans the full screen height in dark',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the console on a short laptop screen, in the dark scheme, with
      // every sidebar group opened
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await page.setViewportSize({ width: 1280, height: 600 })
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.goto('/_admin/users')
      await openSidebarGroups(page)
      const sidebar = page.getByTestId('admin-sidebar')
      const account = sidebar.getByRole('button', { name: 'Account' })

      // THEN: the account footer is in view
      await expect(account).toBeInViewport()

      // WHEN: the operator scrolls the navigation to its last row
      const rows = page.locator('[data-sidebar-root]').getByRole('link')
      const last = rows.last()
      await last.scrollIntoViewIfNeeded()

      // THEN: the last row is in view, above the footer, and the footer is still in view
      await expect(last).toBeInViewport()
      const lastBox = await last.boundingBox()
      const accountBox = await account.boundingBox()
      expect(lastBox && accountBox).toBeTruthy()
      if (!lastBox || !accountBox) return
      expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(accountBox.y + 1)
      await expect(account).toBeInViewport()

      // AND: the sidebar's ground runs from the top of the screen to its foot
      const ground = await sidebarGround(page)
      expect(ground.isSidebarColour, 'the sidebar ground is not the sidebar colour').toBe(true)
      expect(ground.top).toBeLessThanOrEqual(0.5)
      expect(ground.bottom).toBeGreaterThanOrEqual(600 - 0.5)
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-013: the phone drawer carries a named close button in its header and a separator above its footer, in English and in French',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the console on a phone, with the drawer open
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveLanguagesApp, ADMIN)
      await page.setViewportSize(MOBILE)
      await page.goto('/_admin/users')
      const open = page.getByRole('button', { name: 'Menu', exact: true })
      await open.click()
      const drawer = page.getByRole('dialog')
      await expect(drawer).toBeVisible()

      // THEN: its header holds a close button named for what it does
      const close = drawer.getByRole('button', { name: 'Close menu', exact: true })
      await expect(close).toBeVisible()

      // AND: a separator sets the account footer apart from the navigation
      const account = drawer.getByRole('button', { name: 'Account' })
      await expect(account).toBeVisible()
      const rule = drawer.getByRole('separator').last()
      const ruleBox = await rule.boundingBox()
      const accountBox = await account.boundingBox()
      expect(ruleBox && accountBox).toBeTruthy()
      if (!ruleBox || !accountBox) return
      expect(ruleBox.y + ruleBox.height).toBeLessThanOrEqual(accountBox.y + 1)

      // WHEN: the operator presses the close button
      await close.click()

      // THEN: the drawer closes and focus returns to the menu button
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(open).toBeFocused()

      // WHEN: the operator reads the console in French
      await page.setViewportSize(DESKTOP)
      await page.goto('/_admin/profile')
      await saveConsoleLanguage(page, 'fr-FR')
      await page.setViewportSize(MOBILE)
      await page.goto('/_admin/users')
      await page.getByRole('button', { name: /menu/i }).filter({ visible: true }).first().click()

      // THEN: the same close button reads in French
      await expect(
        page.getByRole('dialog').getByRole('button', { name: 'Fermer le menu', exact: true })
      ).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-014: on a desktop the fold control sits on the vertical centre of the header bar, with the sidebar expanded and folded',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted console with an admin signed in, at desktop width
      //
      // The fold control is drawn by the sidebar, not by the header: it stands
      // at a fixed offset from the sidebar's top edge, so it lines up with the
      // header only when that offset matches the header's height. The
      // console's header is 48px tall; a control placed for a 44px header sits
      // two pixels above the header's middle — a misalignment the eye reads
      // against the breadcrumb beside it.
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await page.setViewportSize(DESKTOP)
      await page.goto('/_admin/users')
      const fold = page.getByRole('button', { name: 'Toggle sidebar' })
      const bar = page.getByTestId('design-system-topbar')
      await expect(fold).toHaveAttribute('aria-expanded', 'true')

      /** The vertical gap between the two centres, in CSS pixels. */
      const centreGap = async (): Promise<number> => {
        const control = await fold.boundingBox()
        const header = await bar.boundingBox()
        expect(control, 'the fold control has no box').not.toBeNull()
        expect(header, 'the header bar has no box').not.toBeNull()
        if (control === null || header === null) return Number.POSITIVE_INFINITY
        return Math.abs(control.y + control.height / 2 - (header.y + header.height / 2))
      }

      // THEN: with the sidebar expanded, the control's centre is the header's
      // centre, within one pixel of rounding
      expect(await centreGap(), 'expanded: control centre vs header centre').toBeLessThanOrEqual(1)

      // WHEN: the operator folds the sidebar
      await fold.click()
      await expect(fold).toHaveAttribute('aria-expanded', 'false')

      // THEN: the folded control is centred on the header too
      expect(await centreGap(), 'folded: control centre vs header centre').toBeLessThanOrEqual(1)
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-015: on a wide desktop every console page fills the content column — a page read top to bottom as a data table does — with no reading cap leaving an empty margin beside it',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: a booted console at 1440, where the content column (1440 less the
      // 256px sidebar) is wider than any reading width — the one posture where
      // a capped page and a filling one can differ at all
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await page.setViewportSize(DESKTOP)

      // ─── ONE BODY FRAME ────────────────────────────────────────────────────
      //
      // Every page takes the same body frame: it fills the column, so a detail page
      // leaves no empty margin on the right. Read off boxes, never class names: the
      // claim is what an operator sees.
      //
      // The admin's own account page is addressed by its id, read from the directory.
      const directory = await page.request.get(
        `/api/admin/users?q=${encodeURIComponent(ADMIN.email)}`
      )
      const { users } = (await directory.json()) as {
        readonly users: ReadonlyArray<{ readonly id: string; readonly email: string }>
      }
      const adminId = users.find((user) => user.email === ADMIN.email)?.id
      expect(adminId, 'the admin is in the directory').toBeDefined()

      // WHEN: each page — read top to bottom, or a data table — is opened
      for (const path of [
        '/_admin/api',
        '/_admin/gdpr',
        '/_admin/design-system/foundations',
        '/_admin/profile',
        `/_admin/users/${adminId}`,
        '/_admin/records/contacts',
        '/_admin/users',
        '/_admin/env',
      ]) {
        await page.goto(path)
        await expect(page.getByTestId('design-system-topbar')).toBeVisible()
        const geometry = await bodyWidthGeometry(page)
        expect(geometry, `${path}: no body block`).not.toBeNull()
        const { columnLeft, columnWidth, bodyLeft, bodyWidth } = geometry!

        // CONTROL: the column is wider than the reading width, so a capped page would
        // measure differently from one that fills it
        expect(columnWidth, `${path}: the column is no wider than a reading width`).toBeGreaterThan(
          DOCUMENT_WIDTH_PX + 100
        )

        // THEN: the body takes the whole column, starting where it starts
        expect(
          Math.abs(bodyWidth - columnWidth),
          `${path}: the body is capped at a reading width`
        ).toBeLessThanOrEqual(1)
        expect(Math.abs(bodyLeft - columnLeft), `${path}: the body is offset`).toBeLessThanOrEqual(
          1
        )
      }

      // AND: a data table runs to the body's gutters — far wider than any
      // reading width — whether it draws a table or, as the records and Users
      // lists do at every width, a list of items
      for (const path of ['/_admin/records/contacts', '/_admin/users', '/_admin/env']) {
        await page.goto(path)
        await expect(
          page.locator('#admin-surface-content [data-component-type="data-table"]').first()
        ).toBeVisible()
        const geometry = await bodyWidthGeometry(page)
        const { columnWidth, widestTable } = geometry!
        expect(widestTable, `${path}: no table`).not.toBeNull()
        expect(
          widestTable!,
          `${path}: the table is narrower than the column less its gutters`
        ).toBeGreaterThanOrEqual(columnWidth - 2 * 24 - 4)
      }
    }
  )

  // ==========================================================================
  // THE CONSOLE AT THE HOST'S SCALE (DEC-1689)
  //
  // The console is a professional operator's tool: data-dense at shadcn/ui's
  // own default scale, with `dashboard-01`, `sidebar-07` and `data-table` as
  // its reference, and held to WCAG 2.1 AA with a 24px target minimum. It
  // declares no scale of its own, so with a host declaring none (this file's
  // host) it draws the engine default. These read the result as an operator
  // meets it, as measured sizes, never as a pixel baseline; that a host's own
  // scale reaches the console is the cascade's business
  // (ADMIN-CONSOLE-DESIGN-CASCADE-013 … -015).
  // ==========================================================================

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-016: on the Overview, a table’s records and Users, the page heading is 24px at 1280 wide and 20px at 390, the typical text 14px, and no text the operator reads is under 12px',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the console of an app with one table holding a record,
      // on a host declaring no design
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await executeQuery("INSERT INTO contacts (email) VALUES ('ada@northwind.example')")

      for (const [viewport, heading] of [
        [LAPTOP, 24],
        [MOBILE, 20],
      ] as const) {
        await page.setViewportSize(viewport)
        for (const path of SCALE_PAGES) {
          // WHEN: the operator opens the page
          await page.goto(path)
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
          const reading = await readingSizes(page, 12)
          const where = `${path} at ${viewport.width}px`

          // THEN: the heading is shadcn's page title, the text its body size,
          // and nothing is smaller than its secondary size
          expect.soft(reading.heading, `${where}: the page heading`).toBe(heading)
          expect.soft(reading.median, `${where}: the typical text`).toBe(14)
          expect.soft(reading.under, `${where}: text under 12px`).toEqual([])
        }
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-017: on the Overview, a table’s records and Users, at 1280 and at 390 wide, every control the operator can press, in the page and in the chrome, offers a target of at least 24px',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the console of an app with one table holding a record
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await executeQuery("INSERT INTO contacts (email) VALUES ('ada@northwind.example')")

      for (const viewport of [LAPTOP, MOBILE]) {
        await page.setViewportSize(viewport)
        for (const path of SCALE_PAGES) {
          // WHEN: the operator opens the page
          await page.goto(path)
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
          if (path === RECORDS_PAGE) {
            // The grid's controls are drawn once its island has read the record
            await expect(page.getByText('ada@northwind.example').first()).toBeVisible()
          }

          // THEN: no target is under WCAG's 24px minimum (SC 2.5.8)
          expect
            .soft(await controlsUnder(page, 24), `${path} at ${viewport.width}px: under 24px`)
            .toEqual([])
        }
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-018: at 390px the records grid keeps its one primary action, Add a record, wholly on screen, with no sideways scroll',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the console, on a phone, on a table holding a record,
      // so the toolbar draws all three of its actions
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await executeQuery("INSERT INTO contacts (email) VALUES ('ada@northwind.example')")
      await page.setViewportSize(MOBILE)

      // WHEN: the operator opens a table's records
      await page.goto(RECORDS_PAGE)
      const add = page
        .getByRole('toolbar', { name: 'Record controls', exact: true })
        .getByRole('button', { name: 'Add a record' })

      // THEN: Add a record is drawn inside the screen, so it can be pressed
      // without scrolling sideways, and the page does not scroll sideways
      await expect(add).toBeInViewport({ ratio: 1 })
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
      expect(overflow, 'the page scrolls sideways').toBeLessThanOrEqual(0)
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-019: the console sign-in page draws its email field, its password field and its Sign in button between 32 and 36px high, at 1280 and at 390 wide',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the console of an app with sign-in and no design, before anyone
      // has signed in
      await startServerWithSchema(responsiveApp, { adminBootstrap: ADMIN })

      for (const viewport of [LAPTOP, MOBILE]) {
        await page.setViewportSize(viewport)

        // WHEN: a visitor opens the console
        await page.goto('/_admin/login')

        // THEN: the two fields and the button are drawn at shadcn's control
        // height, as on every page of an app declaring no design
        for (const [name, control] of [
          ['email', page.locator('form input[type="email"]')],
          ['password', page.locator('form input[type="password"]')],
          ['Sign in', page.locator('form button[type="submit"]')],
        ] as const) {
          await expect(control).toBeVisible()
          const height = Math.round((await control.boundingBox())?.height ?? 0)
          const where = `${name} at ${viewport.width}px`
          expect.soft(height, where).toBeGreaterThanOrEqual(32)
          expect.soft(height, where).toBeLessThanOrEqual(36)
        }
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-020: at 390px a table’s records and the Users list are lists of items, not tables scrolled sideways, and tapping an item opens that record or that person',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the console, on a phone, with one contact recorded
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await executeQuery("INSERT INTO contacts (email) VALUES ('ada@northwind.example')")
      await page.setViewportSize(MOBILE)

      // WHEN: the operator opens the table's records
      await page.goto(RECORDS_PAGE)

      // THEN: the record is an item titled by its first column, and no table is drawn
      const contact = phoneItem(page, 'ada@northwind.example')
      await expect(contact).toBeVisible()
      await expect(page.locator('#admin-surface-content table').first()).toBeHidden()
      expect(await sidewaysScroll(page), 'the page scrolls sideways').toBeLessThanOrEqual(0)

      // WHEN: the operator taps it
      await contact.click()

      // THEN: the record opens in its sheet
      await expect(page.getByRole('dialog', { name: 'ada@northwind.example' })).toBeVisible()

      // WHEN: the operator opens Users
      await page.goto('/_admin/users')

      // THEN: the admin is an item titled by their address, and tapping it
      // opens that person's page
      const admin = phoneItem(page, ADMIN.email)
      await expect(admin).toBeVisible()
      await expect(page.locator('#admin-surface-content table').first()).toBeHidden()
      expect(await sidewaysScroll(page), 'the page scrolls sideways').toBeLessThanOrEqual(0)
      await admin.click()
      await expect(page).toHaveURL(/\/_admin\/users\/[^/?]+$/)
      await expect(page.getByRole('heading', { level: 1 })).toContainText(ADMIN.name)
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-021: a person’s page opens with a Back to Users link, in view on a phone and offering a target of at least 24px, that returns to the Users list',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console, on a phone, where the breadcrumb keeps
      // only the current page
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await page.setViewportSize(MOBILE)

      // WHEN: the operator opens their own account's page
      await page.goto('/_admin/users')
      await phoneItem(page, ADMIN.email).click()
      await expect(page.getByRole('heading', { level: 1 })).toContainText(ADMIN.name)

      // THEN: a link says the way back, in view without scrolling, and offers
      // at least WCAG's 24px target
      const back = page.locator('main').getByRole('link', { name: 'Back to Users', exact: true })
      await expect(back).toBeInViewport()
      expect(await targetHeight(back)).toBeGreaterThanOrEqual(24)

      // WHEN: the operator follows it
      await back.click()

      // THEN: the Users list is back
      await expect(page).toHaveURL(/\/_admin\/users$/)
      await expect(phoneItem(page, ADMIN.email)).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-024: from the sm breakpoint up, at 640 and at 1280 wide, a table’s records and the Users list are tables whose column headers name the columns and sort them, and choosing a row opens that record in its sheet or that person’s page',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the console, with two contacts recorded, the second
      // one first in the alphabet
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await executeQuery(
        "INSERT INTO contacts (email) VALUES ('grace@northwind.example'), ('ada@northwind.example')"
      )

      for (const viewport of [SM_BREAKPOINT, LAPTOP]) {
        await page.setViewportSize(viewport)
        const where = `at ${viewport.width}px`

        // WHEN: the operator opens the table's records
        await page.goto(RECORDS_PAGE)

        // THEN: the records are a table, its Email column named by its header,
        // and no item is drawn
        const content = page.locator('#admin-surface-content')
        const header = content.getByRole('columnheader', { name: /Email/ })
        await expect(header, where).toBeVisible()
        await expect(content.locator('[data-table-phone-row]'), where).toHaveCount(0)

        // WHEN: the operator sorts by that header
        await header.click()

        // THEN: the rows read in the header's order
        const emails = content.getByRole('row').filter({ hasText: '@northwind.example' })
        await expect(emails.first(), where).toContainText('ada@northwind.example')

        // WHEN: the operator chooses a row
        await emails.filter({ hasText: 'grace@northwind.example' }).click()

        // THEN: the record opens in its sheet
        await expect(
          page.getByRole('dialog', { name: 'grace@northwind.example' }),
          where
        ).toBeVisible()
        await page.keyboard.press('Escape')

        // WHEN: the operator opens Users
        await page.goto('/_admin/users')

        // THEN: the people are a table too, with column headers, and the admin's
        // row opens that person's page
        await expect(
          page.locator('#admin-surface-content').getByRole('columnheader').first(),
          where
        ).toBeVisible()
        await page
          .locator('#admin-surface-content')
          .getByRole('row')
          .filter({ hasText: ADMIN.email })
          .click()
        await expect(page, where).toHaveURL(/\/_admin\/users\/[^/?]+$/)
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-025: a table’s records page offers Add a record and one More, which holds Download a copy and Import a file, at 1280 and at 390 wide',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the console, with one contact recorded
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await executeQuery("INSERT INTO contacts (email) VALUES ('ada@northwind.example')")

      for (const viewport of [LAPTOP, MOBILE]) {
        await page.setViewportSize(viewport)

        // WHEN: the operator opens the table's records
        await page.goto(RECORDS_PAGE)
        const toolbar = page.getByRole('toolbar', { name: 'Record controls', exact: true })
        const where = `at ${viewport.width}px`

        // THEN: the primary action and one « More » are in view; the two
        // secondary actions are not buttons beside them
        await expect(toolbar.getByRole('button', { name: 'Add a record' }), where).toBeVisible()
        await expect(toolbar.getByRole('button', { name: 'Download a copy' }), where).toHaveCount(0)
        await expect(toolbar.getByRole('button', { name: 'Import a file' }), where).toHaveCount(0)
        const more = toolbar.getByRole('button', { name: 'More', exact: true })
        await expect(more, where).toBeVisible()

        // WHEN: the operator opens « More »
        await more.click()

        // THEN: it holds the two, by the words they had as buttons
        await expect(page.getByRole('menuitem', { name: 'Download a copy' }), where).toBeVisible()
        await expect(page.getByRole('menuitem', { name: 'Import a file' }), where).toBeVisible()
        await page.keyboard.press('Escape')
      }

      // WHEN: the operator picks Import a file
      await page
        .getByRole('toolbar', { name: 'Record controls', exact: true })
        .getByRole('button', { name: 'More', exact: true })
        .click()
      await page.getByRole('menuitem', { name: 'Import a file' }).click()

      // THEN: the import wizard opens, as the button opened it
      await expect(page.getByRole('dialog')).toBeVisible()
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-023: at 390px the header shows the words Menu and Search beside their icons, and the current page stays readable',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: the console on a phone, on a records page three crumbs deep
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await page.setViewportSize(MOBILE)

      // WHEN: the operator reads the header bar
      await page.goto(RECORDS_PAGE)

      // THEN: the menu button and the search button each show their word, drawn
      // at a readable size beside the icon (a screen-reader-only word is a 1px box)
      for (const [name, word] of [
        [/^Menu$/, 'Menu'],
        [/^Search…?$/, 'Search'],
      ] as const) {
        const button = page.getByRole('button', { name })
        await expect(button, word).toBeVisible()
        const drawn = await button.evaluate((element, text) => {
          const holder = [...element.querySelectorAll('*')].find(
            (node) => node.children.length === 0 && node.textContent?.trim() === text
          )
          return holder?.getBoundingClientRect().width ?? 0
        }, word)
        expect(drawn, `the word « ${word} » is drawn`).toBeGreaterThan(20)
      }

      // AND: the current page is still drawn in full beside them
      const current = page.getByTestId('breadcrumb').locator('[aria-current="page"]')
      await expect(current).toBeInViewport()
      expect(
        await current.evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
        'the current page is truncated'
      ).toBe(true)
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-022: on a host declaring no design, the records toolbar draws every button and its search field between 32 and 36px high, at 1280 and at 390 wide',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the console of an app with one table holding a record,
      // on a host declaring no design
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await executeQuery("INSERT INTO contacts (email) VALUES ('ada@northwind.example')")

      for (const viewport of [LAPTOP, MOBILE]) {
        await page.setViewportSize(viewport)

        // WHEN: the operator opens the table's records
        await page.goto(RECORDS_PAGE)

        // THEN: each control the toolbar draws, Add a record and the search
        // included, is drawn at shadcn's toolbar size, 32 to 36px
        const controls = await expectSettledRecordControls(page, viewport)
        expect(controls.length, 'the toolbar draws no control').toBeGreaterThan(1)
        const outside = controls.filter(({ height }) => height < 32 || height > 36)
        expect.soft(outside, `at ${viewport.width}px: controls outside 32–36px`).toEqual([])
      }
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-026: on a table’s records, the cells read at 0.875rem: 14px at the browser’s default text size, and 17.5px once the reader raises the root size to 20px',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the console, on a laptop, with one contact recorded,
      // on a host declaring no design
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      await executeQuery("INSERT INTO contacts (email) VALUES ('ada@northwind.example')")
      await page.setViewportSize(LAPTOP)

      // WHEN: the operator opens the table's records
      await page.goto(RECORDS_PAGE)
      const cell = page
        .locator('#admin-surface-content')
        .getByText('ada@northwind.example', { exact: true })
        .first()
      await expect(cell).toBeVisible()

      // THEN: the value reads at 14px at the default 16px root
      expect(await fontSizeOf(cell)).toBe(14)

      // WHEN: the reader raises the browser's text size, which moves the root
      await page.addStyleTag({ content: 'html { font-size: 20px !important; }' })

      // THEN: the value grows with it, 0.875 of the root, because type is set in rem
      await expect.poll(() => fontSizeOf(cell)).toBe(17.5)
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-027: on a 1280 × 800 screen, a table holding 40 records shows at least 15 of them wholly in view, as table rows, before the operator scrolls',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the console, with forty contacts recorded, on a host
      // declaring no design
      await bootAndSignInConsole({ startServerWithSchema, signIn }, responsiveApp, ADMIN)
      const values = Array.from(
        { length: 40 },
        (_, index) => `('contact-${String(index + 1).padStart(2, '0')}@northwind.example')`
      ).join(', ')
      await executeQuery(`INSERT INTO contacts (email) VALUES ${values}`)
      await page.setViewportSize(LAPTOP)

      // WHEN: the operator opens the table's records
      await page.goto(RECORDS_PAGE)
      const content = page.locator('#admin-surface-content')
      await expect(content.getByText('@northwind.example').first()).toBeVisible()

      // THEN: the records are table rows, and at least fifteen of them are
      // wholly on the screen without scrolling
      const inView = await content.locator('tbody tr').evaluateAll(
        (rows) =>
          rows.filter((row) => {
            const box = row.getBoundingClientRect()
            return (
              box.height > 0 &&
              box.top >= 0 &&
              box.bottom <= window.innerHeight &&
              (row.textContent ?? '').includes('@northwind.example')
            )
          }).length
      )
      expect(inView, 'records wholly in view at 1280 × 800').toBeGreaterThanOrEqual(15)
    }
  )

  // DEC-1689 point 15: Stock movements, which declares a description and three
  // views, shows at least fifteen records at 1280 × 800. Counted as the operator sees
  // them: inside the grid's own scroll box, above its pinned pager, and on the screen.
  test(
    'ADMIN-DASHBOARD-RESPONSIVE-030: on a 1280 × 800 screen, a table holding 40 records shows at least 15 of them wholly visible inside its grid before the operator scrolls, whether it declares a description and three views or neither',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn, executeQuery }) => {
      // GIVEN: an admin on the console, with forty stock movements recorded in
      // a table that describes itself and declares three views
      await bootAndSignInConsole({ startServerWithSchema, signIn }, viewsApp, ADMIN)
      const values = Array.from(
        { length: 40 },
        (_, index) =>
          `('MV-${String(index + 1).padStart(3, '0')}', '${index % 4 === 0 ? 'Received' : 'Dispatched'}')`
      ).join(', ')
      await executeQuery(`INSERT INTO movements (reference, kind) VALUES ${values}`)
      await page.setViewportSize(LAPTOP)

      // WHEN: the operator opens the table's records
      await page.goto('/_admin/records/movements')
      const content = page.locator('#admin-surface-content')
      await expect(content.getByText('MV-0', { exact: false }).first()).toBeVisible()
      await expect(content.getByText('Deliveries only', { exact: true })).toBeVisible()

      // THEN: at least fifteen records are wholly visible: on the screen, inside
      // every box that clips them, and not under the grid's pager
      const visible = await expectWhollyVisibleRows(content, 'MV-')
      expect(visible, 'records wholly visible at 1280 × 800').toBeGreaterThanOrEqual(15)

      // WHEN: the operator opens a table declaring neither views nor a
      // description, holding forty records
      const companies = Array.from(
        { length: 40 },
        (_, index) => `('CO-${String(index + 1).padStart(3, '0')}')`
      ).join(', ')
      await executeQuery(`INSERT INTO companies (company) VALUES ${companies}`)
      await page.goto('/_admin/records/companies')
      await expect(content.getByText('CO-0', { exact: false }).first()).toBeVisible()

      // THEN: fifteen of them are wholly visible too
      expect(
        await expectWhollyVisibleRows(content, 'CO-'),
        'companies wholly visible at 1280 × 800'
      ).toBeGreaterThanOrEqual(15)
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-028: on a 1440 × 900 screen, for a host declaring eight tables, a form, an automation and a bucket, the sidebar fits the screen as the console opens it: its navigation does not scroll and the account footer is in view',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console of a stock app's size, on a desktop
      await bootAndSignInConsole({ startServerWithSchema, signIn }, stockApp, ADMIN)
      await page.setViewportSize(DESKTOP)

      // WHEN: the operator opens a table's records, its group opened by the
      // console as it opens it on load
      await page.goto('/_admin/records/products')
      const sidebar = page.getByTestId('admin-sidebar')
      await expect(sidebar.getByRole('link', { name: /Products/ }).first()).toBeVisible()

      // THEN: the navigation holds every row without scrolling: no scroller in
      // the sidebar has more to show than its box
      const overflow = await sidebar.evaluate((root) =>
        Math.max(
          0,
          ...[root, ...root.querySelectorAll('*')]
            .filter((element) => /auto|scroll/.test(getComputedStyle(element).overflowY))
            .map((element) => element.scrollHeight - element.clientHeight)
        )
      )
      expect(overflow, 'the sidebar navigation scrolls').toBeLessThanOrEqual(1)

      // AND: the account footer is on the screen
      await expect(sidebar.getByRole('button', { name: 'Account' })).toBeInViewport()
    }
  )

  test(
    'ADMIN-DASHBOARD-RESPONSIVE-029: the sidebar folds each named group behind its label: the group holding the current page opens on arrival, every other group is shut, and the operator opens one by pressing its label',
    { tag: ['@spec', '@domain:admin'] },
    async ({ startServerWithSchema, page, signIn }) => {
      // GIVEN: an admin on the console of a stock app's size, on a desktop, with
      // no automation run recorded, so no group carries a failure count
      await bootAndSignInConsole({ startServerWithSchema, signIn }, stockApp, ADMIN)
      await page.setViewportSize(DESKTOP)

      // WHEN: the operator opens the Products records, which the Data group lists
      await page.goto('/_admin/records/products')
      const sidebar = page.getByTestId('admin-sidebar')
      const data = sidebar.getByRole('button', { name: 'Data', exact: true })

      // THEN: the Data group is open, and its Products entry is shown as the
      // current page
      await expect(data).toHaveAttribute('aria-expanded', 'true')
      await expect(sidebar.getByRole('link', { name: /Products/ }).first()).toHaveAttribute(
        'aria-current',
        'page'
      )

      // AND: every other named group is shut, its entries out of view until
      // its label is pressed
      for (const group of [
        'Activity',
        'Audience',
        'People & access',
        'Instance',
        'Developers',
        'Design',
      ]) {
        await expect(
          sidebar.getByRole('button', { name: group, exact: true }),
          `the ${group} group is open on arrival`
        ).toHaveAttribute('aria-expanded', 'false')
      }
      await expect(page.getByTestId('developer-nav-api')).toBeHidden()

      // WHEN: the operator presses the Developers label
      const developers = sidebar.getByRole('button', { name: 'Developers', exact: true })
      await expect(developers).toBeEnabled()
      await developers.click()

      // THEN: the group opens and its API entry can be followed
      await expect(developers).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByTestId('developer-nav-api')).toBeVisible()
    }
  )
})

/** A host of a stock app's size: eight tables, a form, an automation and a bucket. */
const stockApp = {
  name: 'admin-dashboard-responsive-stock-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    'products',
    'suppliers',
    'movements',
    'counts',
    'count_uploads',
    'corrections',
    'reorder_lists',
    'warehouses',
  ].map((name) => ({ name, fields: [{ name: 'title', type: 'single-line-text' as const }] })),
  forms: [
    {
      id: 1,
      name: 'supplier-request',
      title: 'Supplier request',
      submitTo: { table: 'suppliers' },
      fields: [{ kind: 'table-field' as const, column: 'title', required: true }],
    },
  ],
  automations: [
    {
      name: 'restock-alert',
      trigger: { type: 'webhook' as const, method: 'POST' as const },
      actions: [
        {
          name: 'ping',
          type: 'http' as const,
          operator: 'request' as const,
          props: { url: 'http://localhost:99999/restock', method: 'GET' as const },
        },
      ],
    },
  ],
  buckets: [{ name: 'documents' }],
}

/**
 * A stock ledger as the inventory template declares one: a table that describes
 * itself and offers three views, so its records page carries a heading, a
 * description, the record toolbar and a Views group above the grid.
 */
const viewsApp = {
  name: 'admin-dashboard-responsive-views-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'movements',
      label: 'Stock movement',
      labelPlural: 'Stock movements',
      description: 'Every delivery, dispatch and correction, one line each.',
      fields: [
        { name: 'reference', type: 'single-line-text' as const, label: 'Reference' },
        {
          name: 'kind',
          type: 'single-select' as const,
          label: 'Kind',
          options: ['Received', 'Dispatched'],
        },
      ],
      views: [
        {
          id: 'latest',
          name: 'Latest first',
          isDefault: true,
          sorts: [{ field: 'reference', direction: 'desc' as const }],
        },
        { id: 'by_kind', name: 'Grouped by kind', groupBy: { field: 'kind' } },
        {
          id: 'deliveries',
          name: 'Deliveries only',
          filters: { and: [{ field: 'kind', operator: 'equals' as const, value: 'Received' }] },
        },
      ],
    },
    {
      // A table that declares neither views nor a description.
      name: 'companies',
      labelPlural: 'Companies',
      fields: [{ name: 'company', type: 'single-line-text' as const, label: 'Company' }],
    },
  ],
}

/**
 * How many records whose text holds `marker` are WHOLLY visible: on the screen,
 * inside every box that clips them, and above the grid's pinned pager. Named
 * `expect…` so the progress scan sees the assertions the callers make on it.
 */
const expectWhollyVisibleRows = (content: Locator, marker: string): Promise<number> =>
  content.locator('tbody tr').evaluateAll((rows, text) => {
    const pager = document.querySelector('[data-slot="data-table-pagination"]')
    const pagerTop = pager?.getBoundingClientRect().top ?? window.innerHeight
    return rows.filter((row) => {
      const box = row.getBoundingClientRect()
      if (box.height === 0 || !(row.textContent ?? '').includes(text)) return false
      let bottom = Math.min(window.innerHeight, pagerTop)
      let top = 0
      for (let parent = row.parentElement; parent !== null; parent = parent.parentElement) {
        if (/auto|scroll|hidden|clip/.test(getComputedStyle(parent).overflowY)) {
          const clip = parent.getBoundingClientRect()
          bottom = Math.min(bottom, clip.bottom)
          top = Math.max(top, clip.top)
        }
      }
      return box.top >= top - 0.5 && box.bottom <= bottom + 0.5
    }).length
  }, marker)

/** The `sm` breakpoint, where the console's lists turn from items into tables. */
const SM_BREAKPOINT = { width: 640, height: 900 }

/** A drawn element's computed font size, in CSS pixels. */
const fontSizeOf = (locator: Locator): Promise<number> =>
  locator.evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))

/**
 * How tall a control's target is: its box, or the span around its centre a
 * press still lands on, read as {@link controlsUnder} reads it.
 */
const targetHeight = (locator: Locator): Promise<number> =>
  locator.evaluate((control) => {
    const box = control.getBoundingClientRect()
    const x = box.left + box.width / 2
    const y = box.top + box.height / 2
    const lands = (dy: number): boolean => {
      const hit = document.elementFromPoint(x, y + dy)
      return hit !== null && (hit === control || control.contains(hit))
    }
    const reach = (direction: number): number => {
      let step = 0
      while (step < 40 && lands(direction * (step + 1))) step += 1
      return step
    }
    return Math.max(Math.round(box.height), reach(-1) + reach(1) + 1)
  })

/** The phone item of a grid drawn as rows, by the title it carries. */
const phoneItem = (page: Page, title: string) => itemTitled(page, title).first()

/** How far the page scrolls sideways, in CSS pixels. */
const sidewaysScroll = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

/**
 * Every control the records toolbar draws, by name and height, once the toolbar
 * holds its final set.
 *
 * The server draws the search box, Add a record and a disabled stand-in for
 * More. As the page's scripts load, the stand-in is replaced by the menu's own
 * button, and Add filter joins the row, then View on a phone, where the records
 * are items without column headers. So each is waited for by name first, and
 * the row is then read in ONE evaluation: a list of elements found in one trip
 * and measured in the next can hold a button replaced in between, and a button
 * out of the document measures 0. A control drawn with no height is still read,
 * because only what is hidden by style is left out. Named `expect…` so the
 * progress scan sees the assertions the callers make on it.
 */
const expectSettledRecordControls = async (
  page: Page,
  viewport: { readonly width: number }
): Promise<readonly { readonly name: string; readonly height: number }[]> => {
  const toolbar = page.getByRole('toolbar', { name: 'Record controls', exact: true })
  await expect(toolbar.getByRole('button', { name: 'Add a record' })).toBeVisible()
  await expect(toolbar.getByRole('button', { name: 'More', exact: true })).toBeEnabled()
  await expect(toolbar.getByRole('button', { name: 'Add filter', exact: true })).toBeVisible()
  if (viewport.width < SM_BREAKPOINT.width) {
    await expect(toolbar.getByRole('button', { name: 'View', exact: true })).toBeVisible()
  }
  return toolbar.evaluate((row) =>
    [...row.querySelectorAll('button, input')]
      .filter((control) => control.checkVisibility({ visibilityProperty: true }))
      .map((control) => ({
        name: (
          control.getAttribute('aria-label') ??
          control.getAttribute('placeholder') ??
          control.textContent ??
          ''
        )
          .trim()
          .slice(0, 30),
        height: Math.round(control.getBoundingClientRect().height),
      }))
  )
}

/** A laptop screen, the width DEC-1300's criteria are read at beside the phone. */
const LAPTOP = { width: 1280, height: 800 }

/** The pages read for the console's scale: the Overview, a records grid, Users. */
const SCALE_PAGES = ['/_admin', RECORDS_PAGE, '/_admin/users'] as const

/**
 * The text sizes an operator reads on the page: the page heading's, the median
 * of every drawn text run, and every run under `floor` px. Text that is not
 * drawn (a zero-size box, hidden, `aria-hidden`, or visually hidden for screen
 * readers) is not read, so it is not measured.
 */
const readingSizes = (page: Page, floor: number) =>
  page.evaluate((floor) => {
    const heading = document.querySelector('h1')
    const sizes: number[] = []
    const under: string[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? ''
      const parent = node.parentElement
      if (text === '' || parent === null) continue
      const box = parent.getBoundingClientRect()
      const style = getComputedStyle(parent)
      if (box.width === 0 || box.height === 0 || style.visibility === 'hidden') continue
      if (parent.closest('[aria-hidden="true"], .sr-only, script, style') !== null) continue
      const size = parseFloat(style.fontSize)
      sizes.push(size)
      if (size < floor) under.push(`${size}px "${text.slice(0, 30)}"`)
    }
    sizes.sort((a, b) => a - b)
    return {
      heading: heading === null ? 0 : parseFloat(getComputedStyle(heading).fontSize),
      median: sizes[Math.floor(sizes.length / 2)] ?? 0,
      under,
    }
  }, floor)

/**
 * Every drawn control whose hit area is shorter than `floor` px, named by its slot and
 * text. The hit area is how far above and below its centre a press still lands
 * on the control (or a label wrapping it), read with `elementFromPoint`, so a
 * target enlarged around an unchanged look counts as a larger box does. The skip
 * link is drawn only on focus, and a switch's or checkbox's 1px native input is
 * the hidden half of a control measured by its visible half, so neither counts.
 */
const controlsUnder = (page: Page, floor: number) =>
  page.evaluate((floor) => {
    const selector =
      'button, a[href], input:not([type="hidden"]), select, [role="tab"], [role="checkbox"], [role="switch"], [role="combobox"]'
    const short: string[] = []
    for (const control of document.querySelectorAll<HTMLElement>(selector)) {
      const box = control.getBoundingClientRect()
      if (box.width <= 1 || box.height <= 1 || getComputedStyle(control).visibility === 'hidden') {
        continue
      }
      const name = (control.getAttribute('aria-label') ?? control.textContent ?? '').trim()
      if (name.startsWith('Skip to')) continue
      const x = box.left + box.width / 2
      const y = box.top + box.height / 2
      const lands = (dy: number): boolean => {
        const hit = document.elementFromPoint(x, y + dy)
        if (hit === null) return false
        if (hit === control || control.contains(hit)) return true
        const label = hit.closest('label')
        return label !== null && label.contains(control)
      }
      const reach = (direction: number): number => {
        let step = 0
        while (step < 40 && lands(direction * (step + 1))) step += 1
        return step
      }
      const height = Math.max(Math.round(box.height), reach(-1) + reach(1) + 1)
      if (height < floor) {
        const slot = control.getAttribute('data-slot') ?? control.tagName.toLowerCase()
        short.push(`${slot} ${height}px "${name.slice(0, 30)}"`)
      }
    }
    return short
  }, floor)
