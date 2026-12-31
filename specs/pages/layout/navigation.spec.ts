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
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Page Navigation, Call-to-Action Sections, and Navigation Links
 *
 * Source: docs/user-stories/as-developer/pages/layout/navigation.md
 * User Story: US-PAGES-LAYOUT-NAVIGATION
 *
 * APP-PAGES-NAV-004/005: shared `app.components` templates are first-class
 * hosts for interactive components — island/interactivity detection descends
 * into component references (component-template-walker), and the
 * navigation-menu mega-menu form renders a landmark-free wrapper so an
 * authored `<nav>` stays the page's only navigation landmark.
 *
 * APP-PAGES-NAV-006/007/008 (DEC-056): navbar dropdown capabilities — `NavItem.badge` renders a
 * pill in BOTH the SSR placeholder and the hydrated island (006); the navigation-menu SSR trigger
 * for an item WITH children matches the hydrated trigger chrome + chevron so hydration does not
 * reflow the header (007); and menu popups paint above a `sticky z-40` header instead of being
 * clipped, the Base UI `Menu.Positioner` z-index standing above the header (008).
 *
 * APP-PAGES-NAV-009/010/011/012 (DEC-058): `openOnHover` opens a mega-menu trigger on pointer
 * hover, click still opens/closes, and the pointer travels into the panel without it closing (009);
 * a mega-menu child threads its `target`/`rel` onto the hydrated anchor (010); an authored
 * `triggerClassName` styles BOTH the SSR placeholder and the hydrated trigger with an identical
 * class list so the no-reflow parity (NAV-007) holds (011); and the chevron inherits `currentColor`
 * and rotates when the menu is open (012).
 *
 * ROLE CONTRACT — the navigation menu is shadcn/ui's Navigation Menu on Base UI
 * `NavigationMenu`, a DISCLOSURE of links, not a menu: an item with children
 * is a trigger `button` carrying `aria-expanded`, and its open panel
 * (`[data-slot="navigation-menu-content"]`) holds plain links (`role="link"`).
 * No `menu` / `menuitem` role belongs to it. The "Get started" CTA beside it
 * is a `dropdown-menu`, which IS a menu and keeps `menu` / `menuitem`.
 */

/**
 * A studio app on a phone: four sections in a bottom bar shown below the `md`
 * breakpoint, an inbox long enough to scroll under it, and the item list
 * swappable so a refusal case reuses the same page.
 */
const bottomBarAppWith = (navItems: ReadonlyArray<Record<string, unknown>>) => {
  const bar = {
    type: 'navigation-menu' as const,
    layout: 'bottom-bar' as const,
    responsive: { md: { visible: false } },
    props: { 'aria-label': 'Sections' },
    navItems,
  }
  const pageAt = (name: string, path: string, heading: string, lines: readonly string[]) => ({
    name,
    path,
    meta: { lang: 'en-US', title: heading, description: `${heading} of the studio` },
    components: [
      { type: 'text' as const, element: 'h1' as const, content: heading },
      ...lines.map((line) => ({ type: 'text' as const, element: 'p' as const, content: line })),
      bar,
    ],
  })
  const inboxLines = [
    ...Array.from({ length: 30 }, (_, index) => `Message ${index + 1} from the studio`),
    'End of the inbox',
  ]
  return {
    name: 'studio-bottom-bar',
    pages: [
      pageAt('home', '/', 'Home', ['Welcome back']),
      pageAt('inbox', '/inbox', 'Inbox', inboxLines),
      pageAt('search', '/search', 'Search', ['Find a file or a person']),
      pageAt('profile', '/me', 'Profile', ['Your account']),
    ],
  } as unknown as Parameters<ServerFixtures['startServerWithSchema']>[0]
}

const bottomBarApp = bottomBarAppWith([
  { label: 'Home', href: '/', icon: 'house' },
  { label: 'Inbox', href: '/inbox', icon: 'inbox' },
  { label: 'Search', href: '/search', icon: 'search' },
  { label: 'Profile', href: '/me', icon: 'user' },
])

/**
 * APP-PAGES-NAV-020: a shop whose header menu (Home, Orders, and a Services
 * panel holding the audit page) sits on every page, so the link of the page
 * being read differs from page to page.
 */
const shopHeaderMenu = {
  type: 'navigation-menu' as const,
  props: { 'aria-label': 'Main' },
  navItems: [
    { label: 'Home', href: '/' },
    { label: 'Orders', href: '/orders' },
    {
      label: 'Services',
      children: [
        { label: 'Brand audit', href: '/services/audit', description: 'Two weeks' },
        { label: 'Retainer', href: '/services/retainer', description: 'Monthly' },
      ],
    },
  ],
}
const shopPage = (name: string, path: string, heading: string) => ({
  name,
  path,
  meta: { lang: 'en-US', title: heading, description: `${heading} of the shop` },
  components: [
    { type: 'container' as const, element: 'header' as const, children: [shopHeaderMenu] },
    { type: 'text' as const, element: 'h1' as const, content: heading },
  ],
})
const shopWithCurrentMenu = {
  name: 'corner-shop',
  pages: [
    shopPage('home', '/', 'Corner shop'),
    shopPage('orders', '/orders', 'Orders'),
    shopPage('audit', '/services/audit', 'Brand audit'),
    shopPage('retainer', '/services/retainer', 'Retainer'),
  ],
}

/** The open navigation-menu panel. */
function navPanel(page: Page) {
  return page.locator('[data-slot="navigation-menu-content"]')
}

/** A link inside the open navigation-menu panel. */
function navPanelLink(page: Page, name: string | RegExp) {
  return navPanel(page).getByRole('link', { name })
}

/**
 * Bodies for APP-PAGES-NAV-004..012, hoisted to module scope so the
 * @regression test runs the SAME assertions as each @spec rather than a
 * paraphrase of them. Each one boots its own schema, which is exactly what a
 * regression step is allowed to do.
 */
interface NavSpecContext {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly page: Page
}

const runNav014 = async ({ startServerWithSchema, page }: NavSpecContext): Promise<void> => {
  // GIVEN: a studio app whose four sections sit in a bottom bar, opened on a phone
  await startServerWithSchema(bottomBarApp)
  await page.setViewportSize({ width: 390, height: 844 })

  // WHEN: the reader opens her inbox
  await page.goto('/inbox')

  // THEN: the bar is visible and sits on the bottom edge of the screen
  const bar = page.getByRole('navigation', { name: 'Sections' })
  await expect(bar).toBeVisible()
  const box = await bar.boundingBox()
  expect(box).not.toBeNull()
  if (!box) return
  expect(Math.round(box.y + box.height)).toBe(844)

  // AND: it holds the four sections, each icon drawn above its label
  await expect(bar.getByRole('link')).toHaveCount(4)
  const inbox = bar.getByRole('link', { name: 'Inbox' })
  const iconBox = await inbox.locator('svg').boundingBox()
  const labelBox = await inbox.getByText('Inbox', { exact: true }).boundingBox()
  expect(iconBox && labelBox).toBeTruthy()
  if (!iconBox || !labelBox) return
  expect(iconBox.y + iconBox.height).toBeLessThanOrEqual(labelBox.y + 1)

  // AND: the current section is marked, and only that one
  await expect(inbox).toHaveAttribute('aria-current', 'page')
  await expect(bar.locator('[aria-current="page"]')).toHaveCount(1)

  // AND: scrolled to the end, the last line of the page sits above the bar
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  const lastLine = await page.getByText('End of the inbox').boundingBox()
  const barAfterScroll = await bar.boundingBox()
  expect(lastLine && barAfterScroll).toBeTruthy()
  if (!lastLine || !barAfterScroll) return
  expect(lastLine.y + lastLine.height).toBeLessThanOrEqual(barAfterScroll.y)
}

