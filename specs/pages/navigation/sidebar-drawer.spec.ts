/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  captureCliCommand,
  cleanupTempConfigFile,
  createTempConfigFile,
} from '@/specs/fixtures/cli'
import type { Locator, Page } from '@playwright/test'

/**
 * E2E specs for `sidebar.drawer` — the sidebar folding into a drawer behind a
 * menu button on a narrow screen.
 *
 * Source: src/domain/models/app/pages/components/component-types/layout/sidebar.ts
 * Source: src/domain/models/app/pages/sidebar-nav-validation.ts
 *
 * On a phone a sidebar of any width costs the reader the page beside it. Below
 * `drawer.below` the sidebar leaves the layout, one menu button takes its place,
 * and pressing it opens the same groups as a modal dialog. At the breakpoint and
 * above nothing changes.
 *
 * ─── HOW "NOT VISIBLE" IS READ ──────────────────────────────────────────────
 *
 * A role query ignores an element hidden by `display: none` or
 * `visibility: hidden`. So "the sidebar is not in the layout" is read as "no
 * entry link is exposed", which a closed `dialog`, a hidden wrapper and a
 * removed node all satisfy alike, and which a restyle cannot fake. Every
 * reading is a role, an `aria-*` state, the focused element, the viewport or
 * the scroll offset — never a class name.
 */

/** A phone: below the `md` breakpoint the fixture names. */
const PHONE = { width: 390, height: 844 }

/** A desktop: well above `md`, where the sidebar must stay inline. */
const DESKTOP = { width: 1280, height: 900 }

/** The accessible name the fixture gives the menu button. */
const MENU = 'Intranet menu'

const NAV_GROUPS = [
  {
    label: 'Team',
    items: [
      { label: 'Directory', href: '/directory', icon: 'users' },
      { label: 'Announcements', href: '/announcements', icon: 'megaphone' },
      { label: 'Past announcements', href: '/announcements#archive', icon: 'archive' },
    ],
  },
  {
    label: 'Resources',
    items: [
      { label: 'Handbook', href: '/handbook', icon: 'book-open' },
      { label: 'IT requests', href: '/it-requests', icon: 'laptop' },
    ],
  },
] as const

/**
 * The staff directory is long enough to scroll on a phone, which is what lets
 * -002 prove the page behind an open drawer is held still.
 */
const STAFF = [
  'Amélie Bernard — People operations',
  'Bastien Moreau — Finance',
  'Camille Laurent — Engineering',
  'David Petit — Engineering',
  'Élodie Garnier — Customer success',
  'Fabien Roux — Sales',
  'Gaëlle Fournier — Marketing',
  'Hugo Girard — Engineering',
  'Inès Bonnet — Legal',
  'Julien Dupont — IT support',
  'Karima Lambert — Customer success',
  'Louis Fontaine — Sales',
  'Manon Rousseau — Design',
  'Nicolas Vincent — Engineering',
  'Océane Muller — Finance',
  'Paul Lefèvre — Operations',
  'Quentin Faure — IT support',
  'Rose André — Marketing',
  'Samuel Mercier — Engineering',
  'Théo Blanc — Design',
  'Ursula Guérin — People operations',
  'Victor Boyer — Sales',
  'Yasmine Chevalier — Legal',
  'Zoé Masson — Operations',
] as const

const sidebar = { type: 'sidebar', drawer: { below: 'md', label: MENU }, groups: NAV_GROUPS }

const pageWith = (
  id: string,
  path: string,
  title: string,
  body: readonly Record<string, unknown>[]
) => ({
  id,
  name: id,
  path,
  meta: { lang: 'en-US', title, description: `${title} — Northwind intranet` },
  components: [sidebar, { type: 'text', element: 'h1', content: title }, ...body],
})

/** A company intranet: a grouped sidebar beside four pages. */
const intranetApp = {
  name: 'northwind-intranet',
  pages: [
    pageWith(
      'directory',
      '/directory',
      'Team directory',
      STAFF.flatMap((person, index) => [
        { type: 'text', element: 'h2', content: person },
        {
          type: 'text',
          element: 'p',
          content: `${index % 2 === 0 ? 'Paris' : 'Lyon'} office · extension ${2100 + index}`,
        },
      ])
    ),
    pageWith('announcements', '/announcements', 'Announcements', [
      { type: 'text', element: 'p', content: 'The office closes early on Friday.' },
      {
        type: 'text',
        element: 'h2',
        content: 'Past announcements',
        props: { id: 'archive' },
      },
      { type: 'text', element: 'p', content: 'The new expense policy starts in October.' },
    ]),
    pageWith('handbook', '/handbook', 'Handbook', [
      { type: 'text', element: 'p', content: 'How we work, in one place.' },
    ]),
    pageWith('it-requests', '/it-requests', 'IT requests', [
      { type: 'text', element: 'p', content: 'Ask for a laptop, a licence or an access.' },
    ]),
  ],
}

/** The same intranet in French: the drawer's own chrome speaks the page language. */
const frenchIntranetApp = {
  ...intranetApp,
  name: 'northwind-intranet-fr',
  pages: intranetApp.pages.map((entry) => ({
    ...entry,
    meta: { ...entry.meta, lang: 'fr-FR' },
  })),
}

/** The intranet whose sidebar carries the reader's account in its footer. */
const footedIntranetApp = {
  ...intranetApp,
  name: 'northwind-intranet-footed',
  pages: intranetApp.pages.map((entry) => ({
    ...entry,
    components: entry.components.map((component) =>
      component === sidebar
        ? {
            ...sidebar,
            footer: [{ type: 'button', variant: 'ghost', label: 'Claire Martin — account' }],
          }
        : component
    ),
  })),
}

/** The narrowest common phone: 375 pixels wide. */
const SMALL_PHONE = { width: 375, height: 812 }

/**
 * The intranet whose sidebar footer holds the reader's account menu and a help
 * popover, as an app puts them below the navigation.
 */
const accountMenuIntranetApp = {
  ...intranetApp,
  name: 'northwind-intranet-account-menu',
  pages: intranetApp.pages.map((entry) => ({
    ...entry,
    components: entry.components.map((component) =>
      component === sidebar
        ? {
            ...sidebar,
            footer: [
              {
                type: 'dropdown-menu',
                triggerLabel: 'Claire Martin',
                menuItems: [
                  { label: 'Profile', action: { type: 'navigate', path: '/handbook' } },
                  { label: 'IT requests', action: { type: 'navigate', path: '/it-requests' } },
                ],
              },
              {
                type: 'popover',
                children: [
                  { type: 'button', variant: 'ghost', props: { label: 'IT help' } },
                  { type: 'text', element: 'p', content: 'Call the IT desk on extension 4410.' },
                ],
              },
            ],
          }
        : component
    ),
  })),
}

/**
 * Is `target` the element a press at its centre would reach? A popup drawn in
 * the page BEHIND a modal dialog is covered by the dialog's top layer, so the
 * element at that point is the dialog (or its backdrop), never the popup.
 */
const isTopmostAtCentre = (target: Locator): Promise<boolean> =>
  target.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return hit !== null && (hit === element || element.contains(hit))
  })

/** Is the document's focused element inside `container`? */
const holdsFocus = (container: Locator): Promise<boolean> =>
  container.evaluate((element) => element.contains(document.activeElement))