const runNav015 = async ({ startServerWithSchema, page }: NavSpecContext): Promise<void> => {
  // GIVEN: the same studio app, opened on a desktop screen
  await startServerWithSchema(bottomBarApp)
  await page.setViewportSize({ width: 1280, height: 800 })

  // WHEN: the reader opens her inbox
  await page.goto('/inbox')

  // THEN: the page is there and the bar is not shown
  await expect(page.getByRole('heading', { name: 'Inbox' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeHidden()

  // AND: on a phone width the bar comes back on the same page
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible()
}

const runNav016 = async ({ startServerWithSchema, page }: NavSpecContext): Promise<void> => {
  // GIVEN: the studio app on a phone
  await startServerWithSchema(bottomBarApp)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')

  // THEN: a screen reader finds one "Sections" landmark naming each tab
  const bar = page.getByRole('navigation', { name: 'Sections' })
  for (const name of ['Home', 'Inbox', 'Search', 'Profile']) {
    await expect(bar.getByRole('link', { name, exact: true })).toBeVisible()
  }

  // WHEN: the reader moves with the keyboard from the first tab
  await bar.getByRole('link', { name: 'Home', exact: true }).focus()
  await page.keyboard.press('Tab')

  // THEN: focus reaches the next tab, then the next, in their order
  await expect(bar.getByRole('link', { name: 'Inbox', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(bar.getByRole('link', { name: 'Search', exact: true })).toBeFocused()

  // AND: Enter opens the focused tab
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL('/search')
  await expect(bar.getByRole('link', { name: 'Search', exact: true })).toHaveAttribute(
    'aria-current',
    'page'
  )
}

const runNav017 = async ({
  startServerWithSchema,
}: Pick<NavSpecContext, 'startServerWithSchema'>): Promise<void> => {
  // GIVEN: a bottom bar listing six sections
  const sixItems = [
    { label: 'Home', href: '/', icon: 'house' },
    { label: 'Inbox', href: '/inbox', icon: 'inbox' },
    { label: 'Search', href: '/search', icon: 'search' },
    { label: 'Calendar', href: '/calendar', icon: 'calendar' },
    { label: 'Files', href: '/files', icon: 'folder' },
    { label: 'Profile', href: '/me', icon: 'user' },
  ]

  // WHEN: the server reads it
  // THEN: it refuses it, saying a bottom bar holds at most five
  await expect(startServerWithSchema(bottomBarAppWith(sixItems))).rejects.toThrow(
    /bottom-bar.*at most five/s
  )

  // GIVEN: a bottom bar whose Inbox item opens a sub-menu
  const withSubMenu = [
    { label: 'Home', href: '/', icon: 'house' },
    {
      label: 'Inbox',
      icon: 'inbox',
      children: [{ label: 'Archived', href: '/inbox/archived' }],
    },
  ]

  // THEN: it is refused too, naming the item
  await expect(startServerWithSchema(bottomBarAppWith(withSubMenu))).rejects.toThrow(
    /bottom-bar.*"Inbox".*sub-menu/s
  )
}

/**
 * A software catalogue whose header menu lists what each product replaces:
 * `nested` gives "Data and sheets" a level of its own (Airtable, Notion), a
 * third level the menu does not draw; flat lists the same tools as the
 * second level, the shape a menu of two levels holds.
 */
const replaceMenuApp = (shape: 'nested' | 'flat') => ({
  name: 'replace-catalogue',
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Catalogue', description: 'What each product replaces' },
      components: [
        {
          type: 'navigation-menu' as const,
          props: { 'aria-label': 'Main' },
          navItems: [
            {
              label: 'Replace',
              children:
                shape === 'nested'
                  ? [
                      {
                        label: 'Data and sheets',
                        children: [
                          { label: 'Airtable', href: '/en/replace/airtable' },
                          { label: 'Notion', href: '/en/replace/notion' },
                        ],
                      },
                    ]
                  : [
                      { label: 'Airtable', href: '/en/replace/airtable' },
                      { label: 'Notion', href: '/en/replace/notion' },
                    ],
            },
            { label: 'Pricing', href: '/pricing' },
          ],
        },
        { type: 'text' as const, element: 'h1' as const, content: 'Catalogue' },
      ],
    },
  ],
})

/** Where the third level sits in the nested catalogue, as a notice names it. */
const THIRD_LEVEL_PATH = 'navItems[0].children[0].children'

/** The lines of `output` naming the third level's path: the unit the notice is asserted on. */
const thirdLevelLines = (output: string): readonly string[] =>
  output.split('\n').filter((line) => line.includes(THIRD_LEVEL_PATH))

/** `sovrium validate` on `app`, written to a temporary JSON file removed afterwards. */
const validateNavApp = async (
  app: Readonly<Record<string, unknown>>
): Promise<{ readonly exitCode: number | null; readonly output: string }> => {
  const configPath = await createTempConfigFile(JSON.stringify(app), 'json')
  try {
    const result = await captureCliCommand('validate', [configPath])
    return { exitCode: result.exitCode, output: `${result.stdout}\n${result.stderr}` }
  } finally {
    await cleanupTempConfigFile(configPath)
  }
}

const runNav019 = async ({
  startServerWithSchema,
  page,
  serverOutput,
}: NavSpecContext & Pick<ServerFixtures, 'serverOutput'>): Promise<void> => {
  // GIVEN: a header menu whose "Data and sheets" entry holds a level of its own
  // WHEN: `sovrium validate` reads it
  const nested = await validateNavApp(replaceMenuApp('nested'))

  // THEN: it validates: the notice does not refuse the config
  expect(nested.exitCode, nested.output).toBe(0)
  expect(nested.output).toContain('Valid configuration: replace-catalogue')
  // AND: one notice names where the third level sits and says the menu holds two levels
  const notices = thirdLevelLines(nested.output)
  expect(notices, `no line names ${THIRD_LEVEL_PATH}:\n${nested.output}`).toHaveLength(1)
  expect(notices[0]).toMatch(/navigation-menu/)
  expect(notices[0]).toMatch(/two levels/i)

  // WHEN: the same config boots the server
  await startServerWithSchema(replaceMenuApp('nested'), { mode: 'spawn' })
  await page.goto('/')

  // THEN: the page is served (the channel is live) and the server says the same, once
  await expect(page.getByRole('heading', { name: 'Catalogue' })).toBeVisible()
  const booted = thirdLevelLines(serverOutput())
  expect(booted, `the server never named ${THIRD_LEVEL_PATH}:\n${serverOutput()}`).toHaveLength(1)
  expect(booted[0]).toMatch(/two levels/i)

  // WHEN: the menu lists the same tools as its second level (the control)
  const flat = await validateNavApp(replaceMenuApp('flat'))

  // THEN: it validates with no such notice
  expect(flat.exitCode, flat.output).toBe(0)
  expect(flat.output).toContain('Valid configuration: replace-catalogue')
  expect(flat.output).not.toMatch(/two levels/i)
}

const runNav004 = async ({ startServerWithSchema, page }: NavSpecContext): Promise<void> => {
  // GIVEN: a site header defined ONCE as an app.components template, hosting
  // a mega-menu navigation-menu and a dropdown-menu CTA — the page itself
  // has NO direct interactive components (they all live in the template)
  await startServerWithSchema({
    name: 'test-app',
    components: [
      {
        name: 'site-header',
        type: 'container',
        element: 'header',
        children: [
          {
            type: 'navigation-menu',
            props: { 'aria-label': 'Main' },
            navItems: [
              {
                label: 'Services',
                children: [
                  {
                    label: 'Managed Hosting',
                    href: '/services/hosting',
                    description: 'We run Sovrium for you',
                  },
                  {
                    label: 'Migrations',
                    href: '/services/migrations',
                    description: 'Move your existing stack to Sovrium',
                  },
                ],
              },
              { label: 'Pricing', href: '/pricing' },
            ],
          },
          {
            type: 'dropdown-menu',
            triggerLabel: 'Get started',
            props: { id: 'header-cta' },
            menuItems: [
              { label: 'Start free trial', action: { type: 'navigate', path: '/signup' } },
              { label: 'Book a demo', action: { type: 'navigate', path: '/demo' } },
            ],
          },
        ],
      },
    ],
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          { component: 'site-header' },
          { type: 'text', element: 'h1', content: 'Welcome' },
        ],
      },
      {
        id: '2',
        name: 'signup',
        path: '/signup',
        components: [{ type: 'text', element: 'h1', content: 'Create your account' }],
      },
    ],
  })

  // WHEN: the page is served
  const response = await page.goto('/')
  const html = (await response?.text()) ?? ''

  // THEN: the island runtime is shipped even though every island lives
  // inside the referenced template (detection must descend into references)
  expect(html).toContain('/assets/islands/')

  // THEN: the dropdown-menu hydrates — its trigger becomes enabled and opens the menu
  const ctaTrigger = page.locator('#header-cta')
  await expect(ctaTrigger).toBeEnabled()
  await ctaTrigger.click()
  await expect(page.getByRole('menuitem', { name: 'Start free trial' })).toBeVisible()
  await page.keyboard.press('Escape')

  // THEN: the navigation-menu hydrates — the Services mega-menu opens with
  // its child links and descriptions
  const servicesTrigger = page.getByRole('button', { name: 'Services' })
  await servicesTrigger.click()
  await expect(servicesTrigger).toHaveAttribute('aria-expanded', 'true')
  await expect(navPanelLink(page, /Managed Hosting/)).toBeVisible()
  await expect(navPanel(page).getByText('We run Sovrium for you')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(servicesTrigger).toHaveAttribute('aria-expanded', 'false')

  // THEN: a navigate menu item actually navigates
  await ctaTrigger.click()
  await page.getByRole('menuitem', { name: 'Start free trial' }).click()
  await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible()
}

const runNav005 = async ({ startServerWithSchema, page }: NavSpecContext): Promise<void> => {
  // GIVEN: a site-header pattern where the navigation-menu is embedded
  // inside an authored `<nav>` container, next to a dropdown-menu CTA
  // (the standard header composition — the dropdown also triggers the
  // island bundle, so the navigation-menu hydrates in this composition)
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'container',
            element: 'header',
            children: [
              {
                type: 'container',
                element: 'nav',
                props: { 'aria-label': 'Main navigation' },
                children: [
                  {
                    type: 'navigation-menu',
                    navItems: [
                      {
                        label: 'Services',
                        children: [
                          {
                            label: 'Managed Hosting',
                            href: '/services/hosting',
                            description: 'We run Sovrium for you',
                          },
                        ],
                      },
                      { label: 'Pricing', href: '/pricing' },
                    ],
                  },
                  {
                    type: 'dropdown-menu',
                    triggerLabel: 'Get started',
                    props: { id: 'header-cta' },
                    menuItems: [
                      {
                        label: 'Start free trial',
                        action: { type: 'navigate', path: '/signup' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { type: 'text', element: 'h1', content: 'Welcome' },
        ],
      },
    ],
  })

  // WHEN: the page loads and the navigation-menu island hydrates
  await page.goto('/')
  await page
    .locator('[data-island="navigation-menu"][data-island-ready]')
    .waitFor({ state: 'attached' })

  // THEN: there is exactly ONE navigation landmark — the authored <nav>;
  // the embedded navigation-menu must not add nested nav landmarks
  await expect(page.getByRole('navigation')).toHaveCount(1)

  // AND: the disclosure works — a click opens the Services panel and the
  // trigger announces it as expanded
  const servicesTrigger = page.getByRole('button', { name: 'Services' })
  await servicesTrigger.click()
  await expect(servicesTrigger).toHaveAttribute('aria-expanded', 'true')
  const firstLink = navPanelLink(page, /Managed Hosting/)
  await expect(firstLink).toBeVisible()

  // AND: the panel is a list of links, not a menu — no `menu` / `menuitem` role
  // anywhere on the page while it is open (the CTA dropdown is closed)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(page.getByRole('menuitem')).toHaveCount(0)

  // AND: Tab moves from the trigger into the open panel's first link
  await page.keyboard.press('Tab')
  await expect(firstLink).toBeFocused()

  // AND: Escape closes the panel and the trigger is collapsed again
  await page.keyboard.press('Escape')
  await expect(firstLink).toBeHidden()
  await expect(servicesTrigger).toHaveAttribute('aria-expanded', 'false')
}

const runNav006 = async ({ startServerWithSchema, page }: NavSpecContext): Promise<void> => {
  // GIVEN: a navigation-menu whose top-level "Pricing" leaf carries a badge
  // and whose Services child "Cloud" carries a secondary-variant badge (a
  // dropdown-menu CTA sits alongside so the navigation-menu hydrates)
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'container',
            element: 'header',
            children: [
              {
                type: 'container',
                element: 'nav',
                props: { 'aria-label': 'Main navigation' },
                children: [
                  {
                    type: 'navigation-menu',
                    navItems: [
                      {
                        label: 'Services',
                        children: [
                          {
                            label: 'Cloud',
                            href: '/cloud',
                            description: 'Managed hosting',
                            badge: { text: 'Beta', variant: 'secondary' },
                          },
                          {
                            label: 'Partner',
                            href: '/partner',
                            description: 'Implementation services',
                          },
                        ],
                      },
                      { label: 'Pricing', href: '/pricing', badge: { text: 'New' } },
                    ],
                  },
                  {
                    type: 'dropdown-menu',
                    triggerLabel: 'Get started',
                    props: { id: 'header-cta' },
                    menuItems: [
                      {
                        label: 'Start free trial',
                        action: { type: 'navigate', path: '/signup' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { type: 'text', element: 'h1', content: 'Welcome' },
        ],
      },
    ],
  })

  // WHEN: the server-rendered HTML is fetched (pre-hydration markup)
  const response = await page.request.get('/')
  const html = await response.text()

  // THEN: the top-level "Pricing" badge renders as a real pill text node in
  // the SSR placeholder (`>New<`), not merely serialized into
  // data-island-props (where it would only appear as escaped JSON quotes)
  expect(html).toMatch(/>\s*New\s*</)

  // WHEN: the page hydrates
  await page.goto('/')
  await page
    .locator('[data-island="navigation-menu"][data-island-ready]')
    .waitFor({ state: 'attached' })

  // THEN: the top-level badge pill is visible next to its label
  await expect(page.getByText('New', { exact: true })).toBeVisible()

  // WHEN: the Services mega-menu opens
  await page.getByRole('button', { name: 'Services' }).click()

  // THEN: the child "Cloud" item shows its "Beta" pill, and the pill honors
  // its secondary variant tone (bg-subtle recipe token via computeBadgeClasses;
  // accept the var-token form or a semantic "secondary" class)
  const cloudItem = navPanelLink(page, /Cloud/)
  await expect(cloudItem).toBeVisible()
  await expect(cloudItem).toContainText('Beta')
  const betaPillClass =
    (await cloudItem.getByText('Beta', { exact: true }).getAttribute('class')) ?? ''
  expect(betaPillClass).toMatch(/sv-bg-subtle|secondary/)
}

const runNav007 = async ({ startServerWithSchema, page }: NavSpecContext): Promise<void> => {
  // GIVEN: a header hosting a Services mega-menu (item WITH children) next to
  // a "Pricing" leaf link and a "Get started" CTA (which ships the island bundle)
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'container',
            element: 'header',
            children: [
              {
                type: 'container',
                element: 'nav',
                props: {
                  'aria-label': 'Main navigation',
                  className: 'flex items-center gap-1',
                },
                children: [
                  {
                    type: 'navigation-menu',
                    navItems: [
                      {
                        label: 'Services',
                        children: [{ label: 'Cloud', href: '/cloud', description: 'Hosting' }],
                      },
                      { label: 'Pricing', href: '/pricing' },
                    ],
                  },
                  {
                    type: 'dropdown-menu',
                    triggerLabel: 'Get started',
                    props: { id: 'header-cta' },
                    menuItems: [
                      {
                        label: 'Start free trial',
                        action: { type: 'navigate', path: '/signup' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { type: 'text', element: 'h1', content: 'Welcome' },
        ],
      },
    ],
  })

  // WHEN: the island bundle is blocked so ONLY the SSR placeholder renders
  await page.route('**/assets/islands/**', (route) => route.abort())
  await page.goto('/')

  // THEN: the SSR Services trigger (item WITH children) already carries the
  // hydrated trigger chrome, so its label box is measured here and compared
  // with the hydrated one below: a placeholder drawn in another weight or size
  // would resize on hydration
  const services = page.getByText('Services', { exact: true })
  await expect(services).toBeVisible()
  const blockedServicesWidth = (await services.boundingBox())?.width ?? -1

  // AND: a chevron indicator sits in the SSR nav host, matching the hydrated ChevronDown
  await expect(page.locator('[data-island="navigation-menu"] svg').first()).toBeVisible()

  // AND: the adjacent "Pricing" link sits at the same x with the SSR placeholder…
  const blockedX = (await page.getByRole('link', { name: 'Pricing' }).boundingBox())?.x ?? -1

  // WHEN: hydration is allowed and the real island mounts
  await page.unroute('**/assets/islands/**')
  await page.goto('/')
  await page
    .locator('[data-island="navigation-menu"][data-island-ready]')
    .waitFor({ state: 'attached' })

  // THEN: …and at the same x after hydration — the header row does not reflow
  const hydratedX = (await page.getByRole('link', { name: 'Pricing' }).boundingBox())?.x ?? -2
  expect(Math.abs(hydratedX - blockedX)).toBeLessThanOrEqual(2)

  // AND: the Services trigger label keeps its width — the SSR chrome matched
  const hydratedServicesWidth =
    (await page.getByText('Services', { exact: true }).boundingBox())?.width ?? -2
  expect(Math.abs(hydratedServicesWidth - blockedServicesWidth)).toBeLessThanOrEqual(1)
}

const runNav008 = async ({ startServerWithSchema, page }: NavSpecContext): Promise<void> => {
  // GIVEN: a STICKY z-40 header hosting a Services mega-menu + a "Get started"
  // dropdown CTA — where a popup can be clipped: Base UI's Menu.Positioner is z-auto by default, so
  // its z-50 popup would not hoist above the sticky z-40 header
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'container',
            element: 'header',
            props: {
              className:
                'sticky top-0 z-40 flex items-center justify-between gap-8 bg-white px-6 py-6',
            },
            children: [
              {
                type: 'navigation-menu',
                navItems: [
                  {
                    label: 'Services',
                    children: [
                      {
                        label: 'Cloud',
                        href: '/cloud',
                        description: 'Managed hosting for your Sovrium apps',
                      },
                    ],
                  },
                ],
              },
              {
                type: 'dropdown-menu',
                triggerLabel: 'Get started',
                props: { id: 'header-cta' },
                menuItems: [
                  { label: 'Start free trial', action: { type: 'navigate', path: '/signup' } },
                  { label: 'Book a demo', action: { type: 'navigate', path: '/demo' } },
                ],
              },
            ],
          },
          { type: 'text', element: 'h1', content: 'Welcome' },
        ],
      },
    ],
  })

  // WHEN: the page hydrates
  await page.goto('/')
  await page
    .locator('[data-island="dropdown-menu"][data-island-ready]')
    .first()
    .waitFor({ state: 'attached' })
  await page
    .locator('[data-island="navigation-menu"][data-island-ready]')
    .waitFor({ state: 'attached' })

  // helper: the topmost painted element at the popup's top band must be the
  // popup itself, not the sticky header painting over it. The dropdown's popup
  // is a `menu`; the navigation panel is `[data-slot="navigation-menu-content"]`.
  const assertPopupTopUnclipped = async (popupSelector: string) => {
    const popup = page.locator(popupSelector).first()
    await expect(popup).toBeVisible()
    const box = await popup.boundingBox()
    const header = await page.locator('header').boundingBox()
    expect(box).not.toBeNull()
    expect(header).not.toBeNull()
    // premise: the popup opens overlapping the sticky header's vertical band
    expect(box!.y + 3).toBeLessThan(header!.y + header!.height)
    const x = box!.x + Math.min(20, box!.width / 2)
    const y = box!.y + 3
    const hit = await page.evaluate(
      ({ x, y, selector }) => {
        const el = document.elementFromPoint(x, y)
        return { inPopup: !!el?.closest(selector) }
      },
      { x, y, selector: popupSelector }
    )
    expect(hit.inPopup).toBe(true)
  }

  // THEN: the "Get started" dropdown popup paints fully above the header
  await page.locator('#header-cta').click()
  await assertPopupTopUnclipped('[role="menu"]')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toBeHidden()

  // THEN: the Services navigation panel also paints fully above the header
  await page.getByRole('button', { name: 'Services' }).click()
  await assertPopupTopUnclipped('[data-slot="navigation-menu-content"]')
}

const runNav009 = async ({ startServerWithSchema, page }: NavSpecContext): Promise<void> => {
  // GIVEN: a header whose navigation-menu is configured openOnHover:true —
  // a Services mega-menu (item WITH children) next to a dropdown CTA (which
  // ships the island bundle so the navigation-menu hydrates)
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'container',
            element: 'header',
            children: [
              {
                type: 'container',
                element: 'nav',
                props: { 'aria-label': 'Main navigation' },
                children: [
                  {
                    type: 'navigation-menu',
                    openOnHover: true,
                    navItems: [
                      {
                        label: 'Services',
                        children: [
                          {
                            label: 'Managed Hosting',
                            href: '/services/hosting',
                            description: 'We run Sovrium for you',
                          },
                        ],
                      },
                      { label: 'Pricing', href: '/pricing' },
                    ],
                  },
                  {
                    type: 'dropdown-menu',
                    triggerLabel: 'Get started',
                    props: { id: 'header-cta' },
                    menuItems: [
                      {
                        label: 'Start free trial',
                        action: { type: 'navigate', path: '/signup' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { type: 'text', element: 'h1', content: 'Welcome' },
        ],
      },
    ],
  })

  // WHEN: the page hydrates
  await page.goto('/')
  await page
    .locator('[data-island="navigation-menu"][data-island-ready]')
    .waitFor({ state: 'attached' })

  // WHEN: the user HOVERS the Services trigger (no click)
  await page.getByRole('button', { name: 'Services' }).hover()

  // THEN: the mega-menu opens on hover alone
  const hostingItem = navPanelLink(page, /Managed Hosting/)
  await expect(hostingItem).toBeVisible()
  await expect(page.getByRole('button', { name: 'Services' })).toHaveAttribute(
    'aria-expanded',
    'true'
  )

  // AND: the pointer can travel from the trigger into the open panel WITHOUT
  // the menu closing (exercises the hover close-delay)
  await hostingItem.hover()
  await expect(hostingItem).toBeVisible()

  // AND: click still opens/closes — Escape closes it, a click re-opens it
  await page.keyboard.press('Escape')
  await expect(hostingItem).toBeHidden()
  await page.getByRole('button', { name: 'Services' }).click()
  await expect(hostingItem).toBeVisible()
}

const runNav010 = async ({ startServerWithSchema, page }: NavSpecContext): Promise<void> => {
  // GIVEN: a Services mega-menu whose "GitHub" child is an external link
  // carrying target:'_blank' + rel:'noopener noreferrer' (a dropdown CTA
  // sits alongside so the navigation-menu ships + hydrates)
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'container',
            element: 'header',
            children: [
              {
                type: 'container',
                element: 'nav',
                props: { 'aria-label': 'Main navigation' },
                children: [
                  {
                    type: 'navigation-menu',
                    navItems: [
                      {
                        label: 'Resources',
                        children: [
                          {
                            label: 'GitHub',
                            href: 'https://github.com/sovrium',
                            description: 'Star us on GitHub',
                            target: '_blank',
                            rel: 'noopener noreferrer',
                          },
                          {
                            label: 'Documentation',
                            href: '/docs',
                            description: 'Read the guides',
                          },
                        ],
                      },
                    ],
                  },
                  {
                    type: 'dropdown-menu',
                    triggerLabel: 'Get started',
                    props: { id: 'header-cta' },
                    menuItems: [
                      {
                        label: 'Start free trial',
                        action: { type: 'navigate', path: '/signup' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { type: 'text', element: 'h1', content: 'Welcome' },
        ],
      },
    ],
  })

  // WHEN: the page hydrates and the Resources mega-menu opens
  await page.goto('/')
  await page
    .locator('[data-island="navigation-menu"][data-island-ready]')
    .waitFor({ state: 'attached' })
  await page.getByRole('button', { name: 'Resources' }).click()

  // THEN: the external "GitHub" child — a plain link in the open panel —
  // carries the authored target + rel
  const githubItem = navPanelLink(page, /GitHub/)
  await expect(githubItem).toBeVisible()
  await expect(githubItem).toHaveAttribute('href', 'https://github.com/sovrium')
  await expect(githubItem).toHaveAttribute('target', '_blank')
  await expect(githubItem).toHaveAttribute('rel', 'noopener noreferrer')

  // AND: the internal "Documentation" child (no target) does NOT carry one
  const docsItem = navPanelLink(page, /Documentation/)
  await expect(docsItem).not.toHaveAttribute('target', '_blank')
}

const runNav011 = async ({ startServerWithSchema, page }: NavSpecContext): Promise<void> => {
  // GIVEN: a navigation-menu whose trigger carries an authored triggerClassName
  // (overriding the default recipe), hosting a Services mega-menu + Pricing leaf
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'container',
            element: 'header',
            children: [
              {
                type: 'container',
                element: 'nav',
                props: {
                  'aria-label': 'Main navigation',
                  className: 'flex items-center gap-1',
                },
                children: [
                  {
                    type: 'navigation-menu',
                    triggerClassName:
                      'nav-trigger-authored inline-flex items-center gap-2 rounded-full px-4 py-2 text-base font-semibold',
                    navItems: [
                      {
                        label: 'Services',
                        children: [{ label: 'Cloud', href: '/cloud', description: 'Hosting' }],
                      },
                      { label: 'Pricing', href: '/pricing' },
                    ],
                  },
                  {
                    type: 'dropdown-menu',
                    triggerLabel: 'Get started',
                    props: { id: 'header-cta' },
                    menuItems: [
                      {
                        label: 'Start free trial',
                        action: { type: 'navigate', path: '/signup' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { type: 'text', element: 'h1', content: 'Welcome' },
        ],
      },
    ],
  })

  // WHEN: the island bundle is blocked so ONLY the SSR placeholder renders
  await page.route('**/assets/islands/**', (route) => route.abort())
  await page.goto('/')

  // THEN: the SSR Services trigger already carries the authored className
  // (the override must apply server-side, not only after hydration)
  const ssrTrigger = page.getByRole('button', { name: 'Services' })
  await expect(ssrTrigger).toBeVisible()
  const ssrClass = (await ssrTrigger.getAttribute('class')) ?? ''
  expect(ssrClass).toContain('nav-trigger-authored')

  // WHEN: hydration is allowed and the real island mounts
  await page.unroute('**/assets/islands/**')
  await page.goto('/')
  await page
    .locator('[data-island="navigation-menu"][data-island-ready]')
    .waitFor({ state: 'attached' })

  // THEN: the hydrated Services trigger carries the SAME authored className —
  // an identical class list across SSR ↔ hydration means the header does not
  // reflow when the island mounts
  const hydratedTrigger = page.getByRole('button', { name: 'Services' })
  const hydratedClass = (await hydratedTrigger.getAttribute('class')) ?? ''
  expect(hydratedClass).toContain('nav-trigger-authored')
  expect(hydratedClass).toBe(ssrClass)
}

const runNav012 = async ({ startServerWithSchema, page }: NavSpecContext): Promise<void> => {
  // GIVEN: a header hosting a Services mega-menu + a dropdown CTA (ships the island)
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'container',
            element: 'header',
            children: [
              {
                type: 'container',
                element: 'nav',
                props: { 'aria-label': 'Main navigation' },
                children: [
                  {
                    type: 'navigation-menu',
                    navItems: [
                      {
                        label: 'Services',
                        children: [
                          {
                            label: 'Cloud',
                            href: '/cloud',
                            description: 'Managed hosting',
                          },
                        ],
                      },
                    ],
                  },
                  {
                    type: 'dropdown-menu',
                    triggerLabel: 'Get started',
                    props: { id: 'header-cta' },
                    menuItems: [
                      {
                        label: 'Start free trial',
                        action: { type: 'navigate', path: '/signup' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { type: 'text', element: 'h1', content: 'Welcome' },
        ],
      },
    ],
  })

  // WHEN: the page hydrates
  await page.goto('/')
  await page
    .locator('[data-island="navigation-menu"][data-island-ready]')
    .waitFor({ state: 'attached' })

  // THEN: the chevron next to "Services" inherits the trigger's text color and carries the
  // rotate-on-open binding so it flips when the popup is open
  const servicesTrigger = page.getByRole('button', { name: 'Services' })
  const chevron = servicesTrigger.locator('svg').first()
  await expect(chevron).toBeVisible()
  const chevronClass = (await chevron.getAttribute('class')) ?? ''
  expect(chevronClass).not.toContain('text-muted-foreground')
  expect(chevronClass).toMatch(/group-data-\[popup-open\]:rotate-180|rotate-180/)

  // WHEN: the Services panel opens
  await servicesTrigger.click()
  await expect(navPanelLink(page, /Cloud/)).toBeVisible()

  // THEN: Base UI marks the trigger open (data-popup-open), which drives the
  // group-data rotation on the chevron
  await expect(servicesTrigger).toHaveAttribute('data-popup-open', /.*/)
}

const runNav013 = async ({ startServerWithSchema, page }: NavSpecContext): Promise<void> => {
  // GIVEN: a header whose authored nav hosts a mega-menu with one panel
  // ("Services") and one plain link ("Pricing"), beside a dropdown CTA
  await startServerWithSchema({
    name: 'test-app',
    pages: [
      {
        id: '1',
        name: 'home',
        path: '/',
        components: [
          {
            type: 'container',
            element: 'header',
            children: [
              {
                type: 'container',
                element: 'nav',
                props: { 'aria-label': 'Main navigation' },
                children: [
                  {
                    type: 'navigation-menu',
                    navItems: [
                      {
                        label: 'Services',
                        children: [
                          {
                            label: 'Managed Hosting',
                            href: '/services/hosting',
                            description: 'We run Sovrium for you',
                          },
                          {
                            label: 'Migrations',
                            href: '/services/migrations',
                            description: 'Move your existing stack to Sovrium',
                          },
                        ],
                      },
                      { label: 'Pricing', href: '/pricing' },
                    ],
                  },
                  {
                    type: 'dropdown-menu',
                    triggerLabel: 'Get started',
                    props: { id: 'header-cta' },
                    menuItems: [
                      {
                        label: 'Start free trial',
                        action: { type: 'navigate', path: '/signup' },
                      },
                    ],
                  },
                ],
              },
            ],
          },
          { type: 'text', element: 'h1', content: 'Welcome' },
        ],
      },
    ],
  })

  // WHEN: the page hydrates
  await page.goto('/')
  await page
    .locator('[data-island="navigation-menu"][data-island-ready]')
    .waitFor({ state: 'attached' })

  // THEN: the menu's root is named `navigation-menu` and holds the trigger
  // and the plain link (Reference: shadcn/ui Navigation Menu) …
  const root = page.locator('[data-slot="navigation-menu"]')
  await expect(root).toHaveCount(1)
  const trigger = root.getByRole('button', { name: 'Services' })
  await expect(trigger).toHaveAttribute('data-slot', 'navigation-menu-trigger')
  await expect(root.getByRole('link', { name: 'Pricing' })).toHaveAttribute(
    'data-slot',
    'navigation-menu-link'
  )

  // … and the root is still no landmark of its own: the authored nav stays
  // the header's only navigation (NAV-005)
  await expect(page.getByRole('navigation')).toHaveCount(1)

  // WHEN: the Services panel opens
  await trigger.click()

  // THEN: the open panel is named `navigation-menu-content` and holds the
  // children as plain links, each named `navigation-menu-link`
  const content = navPanel(page)
  await expect(content).toBeVisible()
  await expect(content.getByRole('link', { name: /Managed Hosting/ })).toHaveAttribute(
    'data-slot',
    'navigation-menu-link'
  )
  await expect(content.getByRole('link', { name: /Migrations/ })).toHaveAttribute(
    'data-slot',
    'navigation-menu-link'
  )

  // AND: the trigger that opened it is expanded, and no menu roles appear
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(content.getByRole('menuitem')).toHaveCount(0)
}

test.describe('US-PAGES-LAYOUT-NAVIGATION: Page Navigation, Call-to-Action Sections, and Navigation Links', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-PAGES-NAV-001: navigation section renders child link components and navigates between pages',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: an app with a navigation component containing links to multiple pages
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [
              {
                type: 'navigation-menu',
                props: { id: 'main-nav' },
                navItems: [
                  { label: 'Home', href: '/' },
                  { label: 'Features', href: '/features' },
                  { label: 'Pricing', href: '/pricing' },
                ],
              },
              { type: 'text', element: 'h1', content: 'Welcome Home' },
            ],
          },
          {
            id: '2',
            name: 'features',
            path: '/features',
            components: [
              {
                type: 'navigation-menu',
                props: { id: 'main-nav' },
                navItems: [
                  { label: 'Home', href: '/' },
                  { label: 'Features', href: '/features' },
                ],
              },
              { type: 'text', element: 'h1', content: 'Our Features' },
            ],
          },
        ],
      })

      // WHEN: user visits the home page
      await page.goto('/')

      // THEN: navigation links are rendered
      await expect(page.getByRole('link', { name: 'Home' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Features' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Pricing' })).toBeVisible()

      // WHEN: user clicks the Features link
      await page.getByRole('link', { name: 'Features' }).click()

      // THEN: the user navigates to the features page
      await expect(page.getByRole('heading', { name: 'Our Features' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAV-002: CTA section renders heading, paragraph, and action buttons',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with a call-to-action section
      await startServerWithSchema({
        name: 'test-app',
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [
              {
                type: 'container',
                element: 'section',
                props: { id: 'cta', className: 'text-center py-16' },
                children: [
                  { type: 'text', element: 'h2', content: 'Get Started Today' },
                  {
                    type: 'text',
                    element: 'p',
                    content: 'Join thousands of users building amazing apps',
                  },
                  {
                    type: 'button',
                    props: { className: 'bg-primary text-white px-6 py-3' },
                    content: 'Sign Up Free',
                  },
                  {
                    type: 'link',
                    props: { href: '/features', className: 'border px-6 py-3' },
                    content: 'Learn More',
                  },
                ],
              },
            ],
          },
        ],
      })

      // WHEN: user visits the home page
      await page.goto('/')

      // THEN: the CTA section renders with heading, description, and action buttons
      await expect(page.getByText('Get Started Today')).toBeVisible()
      await expect(page.getByText('Join thousands of users building amazing apps')).toBeVisible()
      await expect(page.getByRole('button', { name: 'Sign Up Free' })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Learn More' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAV-003: link/anchor components support internal and external navigation, and component template references',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a page with internal links, external anchors, and component references
      await startServerWithSchema({
        name: 'test-app',
        components: [
          {
            name: 'main-nav',
            type: 'navigation-menu',
            props: { className: 'flex items-center gap-8' },
            navItems: [
              { label: 'Documentation', href: '/docs' },
              {
                label: 'GitHub',
                href: 'https://github.com/sovrium',
                target: '_blank',
                rel: 'noopener noreferrer',
              },
            ],
          },
        ],
        pages: [
          {
            id: '1',
            name: 'home',
            path: '/',
            components: [
              { component: 'main-nav' },
              { type: 'text', element: 'h1', content: 'Home' },
            ],
          },
          {
            id: '2',
            name: 'docs',
            path: '/docs',
            components: [{ type: 'text', element: 'h1', content: 'Documentation' }],
          },
        ],
      })

      // WHEN: user visits the home page
      await page.goto('/')

      // THEN: internal link navigates within the app
      await expect(page.getByRole('link', { name: 'Documentation' })).toBeVisible()

      // THEN: external link opens in new tab with proper attributes
      const githubLink = page.getByRole('link', { name: 'GitHub' })
      await expect(githubLink).toHaveAttribute('href', 'https://github.com/sovrium')
      await expect(githubLink).toHaveAttribute('target', '_blank')

      // WHEN: user clicks the internal Documentation link
      await page.getByRole('link', { name: 'Documentation' }).click()

      // THEN: user navigates to the docs page
      await expect(page.getByRole('heading', { name: 'Documentation' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAV-004: interactive components hosted in a referenced component template hydrate and function',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a site header defined ONCE as an app.components template, hosting
      // WHEN: the page is served
      // THEN: the island runtime is shipped even though every island lives
      await runNav004({ startServerWithSchema, page })
      // The workflow ends on the signup page the menu item navigated to.
      await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAV-005: navigation-menu embedded in an authored nav produces a single navigation landmark',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a site-header pattern where the navigation-menu is embedded
      // WHEN: the page loads and the navigation-menu island hydrates
      // THEN: there is exactly ONE navigation landmark — the authored <nav>;
      await runNav005({ startServerWithSchema, page })
      // The workflow ends with the mega-menu closed by Escape.
      await expect(navPanelLink(page, /Managed Hosting/)).toBeHidden()
    }
  )

  test(
    'APP-PAGES-NAV-006: NavItem.badge renders a pill next to the label in the SSR placeholder and the hydrated island',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a navigation-menu whose top-level "Pricing" leaf carries a badge
      // WHEN: the server-rendered HTML is fetched (pre-hydration markup)
      // THEN: the top-level "Pricing" badge renders as a real pill text node in
      await runNav006({ startServerWithSchema, page })
      // The workflow ends with the badge-carrying child visible in the open menu.
      await expect(navPanelLink(page, /Cloud/)).toContainText('Beta')
    }
  )

  test(
    'APP-PAGES-NAV-007: navigation-menu SSR placeholder trigger matches the hydrated trigger (no reflow)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a header hosting a Services mega-menu (item WITH children) next to
      // WHEN: the island bundle is blocked so ONLY the SSR placeholder renders
      // THEN: the SSR Services trigger (item WITH children) already carries the
      await runNav007({ startServerWithSchema, page })
      // The workflow ends on the hydrated page.
      await expect(
        page.locator('[data-island="navigation-menu"][data-island-ready]')
      ).toBeAttached()
    }
  )

  test(
    'APP-PAGES-NAV-008: menu popups paint above a sticky header instead of being clipped',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a STICKY z-40 header hosting a Services mega-menu + a "Get started"
      // WHEN: the page hydrates
      // THEN: the "Get started" dropdown popup paints fully above the header
      await runNav008({ startServerWithSchema, page })
      // The workflow ends with the Services panel open above the header.
      await expect(navPanel(page)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAV-009: navigation-menu openOnHover opens the mega-menu on pointer hover (click still opens/closes)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a header whose navigation-menu is configured openOnHover:true —
      // WHEN: the page hydrates
      // THEN: the mega-menu opens on hover alone
      await runNav009({ startServerWithSchema, page })
      // The workflow ends with the panel re-opened by click.
      await expect(navPanelLink(page, /Managed Hosting/)).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAV-010: a navigation-menu child threads target/rel onto the hydrated anchor',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a Services mega-menu whose "GitHub" child is an external link
      // WHEN: the page hydrates and the Resources mega-menu opens
      // THEN: the external "GitHub" child anchor carries the authored target + rel
      await runNav010({ startServerWithSchema, page })
      // The workflow ends with the external child's attributes on the anchor.
      await expect(navPanelLink(page, /GitHub/)).toHaveAttribute('target', '_blank')
    }
  )

  test(
    'APP-PAGES-NAV-011: authored triggerClassName styles BOTH the SSR placeholder and the hydrated trigger (no reflow)',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a navigation-menu whose trigger carries an authored triggerClassName
      // WHEN: the island bundle is blocked so ONLY the SSR placeholder renders
      // THEN: the SSR Services trigger already carries the authored className
      await runNav011({ startServerWithSchema, page })
      // The workflow ends on the hydrated trigger carrying the authored class.
      await expect(page.getByRole('button', { name: 'Services' })).toHaveClass(
        /nav-trigger-authored/
      )
    }
  )

  test(
    'APP-PAGES-NAV-012: navigation-menu chevron inherits currentColor and rotates when the menu is open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a header hosting a Services mega-menu + a dropdown CTA (ships the island)
      // WHEN: the page hydrates
      // THEN: the chevron next to "Services" inherits the trigger's text color —
      await runNav012({ startServerWithSchema, page })
      // The workflow ends with the trigger marked open, which drives the rotation.
      await expect(page.getByRole('button', { name: 'Services' })).toHaveAttribute(
        'data-popup-open',
        /.*/
      )
    }
  )

  test(
    'APP-PAGES-NAV-013: the mega-menu names its parts as shadcn/ui does: its root, each trigger, each plain link and the open panel name their part',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a header nav hosting a Services mega-menu and a Pricing link
      // WHEN: the page hydrates and the Services panel opens
      // THEN: root, trigger, link and panel carry shadcn/ui's names
      await runNav013({ startServerWithSchema, page })
      // The workflow ends with the panel open on its named slot.
      await expect(page.locator('[data-slot="navigation-menu-content"]')).toBeVisible()
    }
  )

  // ── A bottom tab bar on phones ─────────────────────────────────
  //
  // `layout: bottom-bar` draws the menu as a phone's tab bar: fixed to the
  // bottom of the viewport, each item an icon over its label, the current one
  // marked. When it shows is the per-breakpoint `responsive` key's job, so `responsive: { md: {
  // visible: false } }` keeps it to phones.

  test(
    'APP-PAGES-NAV-014: on a phone, the bottom bar is fixed to the foot of the screen with each section an icon over its label, the current one marked, and the page never hidden under it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the studio app with a bottom bar, on a phone
      // WHEN: the reader opens her inbox
      // THEN: the bar sits at the foot of the screen, current tab marked, page clear of it
      await runNav014({ startServerWithSchema, page })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAV-015: on a desktop, the same page shows no bottom bar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the same app on a desktop screen
      // WHEN: the reader opens her inbox, then narrows to a phone
      // THEN: the bar is hidden on the desktop and back on the phone
      await runNav015({ startServerWithSchema, page })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAV-016: every tab of the bottom bar is a named link inside a named navigation landmark, reached in order with the keyboard',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: the studio app on a phone
      // WHEN: the reader tabs through the bar and presses Enter
      // THEN: focus moves in order and Search opens, marked current
      await runNav016({ startServerWithSchema, page })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(page).toHaveURL('/search')
    }
  )

  test(
    'APP-PAGES-NAV-017: a bottom bar with a sixth item, or an item holding a sub-menu, is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a bottom bar with six items, then one whose item holds a sub-menu
      // WHEN: the server reads each
      // THEN: both are refused at boot
      await runNav017({ startServerWithSchema })

      // AND: the same bar with four items is accepted (the positive control)
      await startServerWithSchema(bottomBarApp)
      await page.setViewportSize({ width: 390, height: 844 })
      await page.goto('/')
      await expect(page.getByRole('navigation', { name: 'Sections' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAV-018: without scripts the navigation menu trigger is enabled and its panel links are in the served page, and once hydrated it opens from the keyboard',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a studio site whose header holds an Offers menu of three pages
      await startServerWithSchema({
        name: 'studio-site',
        pages: [
          {
            name: 'home',
            path: '/',
            meta: { lang: 'en-US', title: 'Studio', description: 'A design studio' },
            components: [
              {
                type: 'container' as const,
                element: 'header' as const,
                children: [
                  {
                    type: 'navigation-menu' as const,
                    props: { 'aria-label': 'Main' },
                    navItems: [
                      {
                        label: 'Offers',
                        children: [
                          { label: 'Brand audit', href: '/offers/audit', description: 'Two weeks' },
                          { label: 'Website', href: '/offers/website', description: 'Six weeks' },
                          { label: 'Retainer', href: '/offers/retainer', description: 'Monthly' },
                        ],
                      },
                      { label: 'Contact', href: '/contact' },
                    ],
                  },
                ],
              },
              { type: 'text' as const, element: 'h1' as const, content: 'Studio' },
            ],
          },
        ],
      })

      // WHEN: the page is read with no script running — the island bundle never arrives
      await page.route('**/assets/islands/**', (route) => route.abort())
      await page.goto('/')

      // THEN: the Offers trigger is not a dead, disabled button
      const trigger = page.locator('[data-slot="navigation-menu-trigger"]', { hasText: 'Offers' })
      await expect(trigger).toBeVisible()
      await expect(trigger).toBeEnabled()
      // AND: the three destinations of its panel are links in the served page,
      // so a reader without scripts and a search engine both reach them
      for (const [name, href] of [
        ['Brand audit', '/offers/audit'],
        ['Website', '/offers/website'],
        ['Retainer', '/offers/retainer'],
      ] as const) {
        await expect(page.locator(`a[href="${href}"]`, { hasText: name })).toHaveCount(1)
      }

      // WHEN: the reader activates the trigger, still with no script running
      await trigger.click()

      // THEN: the panel opens and its first destination is a visible link
      await expect(page.getByRole('link', { name: /Brand audit/ })).toBeVisible()

      // WHEN: scripts are allowed and the menu hydrates
      await page.unroute('**/assets/islands/**')
      await page.goto('/')
      await page
        .locator('[data-island="navigation-menu"][data-island-ready]')
        .waitFor({ state: 'attached' })

      // THEN: the keyboard opens the panel as it always has, and Escape closes it
      const hydrated = page.getByRole('button', { name: 'Offers' })
      await hydrated.focus()
      await page.keyboard.press('Enter')
      await expect(hydrated).toHaveAttribute('aria-expanded', 'true')
      await expect(navPanelLink(page, /Brand audit/)).toBeVisible()
      // AND: the hydrated menu draws each destination once, not beside a server copy
      for (const href of ['/offers/audit', '/offers/website', '/offers/retainer']) {
        await expect(page.locator(`a[href="${href}"]`)).toHaveCount(1)
      }
      await page.keyboard.press('Escape')
      await expect(hydrated).toHaveAttribute('aria-expanded', 'false')
    }
  )

  test(
    'APP-PAGES-NAV-019: a navigation menu whose sub-menu holds a third level validates and boots with a notice naming where that level sits and saying the menu holds two levels, and a menu of two levels draws no notice',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page, serverOutput }) => {
      // GIVEN: a header menu whose sub-menu entry holds a level of its own
      // WHEN: it is validated, then booted
      // THEN: both say once where the third level sits and that the menu holds two levels
      // AND: the same menu with two levels draws no such notice (the control)
      await runNav019({ startServerWithSchema, page, serverOutput })
      // The booted page is still served, repeated here as the spec's own assertion.
      await expect(page.getByRole('heading', { name: 'Catalogue' })).toBeVisible()
    }
  )

  test(
    'APP-PAGES-NAV-020: the header navigation menu marks the link of the page being read with aria-current, without scripts and once hydrated, and a panel link of the page being read is marked too',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a shop whose header menu links Home and Orders, and a Services
      // panel holding the audit page, the same menu on every page
      await startServerWithSchema(shopWithCurrentMenu)
      const nav = page.locator('[data-slot="navigation-menu"]')
      const link = (name: string) => nav.getByRole('link', { name, exact: true })

      // WHEN: the reader opens /orders before any script runs
      await page.route('**/assets/islands/**', (route) => route.abort())
      await page.goto('/orders')

      // THEN: Orders is marked as the page being read, and Home is not
      await expect(link('Orders')).toHaveAttribute('aria-current', 'page')
      await expect(link('Home')).not.toHaveAttribute('aria-current', /.*/)

      // WHEN: scripts run and the menu hydrates
      await page.unroute('**/assets/islands/**')
      await page.goto('/orders')
      await page
        .locator('[data-island="navigation-menu"][data-island-ready]')
        .waitFor({ state: 'attached' })

      // THEN: the mark is still on Orders alone
      await expect(link('Orders')).toHaveAttribute('aria-current', 'page')
      await expect(link('Home')).not.toHaveAttribute('aria-current', /.*/)

      // WHEN: the reader goes to the home page
      await page.goto('/')
      await page
        .locator('[data-island="navigation-menu"][data-island-ready]')
        .waitFor({ state: 'attached' })

      // THEN: the mark moves to Home
      await expect(link('Home')).toHaveAttribute('aria-current', 'page')
      await expect(link('Orders')).not.toHaveAttribute('aria-current', /.*/)

      // WHEN: the reader opens the audit page and its Services panel
      await page.goto('/services/audit')
      await page
        .locator('[data-island="navigation-menu"][data-island-ready]')
        .waitFor({ state: 'attached' })
      await page.getByRole('button', { name: 'Services' }).click()

      // THEN: the audit link in the panel is marked, and no top-level link is
      await expect(navPanelLink(page, /Brand audit/)).toHaveAttribute('aria-current', 'page')
      await expect(link('Home')).not.toHaveAttribute('aria-current', /.*/)
      await expect(link('Orders')).not.toHaveAttribute('aria-current', /.*/)
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE OPTIMIZED test verifying components work together efficiently
  // Generated from 8 @spec tests - covers: navigation menus, CTA sections, navigation links,
  // template-hosted interactive components (NAV-004/005), NavItem.badge (NAV-006),
  // SSR trigger parity (NAV-007), and sticky-header popup stacking (NAV-008).
  // NAV-004..008 need dedicated server boots and stay covered by their @spec
  // tests — see the step markers.
  // ============================================================================

  test(
    'APP-PAGES-NAV-REGRESSION: user can complete full page navigation workflow',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page, serverOutput }) => {
      await test.step('APP-PAGES-NAV-001: navigation renders links and navigates between pages', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'navigation-menu',
                  props: { id: 'main-nav' },
                  navItems: [
                    { label: 'Home', href: '/' },
                    { label: 'Features', href: '/features' },
                    { label: 'Pricing', href: '/pricing' },
                  ],
                },
                { type: 'text', element: 'h1', content: 'Welcome Home' },
              ],
            },
            {
              id: '2',
              name: 'features',
              path: '/features',
              components: [
                {
                  type: 'navigation-menu',
                  props: { id: 'main-nav' },
                  navItems: [
                    { label: 'Home', href: '/' },
                    { label: 'Features', href: '/features' },
                  ],
                },
                { type: 'text', element: 'h1', content: 'Our Features' },
              ],
            },
          ],
        })

        await page.goto('/')
        await expect(page.getByRole('link', { name: 'Home' })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Features' })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Pricing' })).toBeVisible()
        await page.getByRole('link', { name: 'Features' }).click()
        await expect(page.getByRole('heading', { name: 'Our Features' })).toBeVisible()
      })

      await test.step('APP-PAGES-NAV-002: CTA section renders heading, paragraph, and action buttons', async () => {
        await startServerWithSchema({
          name: 'test-app',
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [
                {
                  type: 'container',
                  element: 'section',
                  props: { id: 'cta', className: 'text-center py-16' },
                  children: [
                    { type: 'text', element: 'h2', content: 'Get Started Today' },
                    {
                      type: 'text',
                      element: 'p',
                      content: 'Join thousands of users building amazing apps',
                    },
                    {
                      type: 'button',
                      props: { className: 'bg-primary text-white px-6 py-3' },
                      content: 'Sign Up Free',
                    },
                    {
                      type: 'link',
                      props: { href: '/features', className: 'border px-6 py-3' },
                      content: 'Learn More',
                    },
                  ],
                },
              ],
            },
          ],
        })

        await page.goto('/')
        await expect(page.getByText('Get Started Today')).toBeVisible()
        await expect(page.getByText('Join thousands of users building amazing apps')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Sign Up Free' })).toBeVisible()
        await expect(page.getByRole('link', { name: 'Learn More' })).toBeVisible()
      })

      await test.step('APP-PAGES-NAV-003: links support internal/external navigation and component template references', async () => {
        await startServerWithSchema({
          name: 'test-app',
          components: [
            {
              name: 'main-nav',
              type: 'navigation-menu',
              props: { className: 'flex items-center gap-8' },
              navItems: [
                { label: 'Documentation', href: '/docs' },
                {
                  label: 'GitHub',
                  href: 'https://github.com/sovrium',
                  target: '_blank',
                  rel: 'noopener noreferrer',
                },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              components: [
                { component: 'main-nav' },
                { type: 'text', element: 'h1', content: 'Home' },
              ],
            },
            {
              id: '2',
              name: 'docs',
              path: '/docs',
              components: [{ type: 'text', element: 'h1', content: 'Documentation' }],
            },
          ],
        })

        await page.goto('/')
        await expect(page.getByRole('link', { name: 'Documentation' })).toBeVisible()
        const githubLink = page.getByRole('link', { name: 'GitHub' })
        await expect(githubLink).toHaveAttribute('href', 'https://github.com/sovrium')
        await expect(githubLink).toHaveAttribute('target', '_blank')
        await page.getByRole('link', { name: 'Documentation' }).click()
        await expect(page.getByRole('heading', { name: 'Documentation' })).toBeVisible()
      })

      await test.step('APP-PAGES-NAV-004: an interactive component hosted only in a referenced template still hydrates and works', async () => {
        await runNav004({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-NAV-005: a navigation-menu inside an authored nav leaves exactly one navigation landmark', async () => {
        await runNav005({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-NAV-006: NavItem.badge renders a pill in the SSR placeholder and in the hydrated island', async () => {
        await runNav006({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-NAV-007: the SSR trigger matches the hydrated trigger, so hydration does not reflow the header', async () => {
        await runNav007({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-NAV-008: a menu popup paints above a sticky header instead of being clipped by it', async () => {
        await runNav008({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-NAV-009: openOnHover opens the mega-menu on pointer hover, and click still opens and closes it', async () => {
        await runNav009({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-NAV-010: a mega-menu child threads its target and rel onto the hydrated anchor', async () => {
        await runNav010({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-NAV-011: an authored triggerClassName styles the SSR placeholder and the hydrated trigger alike', async () => {
        await runNav011({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-NAV-012: the chevron inherits currentColor and rotates while the menu is open', async () => {
        await runNav012({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-NAV-013: the root, trigger, link and open panel carry the shadcn/ui names', async () => {
        await runNav013({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-NAV-014: on a phone the bottom bar sits at the foot of the screen, icon over label, current marked', async () => {
        await runNav014({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-NAV-015: on a desktop the same page shows no bottom bar', async () => {
        await runNav015({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-NAV-016: every tab is a named link in a named landmark, reached in order with the keyboard', async () => {
        await runNav016({ startServerWithSchema, page })
      })

      await test.step('APP-PAGES-NAV-017: a sixth item, or an item with a sub-menu, is refused at boot', async () => {
        await runNav017({ startServerWithSchema })
      })

      await test.step('APP-PAGES-NAV-018: without scripts the menu trigger is enabled and its panel links are served; hydrated, the keyboard opens it', async () => {
        // GIVEN: a studio site whose header holds an Offers menu of three pages
        await startServerWithSchema({
          name: 'studio-site',
          pages: [
            {
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Studio', description: 'A design studio' },
              components: [
                {
                  type: 'container' as const,
                  element: 'header' as const,
                  children: [
                    {
                      type: 'navigation-menu' as const,
                      props: { 'aria-label': 'Main' },
                      navItems: [
                        {
                          label: 'Offers',
                          children: [
                            {
                              label: 'Brand audit',
                              href: '/offers/audit',
                              description: 'Two weeks',
                            },
                            { label: 'Website', href: '/offers/website', description: 'Six weeks' },
                            { label: 'Retainer', href: '/offers/retainer', description: 'Monthly' },
                          ],
                        },
                        { label: 'Contact', href: '/contact' },
                      ],
                    },
                  ],
                },
                { type: 'text' as const, element: 'h1' as const, content: 'Studio' },
              ],
            },
          ],
        })

        // WHEN: the page is read with no script running — the island bundle never arrives
        await page.route('**/assets/islands/**', (route) => route.abort())
        await page.goto('/')

        // THEN: the Offers trigger is not a dead, disabled button
        const trigger = page.locator('[data-slot="navigation-menu-trigger"]', { hasText: 'Offers' })
        await expect(trigger).toBeVisible()
        await expect(trigger).toBeEnabled()
        // AND: the three destinations of its panel are links in the served page,
        // so a reader without scripts and a search engine both reach them
        for (const [name, href] of [
          ['Brand audit', '/offers/audit'],
          ['Website', '/offers/website'],
          ['Retainer', '/offers/retainer'],
        ] as const) {
          await expect(page.locator(`a[href="${href}"]`, { hasText: name })).toHaveCount(1)
        }

        // WHEN: the reader activates the trigger, still with no script running
        await trigger.click()

        // THEN: the panel opens and its first destination is a visible link
        await expect(page.getByRole('link', { name: /Brand audit/ })).toBeVisible()

        // WHEN: scripts are allowed and the menu hydrates
        await page.unroute('**/assets/islands/**')
        await page.goto('/')
        await page
          .locator('[data-island="navigation-menu"][data-island-ready]')
          .waitFor({ state: 'attached' })

        // THEN: the keyboard opens the panel as it always has, and Escape closes it
        const hydrated = page.getByRole('button', { name: 'Offers' })
        await hydrated.focus()
        await page.keyboard.press('Enter')
        await expect(hydrated).toHaveAttribute('aria-expanded', 'true')
        await expect(navPanelLink(page, /Brand audit/)).toBeVisible()
        // AND: the hydrated menu draws each destination once, not beside a server copy
        for (const href of ['/offers/audit', '/offers/website', '/offers/retainer']) {
          await expect(page.locator(`a[href="${href}"]`)).toHaveCount(1)
        }
        await page.keyboard.press('Escape')
        await expect(hydrated).toHaveAttribute('aria-expanded', 'false')
      })

      await test.step('APP-PAGES-NAV-019: a third menu level validates and boots with one notice naming where it sits; two levels draw none', async () => {
        await runNav019({ startServerWithSchema, page, serverOutput })
      })

      await test.step('APP-PAGES-NAV-020: the menu marks the link of the page being read, served, hydrated and in a panel', async () => {
        await startServerWithSchema(shopWithCurrentMenu)
        const nav = page.locator('[data-slot="navigation-menu"]')
        const link = (name: string) => nav.getByRole('link', { name, exact: true })
        const hydrated = page.locator('[data-island="navigation-menu"][data-island-ready]')
        await page.route('**/assets/islands/**', (route) => route.abort())
        await page.goto('/orders')
        await expect(link('Orders')).toHaveAttribute('aria-current', 'page')
        await expect(link('Home')).not.toHaveAttribute('aria-current', /.*/)
        await page.unroute('**/assets/islands/**')
        await page.goto('/orders')
        await hydrated.waitFor({ state: 'attached' })
        await expect(link('Orders')).toHaveAttribute('aria-current', 'page')
        await expect(link('Home')).not.toHaveAttribute('aria-current', /.*/)
        await page.goto('/')
        await hydrated.waitFor({ state: 'attached' })
        await expect(link('Home')).toHaveAttribute('aria-current', 'page')
        await expect(link('Orders')).not.toHaveAttribute('aria-current', /.*/)
        await page.goto('/services/audit')
        await hydrated.waitFor({ state: 'attached' })
        await page.getByRole('button', { name: 'Services' }).click()
        await expect(navPanelLink(page, /Brand audit/)).toHaveAttribute('aria-current', 'page')
        await expect(link('Home')).not.toHaveAttribute('aria-current', /.*/)
        await expect(link('Orders')).not.toHaveAttribute('aria-current', /.*/)
      })
    }
  )
})