/** Open the drawer from its menu button and return the dialog. */
const openDrawer = async (page: Page): Promise<Locator> => {
  await page.getByRole('button', { name: MENU }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  return dialog
}

/**
 * The drawer's menu button named `sidebar-trigger`, shadcn/ui's name for the
 * control that opens a sidebar, while it keeps its accessible name, its
 * collapsed state and the drawer it controls.
 */
const expectSidebarTrigger = async (page: Page): Promise<void> => {
  const button = page.getByRole('button', { name: MENU })
  await expect(button).toHaveAttribute('data-slot', 'sidebar-trigger')
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await expect(button).toHaveAttribute('aria-controls', /.+/)
}

/**
 * `sovrium validate` over a console whose sidebar declares a rail below `lg`
 * and a drawer below `drawerBelow`, cleaning up the temp file either way.
 */
const validateDrawerBeside = async (drawerBelow: string) => {
  const configPath = await createTempConfigFile(
    JSON.stringify({
      name: 'northwind-console',
      pages: [
        {
          id: 'directory',
          name: 'directory',
          path: '/directory',
          components: [
            {
              type: 'sidebar',
              rail: { below: 'lg' },
              drawer: { below: drawerBelow },
              groups: NAV_GROUPS,
            },
          ],
        },
      ],
    }),
    'json'
  )
  try {
    return await captureCliCommand('validate', [configPath])
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

/** The accessible names of the two menu buttons in the two-sidebar shell. */
const MAIN_MENU = 'Main menu'
const SECTION_MENU = 'Section menu'

/**
 * shadcn/ui's sidebar-15 anatomy: an app sidebar on the left, and a second
 * sidebar for the section the reader is in — either against the right edge or
 * as a second left one. Both are SHELL sidebars (they fold to icons) and both
 * fold into a drawer below `md`, so on a phone each draws its own menu button.
 */
const twoDrawerApp = (sectionSide: 'left' | 'right') => ({
  name: `northwind-handbook-${sectionSide}`,
  pages: [
    {
      id: 'handbook',
      name: 'handbook',
      path: '/handbook',
      meta: { lang: 'en-US', title: 'Handbook', description: 'Handbook — Northwind intranet' },
      components: [
        {
          type: 'flex',
          props: { className: 'flex h-svh w-full flex-col md:flex-row' },
          children: [
            {
              type: 'sidebar',
              collapsible: 'icon',
              drawer: { below: 'md', label: MAIN_MENU },
              groups: [
                {
                  label: 'Workspace',
                  items: [{ label: 'Inbox', href: '/inbox', icon: 'inbox' }],
                },
              ],
            },
            {
              type: 'container',
              children: [
                { type: 'text', element: 'h1', content: 'Handbook' },
                {
                  type: 'sidebar',
                  collapsible: 'icon',
                  side: sectionSide,
                  drawer: { below: 'md', label: SECTION_MENU },
                  groups: [
                    {
                      label: 'On this page',
                      items: [
                        { label: 'Expense policy', href: '/handbook#expenses', icon: 'book-open' },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  ],
})

/** Is the point at the centre of `button` drawn by the button itself? */
const isUncovered = (button: Locator): Promise<boolean> =>
  button.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    return hit !== null && (hit === element || element.contains(hit))
  })

/**
 * On a phone, two drawer sidebars on one page keep BOTH menu buttons reachable:
 * each visible, their boxes apart, neither drawn under the other — and with the
 * section sidebar on the right, each button stands on its own side. Each button
 * then opens its own drawer and only its own.
 */
const expectTwoReachableDrawers = async (
  page: Page,
  sectionSide: 'left' | 'right'
): Promise<void> => {
  await page.goto('/handbook')
  await expect(page.getByRole('heading', { name: 'Handbook', level: 1 })).toBeVisible()
  const main = page.getByRole('button', { name: MAIN_MENU, exact: true })
  const section = page.getByRole('button', { name: SECTION_MENU, exact: true })

  // Both buttons are drawn
  await expect(main).toBeVisible()
  await expect(section).toBeVisible()

  // Their boxes do not intersect
  const a = await main.boundingBox()
  const b = await section.boundingBox()
  expect(a, 'the main menu button has no box').not.toBeNull()
  expect(b, 'the section menu button has no box').not.toBeNull()
  if (a === null || b === null) return
  const apart =
    a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
  expect(apart, `the two menu buttons overlap (${sectionSide} section sidebar)`).toBe(true)

  // Neither is covered: the point at each centre is that button
  expect(await isUncovered(main), 'the main menu button is covered').toBe(true)
  expect(await isUncovered(section), 'the section menu button is covered').toBe(true)

  // With the section sidebar on the right, each button stands on its own side
  if (sectionSide === 'right') {
    expect(a.x + a.width / 2).toBeLessThan(PHONE.width / 2)
    expect(b.x + b.width / 2).toBeGreaterThan(PHONE.width / 2)
  }

  // The section button opens the section drawer, and only it
  await section.click()
  let dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Expense policy', exact: true })).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Inbox', exact: true })).toHaveCount(0)
  await expect(section).toHaveAttribute('aria-expanded', 'true')
  await expect(main).toHaveAttribute('aria-expanded', 'false')

  // Escape closes it and focus returns to the section button
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(section).toBeFocused()

  // The main button opens the app drawer, and only it
  await main.click()
  dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Inbox', exact: true })).toBeVisible()
  await expect(dialog.getByRole('link', { name: 'Expense policy', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test.describe('US-PAGES-NAVIGATION-SIDEBAR-DRAWER: Sidebar Drawer', () => {
  test(
    'APP-PAGES-SIDEBAR-DRAWER-001: below the drawer breakpoint the sidebar leaves the layout and a collapsed menu button takes its place',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an intranet whose sidebar declares `drawer: { below: md }`
      await startServerWithSchema(intranetApp)
      await page.setViewportSize(PHONE)

      // WHEN: a reader opens the directory on a phone
      await page.goto('/directory')
      await expect(page.getByRole('heading', { name: 'Team directory' })).toBeVisible()

      // THEN: no sidebar entry is exposed — the sidebar is out of the layout
      await expect(page.getByRole('link', { name: 'Directory' })).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'IT requests' })).toHaveCount(0)

      // AND: one menu button takes its place, collapsed, naming what it controls
      const button = page.getByRole('button', { name: MENU })
      await expect(button).toBeVisible()
      await expect(button).toHaveAttribute('aria-expanded', 'false')
      await expect(button).toHaveAttribute('aria-controls', /.+/)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DRAWER-002: the menu button opens the drawer as a modal dialog holding every sidebar group, with focus inside and the page behind held still',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the intranet on a phone, on a directory long enough to scroll
      await startServerWithSchema(intranetApp)
      await page.setViewportSize(PHONE)
      await page.goto('/directory')
      const scrollable = await page.evaluate(
        () => document.documentElement.scrollHeight > window.innerHeight + 200
      )
      expect(scrollable, 'the directory is too short to prove a scroll lock').toBe(true)

      // WHEN: the reader presses the menu button
      const button = page.getByRole('button', { name: MENU })
      await button.click()

      // THEN: a modal dialog opens, and it is the element the button controls
      const dialog = page.getByRole('dialog')
      await expect(dialog).toBeVisible()
      await expect(button).toHaveAttribute('aria-expanded', 'true')
      const controlled = await button.getAttribute('aria-controls')
      await expect(dialog).toHaveAttribute('id', controlled ?? '')
      const modal =
        (await dialog.evaluate(
          (element) => element instanceof HTMLDialogElement && element.matches(':modal')
        )) || (await dialog.getAttribute('aria-modal')) === 'true'
      expect(modal, 'the drawer is not modal').toBe(true)

      // AND: it holds every group and every entry of the sidebar
      await expect(dialog.getByText('Team', { exact: true })).toBeVisible()
      await expect(dialog.getByText('Resources', { exact: true })).toBeVisible()
      for (const name of [
        'Directory',
        'Announcements',
        'Past announcements',
        'Handbook',
        'IT requests',
      ]) {
        await expect(dialog.getByRole('link', { name, exact: true })).toBeVisible()
      }

      // AND: focus has moved into the drawer
      await expect.poll(() => holdsFocus(dialog)).toBe(true)

      // AND: the page behind does not scroll while the drawer is open
      await page.mouse.move(PHONE.width - 10, PHONE.height / 2)
      await page.mouse.wheel(0, 600)
      await page.keyboard.press('PageDown')
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DRAWER-003: Escape or a click on the backdrop closes the drawer and focus returns to the menu button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the intranet on a phone, with the drawer open
      await startServerWithSchema(intranetApp)
      await page.setViewportSize(PHONE)
      await page.goto('/handbook')
      const button = page.getByRole('button', { name: MENU })
      await openDrawer(page)

      // WHEN: the reader presses Escape
      await page.keyboard.press('Escape')

      // THEN: the drawer is gone, the button says so, and focus is back on it
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(button).toHaveAttribute('aria-expanded', 'false')
      await expect(button).toBeFocused()

      // WHEN: the reader opens it again and taps the backdrop beside the panel
      await openDrawer(page)
      await page.mouse.click(PHONE.width - 8, PHONE.height / 2)

      // THEN: the drawer closes the same way
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(button).toHaveAttribute('aria-expanded', 'false')
      await expect(button).toBeFocused()
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DRAWER-004: following an entry from the drawer navigates and leaves the drawer closed, including an entry on the same page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the intranet on a phone, on the directory
      await startServerWithSchema(intranetApp)
      await page.setViewportSize(PHONE)
      await page.goto('/directory')

      // WHEN: the reader follows Announcements from the drawer
      let dialog = await openDrawer(page)
      await dialog.getByRole('link', { name: 'Announcements', exact: true }).click()

      // THEN: the announcements page is open and the drawer is closed
      await expect(page).toHaveURL('/announcements')
      await expect(page.getByRole('heading', { name: 'Announcements', level: 1 })).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // WHEN: the reader follows an entry that stays on this page — no page
      // load will close the drawer for it, so only the drawer itself can
      dialog = await openDrawer(page)
      await dialog.getByRole('link', { name: 'Past announcements' }).click()

      // THEN: the address moves to the section and the drawer is closed
      await expect(page).toHaveURL('/announcements#archive')
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('button', { name: MENU })).toHaveAttribute(
        'aria-expanded',
        'false'
      )
      await expect(page.getByRole('heading', { name: 'Past announcements' })).toBeInViewport()
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DRAWER-005: at and above the breakpoint the sidebar renders inline and no menu button is drawn, while the same sidebar folds at a phone width',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the intranet on a desktop
      await startServerWithSchema(intranetApp)
      await page.setViewportSize(DESKTOP)

      // WHEN: a reader opens the directory
      await page.goto('/directory')

      // THEN: the sidebar is inline — its groups and entries are in the layout
      for (const name of ['Directory', 'Announcements', 'Handbook', 'IT requests']) {
        await expect(page.getByRole('link', { name, exact: true })).toBeVisible()
      }
      await expect(page.getByText('Resources', { exact: true })).toBeVisible()

      // AND: no menu button and no dialog exist at this width
      await expect(page.getByRole('button', { name: MENU })).toHaveCount(0)
      await expect(page.getByRole('dialog')).toHaveCount(0)

      // WHEN: the same page is narrowed to a phone
      await page.setViewportSize(PHONE)

      // THEN (vacuity guard): the button appears and the entries leave, so the
      // absence above is the breakpoint at work rather than a button that
      // never renders
      await expect(page.getByRole('button', { name: MENU })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Directory', exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DRAWER-006: validate refuses a drawer whose breakpoint is not narrower than the rail declared beside it',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: a sidebar declaring a rail below lg and a drawer below md — the
      // phone-drawer, laptop-rail, desktop-full console (control)
      // WHEN: the drawer owns the narrowest range
      const composed = await validateDrawerBeside('md')

      // THEN (control): the pairing is accepted
      expect(composed.exitCode, composed.stderr).toBe(0)

      // WHEN: the drawer names a breakpoint the schema does not know
      const unknown = await validateDrawerBeside('mobile')

      // THEN (control): the schema refuses it, naming the key
      expect(unknown.exitCode).not.toBe(0)
      expect(unknown.stderr).toContain('drawer')

      // WHEN: the drawer breakpoint is the same as the rail's — the drawer would
      // own every width the rail was declared for
      const shadowed = await validateDrawerBeside('lg')

      // THEN: validation refuses it, naming the page and both keys
      expect(shadowed.exitCode).not.toBe(0)
      expect(shadowed.stderr).toContain('page "directory"')
      expect(shadowed.stderr).toContain('drawer.below')
      expect(shadowed.stderr).toContain('rail.below')

      // AND: a drawer ABOVE the rail is refused the same way
      const above = await validateDrawerBeside('xl')
      expect(above.exitCode).not.toBe(0)
      expect(above.stderr).toContain('drawer.below')
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DRAWER-008: the menu button that opens the drawer names its part as shadcn/ui sidebar trigger does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the intranet on a phone, below the drawer breakpoint
      await startServerWithSchema(intranetApp)
      await page.setViewportSize(PHONE)

      // WHEN: a reader opens the directory
      await page.goto('/directory')

      // THEN: the menu button is shadcn/ui's sidebar trigger (Reference:
      // shadcn/ui Sidebar), and keeps its name and its collapsed state
      await expectSidebarTrigger(page)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DRAWER-009: two sidebars that both fold into a phone drawer keep both menu buttons reachable, each opening its own drawer',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a handbook page laid out as shadcn/ui sidebar-15 — an app
      // sidebar folding to icons, and a section sidebar beside the content —
      // both folding into a drawer below md, read on a phone
      await page.setViewportSize(PHONE)

      await test.step('the section sidebar stands against the right edge', async () => {
        await startServerWithSchema(twoDrawerApp('right'))

        // WHEN: a reader opens the page
        // THEN: both menu buttons are drawn apart, uncovered, each on its side,
        // and each opens its own drawer only — Escape returning focus to it
        await expectTwoReachableDrawers(page, 'right')
      })

      await test.step('the section sidebar is a second left sidebar', async () => {
        await startServerWithSchema(twoDrawerApp('left'), { freshDatabase: true })

        // WHEN: a reader opens the page
        // THEN: the two left menu buttons still do not stack on one spot, and
        // each opens its own drawer only
        await expectTwoReachableDrawers(page, 'left')
      })
    }
  )

  // ── @regression ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-SIDEBAR-DRAWER-010: the open drawer carries a close button in its header, named in the page language, that closes it and hands focus back to the menu button',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the intranet on a phone, with the drawer open
      await startServerWithSchema(intranetApp)
      await page.setViewportSize(PHONE)
      await page.goto('/handbook')
      const button = page.getByRole('button', { name: MENU })
      const dialog = await openDrawer(page)

      // THEN: the drawer offers a visible way out that is not a gesture — a
      // close button at its top, above the first group
      const close = dialog.getByRole('button', { name: 'Close menu', exact: true })
      await expect(close).toBeVisible()
      const closeBox = await close.boundingBox()
      const firstEntry = await dialog.getByRole('link', { name: 'Directory' }).boundingBox()
      expect(closeBox && firstEntry).toBeTruthy()
      if (!closeBox || !firstEntry) return
      expect(closeBox.y + closeBox.height).toBeLessThanOrEqual(firstEntry.y + 1)

      // WHEN: the reader presses it
      await close.click()

      // THEN: the drawer closes like Escape closes it, focus back on the menu button
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(button).toHaveAttribute('aria-expanded', 'false')
      await expect(button).toBeFocused()

      // AND: on a French page the same button reads in French
      await startServerWithSchema(frenchIntranetApp)
      await page.goto('/handbook')
      const frenchDialog = await openDrawer(page)
      await expect(
        frenchDialog.getByRole('button', { name: 'Fermer le menu', exact: true })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DRAWER-011: a sidebar footer drawn in the drawer is set apart from the entries by a separator',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the intranet whose sidebar carries the reader's account in its footer
      await startServerWithSchema(footedIntranetApp)
      await page.setViewportSize(PHONE)
      await page.goto('/handbook')

      // WHEN: the reader opens the drawer
      const dialog = await openDrawer(page)
      const account = dialog.getByRole('button', { name: 'Claire Martin — account' })
      await expect(account).toBeVisible()

      // THEN: a separator stands between the last entry and the footer
      const separator = dialog.getByRole('separator')
      await expect(separator).toHaveCount(1)
      const lastEntry = await dialog.getByRole('link', { name: 'IT requests' }).boundingBox()
      const rule = await separator.boundingBox()
      const accountBox = await account.boundingBox()
      expect(lastEntry && rule && accountBox).toBeTruthy()
      if (!lastEntry || !rule || !accountBox) return
      expect(rule.y).toBeGreaterThanOrEqual(lastEntry.y + lastEntry.height - 1)
      expect(rule.y + rule.height).toBeLessThanOrEqual(accountBox.y + 1)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DRAWER-012: a menu or a popover opened from the sidebar footer inside the drawer opens above it and can be used',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the intranet whose sidebar footer carries the account menu and a
      // help popover — shadcn/ui's sidebar-07 account pattern — on a 375 px phone
      await startServerWithSchema(accountMenuIntranetApp)
      await page.setViewportSize(SMALL_PHONE)
      await page.goto('/directory')

      // WHEN: the reader opens the drawer and presses the account menu
      const drawer = await openDrawer(page)
      await drawer.getByRole('button', { name: 'Claire Martin' }).click()

      // THEN: the menu is drawn above the drawer, not in the page behind it —
      // its first item is the element a press at its centre lands on
      const profile = page.getByRole('menuitem', { name: 'Profile' })
      await expect(profile).toBeVisible()
      expect(await isTopmostAtCentre(profile), 'the menu opened underneath the drawer').toBe(true)

      // AND: choosing an item works — the reader reaches the handbook and the
      // drawer is closed behind them
      await profile.click()
      await expect(page).toHaveURL(/\/handbook$/)
      await expect(page.getByRole('heading', { level: 1, name: 'Handbook' })).toBeVisible()
      await expect(page.getByRole('button', { name: MENU })).toHaveAttribute(
        'aria-expanded',
        'false'
      )

      // WHEN: the reader opens the drawer again and presses the help popover
      const again = await openDrawer(page)
      await again.getByRole('button', { name: 'IT help' }).click()

      // THEN: the popover too is drawn above the drawer
      const help = page.getByText('Call the IT desk on extension 4410.')
      await expect(help).toBeVisible()
      expect(await isTopmostAtCentre(help), 'the popover opened underneath the drawer').toBe(true)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-DRAWER-REGRESSION: a reader on a phone opens the sidebar drawer, closes it three ways, and a desktop is unchanged',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the intranet, first on a phone
      await startServerWithSchema(intranetApp)
      await page.setViewportSize(PHONE)
      await page.goto('/directory')
      const button = page.getByRole('button', { name: MENU })

      await test.step('APP-PAGES-SIDEBAR-DRAWER-001: below the breakpoint a collapsed menu button replaces the sidebar', async () => {
        await expect(page.getByRole('link', { name: 'Directory' })).toHaveCount(0)
        await expect(button).toHaveAttribute('aria-expanded', 'false')
      })

      await test.step('APP-PAGES-SIDEBAR-DRAWER-008: the menu button is named as the shadcn/ui sidebar trigger', async () => {
        await expectSidebarTrigger(page)
      })

      await test.step('APP-PAGES-SIDEBAR-DRAWER-002: the button opens a modal drawer holding the groups, focus inside, page held still', async () => {
        const dialog = await openDrawer(page)
        await expect(button).toHaveAttribute('aria-expanded', 'true')
        await expect(dialog.getByRole('link', { name: 'IT requests' })).toBeVisible()
        await expect.poll(() => holdsFocus(dialog)).toBe(true)
        await page.mouse.move(PHONE.width - 10, PHONE.height / 2)
        await page.mouse.wheel(0, 600)
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
      })

      await test.step('APP-PAGES-SIDEBAR-DRAWER-003: Escape and the backdrop close it and focus returns to the button', async () => {
        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(button).toBeFocused()
        await openDrawer(page)
        await page.mouse.click(PHONE.width - 8, PHONE.height / 2)
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(button).toBeFocused()
      })

      await test.step('APP-PAGES-SIDEBAR-DRAWER-004: following an entry navigates and closes, including on the same page', async () => {
        let dialog = await openDrawer(page)
        await dialog.getByRole('link', { name: 'Announcements', exact: true }).click()
        await expect(page).toHaveURL('/announcements')
        dialog = await openDrawer(page)
        await dialog.getByRole('link', { name: 'Past announcements' }).click()
        await expect(page).toHaveURL('/announcements#archive')
        await expect(page.getByRole('dialog')).toHaveCount(0)
      })

      await test.step('APP-PAGES-SIDEBAR-DRAWER-005: on a desktop the sidebar is inline and no menu button is drawn', async () => {
        await page.setViewportSize(DESKTOP)
        await expect(page.getByRole('link', { name: 'Handbook' })).toBeVisible()
        await expect(button).toHaveCount(0)
      })

      await test.step('APP-PAGES-SIDEBAR-DRAWER-006: validate refuses a drawer not narrower than its rail', async () => {
        const { exitCode, stderr } = await validateDrawerBeside('lg')
        expect(exitCode).not.toBe(0)
        expect(stderr).toContain('drawer.below')
      })

      await test.step('APP-PAGES-SIDEBAR-DRAWER-007: on a narrow screen the drawer stays folded after a swapped page', async () => {
        await startServerWithSchema(swappingIntranetApp, { freshDatabase: true })
        await page.setViewportSize(NARROW)
        await page.goto('/directory')
        await plantSwapMarker(page)
        await expectFolded(page)
        const dialog = await openDrawer(page)
        await dialog.getByRole('link', { name: 'Handbook', exact: true }).click()
        await expect(page).toHaveURL('/handbook')
        expect(await readSwapMarker(page)).toBe(1)
        await expectFolded(page)
      })

      await test.step('APP-PAGES-SIDEBAR-DRAWER-009: two phone drawers keep both menu buttons reachable, each opening its own', async () => {
        await startServerWithSchema(twoDrawerApp('right'), { freshDatabase: true })
        await page.setViewportSize(PHONE)
        await expectTwoReachableDrawers(page, 'right')
        await startServerWithSchema(twoDrawerApp('left'), { freshDatabase: true })
        await expectTwoReachableDrawers(page, 'left')
      })

      await test.step('APP-PAGES-SIDEBAR-DRAWER-010: the drawer closes from its own close button, named in the page language', async () => {
        await page.setViewportSize(PHONE)
        await startServerWithSchema(intranetApp, { freshDatabase: true })
        await page.goto('/handbook')
        const dialog = await openDrawer(page)
        await dialog.getByRole('button', { name: 'Close menu', exact: true }).click()
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(page.getByRole('button', { name: MENU })).toBeFocused()
        await startServerWithSchema(frenchIntranetApp, { freshDatabase: true })
        await page.goto('/handbook')
        await expect(
          (await openDrawer(page)).getByRole('button', { name: 'Fermer le menu', exact: true })
        ).toBeVisible()
      })

      await test.step('APP-PAGES-SIDEBAR-DRAWER-011: a separator sets the footer apart in the drawer', async () => {
        await startServerWithSchema(footedIntranetApp, { freshDatabase: true })
        await page.goto('/handbook')
        const dialog = await openDrawer(page)
        await expect(dialog.getByRole('separator')).toHaveCount(1)
        await expect(dialog.getByRole('button', { name: 'Claire Martin — account' })).toBeVisible()
      })

      await test.step('APP-PAGES-SIDEBAR-DRAWER-012: a menu and a popover opened from the drawer footer open above it', async () => {
        await startServerWithSchema(accountMenuIntranetApp, { freshDatabase: true })
        await page.setViewportSize(SMALL_PHONE)
        await page.goto('/directory')
        const drawer = await openDrawer(page)
        await drawer.getByRole('button', { name: 'Claire Martin' }).click()
        const profile = page.getByRole('menuitem', { name: 'Profile' })
        await expect(profile).toBeVisible()
        expect(await isTopmostAtCentre(profile)).toBe(true)
        await profile.click()
        await expect(page).toHaveURL(/\/handbook$/)
        const again = await openDrawer(page)
        await again.getByRole('button', { name: 'IT help' }).click()
        const help = page.getByText('Call the IT desk on extension 4410.')
        await expect(help).toBeVisible()
        expect(await isTopmostAtCentre(help)).toBe(true)
      })

      await test.step('APP-PAGES-SIDEBAR-DRAWER-013: a folding sidebar’s phone menu button shows its word with showLabel', async () => {
        await startServerWithSchema(foldingIntranetApp(true), { freshDatabase: true })
        await page.setViewportSize(PHONE)
        await page.goto('/directory')
        const button = page.getByRole('button', { name: 'Menu', exact: true })
        expect((await drawnWordBox(button, 'Menu')).width).toBeGreaterThan(20)
        await button.click()
        await expect(
          page.getByRole('dialog').getByRole('link', { name: 'Directory' })
        ).toBeVisible()
      })
    }
  )
})

/** A narrow laptop window: below `md` (768px), where the drawer folds. */
const NARROW = { width: 700, height: 900 }

/**
 * The same intranet under another name: every entry swaps the page region in
 * place instead of loading a document, as on every page of an app. The swap
 * brings the drawer frame in again with each destination.
 */
const swappingIntranetApp = { ...intranetApp, name: 'northwind-intranet-swapping' }

/** Plant a marker a document load would erase, so a swap can be told apart. */
const plantSwapMarker = (page: Page): Promise<void> =>
  page.evaluate(() => {
    ;(window as unknown as { __drawerSwapMarker?: number }).__drawerSwapMarker = 1
  })

const readSwapMarker = (page: Page): Promise<number | null> =>
  page.evaluate(
    () => (window as unknown as { __drawerSwapMarker?: number }).__drawerSwapMarker ?? null
  )

/**
 * On a narrow screen the sidebar is folded: its menu button is shown and no
 * entry is exposed inline. Read after every swap.
 */
const expectFolded = async (page: Page): Promise<void> => {
  await expect(page.getByRole('button', { name: MENU })).toBeVisible()
  await expect(page.getByRole('button', { name: MENU })).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Handbook', exact: true })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'IT requests', exact: true })).toHaveCount(0)
}

test.describe('US-PAGES-NAVIGATION-SIDEBAR-DRAWER: a drawer that survives client-side navigation', () => {
  test(
    'APP-PAGES-SIDEBAR-DRAWER-007: a sidebar declaring a drawer stays folded behind its menu button after every swapped page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an intranet whose sidebar folds below md AND swaps pages in place,
      // read in a 700-pixel window
      await startServerWithSchema(swappingIntranetApp)
      await page.setViewportSize(NARROW)
      await page.goto('/directory')
      await expect(page.getByRole('heading', { name: 'Team directory' })).toBeVisible()
      await plantSwapMarker(page)

      // THEN (control): on the first load the sidebar is folded
      await expectFolded(page)

      // WHEN: the reader follows Handbook from the drawer
      let dialog = await openDrawer(page)
      await dialog.getByRole('link', { name: 'Handbook', exact: true }).click()

      // THEN: the handbook was swapped in, not loaded as a document
      await expect(page).toHaveURL('/handbook')
      await expect(page.getByRole('heading', { name: 'Handbook', level: 1 })).toBeVisible()
      expect(await readSwapMarker(page), 'the page was loaded, not swapped').toBe(1)

      // AND: the sidebar is still folded — the menu button is shown and no
      // entry renders inline above the page
      await expectFolded(page)

      // WHEN: the reader follows a second entry from the drawer
      dialog = await openDrawer(page)
      await dialog.getByRole('link', { name: 'IT requests', exact: true }).click()

      // THEN: the second swapped page keeps the drawer folded too
      await expect(page).toHaveURL('/it-requests')
      await expect(page.getByRole('heading', { name: 'IT requests', level: 1 })).toBeVisible()
      expect(await readSwapMarker(page), 'the page was loaded, not swapped').toBe(1)
      await expectFolded(page)

      // AND: no fallback stylesheet meant for a reader without JavaScript is live
      const liveFallbackStyles = await page.evaluate(
        () => document.querySelectorAll('noscript style').length
      )
      expect(liveFallbackStyles).toBe(0)
    }
  )
})

// ── A menu button that shows its word (`drawer.showLabel`) ──────────────────
//
// On a phone the menu button is the reader's only way to the navigation. A
// sidebar that does not fold draws it with its word already; a sidebar that
// folds (`collapsible`) draws shadcn/ui's icon-only SidebarTrigger, its name
// kept for screen readers. With `showLabel` that button draws its name beside
// its icon; the word is the accessible name, so what is seen and what is
// announced cannot drift apart.

/**
 * The intranet with a sidebar that folds to icons on a desk, whose phone menu
 * button is therefore shadcn/ui's icon-only SidebarTrigger, its name kept for
 * screen readers. `showLabel` asks it to draw the word.
 */
const foldingIntranetApp = (showLabel: boolean) => ({
  ...intranetApp,
  name: 'northwind-intranet-folding',
  pages: intranetApp.pages.map((entry) => ({
    ...entry,
    components: entry.components.map((component) =>
      component === sidebar
        ? {
            ...sidebar,
            collapsible: 'icon',
            trigger: { label: 'Fold navigation' },
            drawer: showLabel
              ? { below: 'md', label: 'Menu', showLabel: true }
              : { below: 'md', label: 'Menu' },
          }
        : component
    ),
  })),
})

/**
 * The box of the smallest element inside `button` whose text is `word`, or a
 * zero box when the word is only in the button's accessible name.
 */
const drawnWordBox = (button: Locator, word: string) =>
  button.evaluate((element, text) => {
    const holders = [...element.querySelectorAll('*')].filter(
      (node) => node.textContent?.trim() === text && node.children.length === 0
    )
    const box = holders[0]?.getBoundingClientRect()
    return { x: box?.x ?? 0, width: box?.width ?? 0, height: box?.height ?? 0 }
  }, word)

test.describe('US-PAGES-NAVIGATION-SIDEBAR-DRAWER: a menu button that shows its word', () => {
  test(
    'APP-PAGES-SIDEBAR-DRAWER-013: on a sidebar that folds, showLabel draws the phone menu button’s name beside its icon and the button still opens the drawer; without it, the button shows its icon alone',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an intranet whose folding sidebar's phone menu button is asked
      // to show its word
      await startServerWithSchema(foldingIntranetApp(true))
      await page.setViewportSize(PHONE)

      // WHEN: a reader opens the directory on a phone
      await page.goto('/directory')
      const button = page.getByRole('button', { name: 'Menu', exact: true })

      // THEN: the button shows the word « Menu » beside its icon, drawn at a
      // readable size. A screen-reader-only name is a 1px clipped box, which a
      // visibility check alone would accept, so the word's box is measured.
      await expect(button).toBeVisible()
      const word = await drawnWordBox(button, 'Menu')
      expect(word.width, 'the word is drawn, not only announced').toBeGreaterThan(20)
      expect(word.height).toBeGreaterThan(10)
      const icon = await button.locator('svg').boundingBox()
      expect(word.x, 'the word follows the icon').toBeGreaterThan(icon!.x)

      // AND: pressing it opens the drawer, as the icon-only button does
      await button.click()
      await expect(page.getByRole('dialog').getByRole('link', { name: 'Directory' })).toBeVisible()

      // AND (control): the same folding sidebar without showLabel keeps the
      // word for screen readers only, its icon alone in view
      await startServerWithSchema(foldingIntranetApp(false))
      await page.goto('/directory')
      const iconOnly = page.getByRole('button', { name: 'Menu', exact: true })
      await expect(iconOnly).toBeVisible()
      expect((await drawnWordBox(iconOnly, 'Menu')).width).toBeLessThanOrEqual(1)
    }
  )
})
