/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import { captureCliCommand, createTempConfigFile } from '@/specs/fixtures/cli'
import { expectTokenBound, expectTokenNotBound } from '@/specs/fixtures/token-contract'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

// Stays on the spawned server: its regression fails in-process (accounts or sessions across its re-boots diverge from the spawned server).

/**
 * E2E specs for `sidebar.groups` — declarative navigation inside the sidebar.
 *
 * Source: src/domain/models/app/pages/components/component-types/layout/sidebar.ts
 * Source: src/presentation/render/registry/structural-components.tsx
 *
 * A `sidebar` without `groups` renders a bare `div` and nothing else, so an app wanting navigation
 * in it would hand-write a tree of containers, headings and anchors. `groups` makes the shape
 * declarative and, more importantly, makes it ACCESSIBLE by construction: a navigation landmark
 * whose entries are real links, rather than whatever markup each app happens to assemble.
 *
 * Two entry sources, deliberately independent:
 *  - `items` — authored, fixed, rendered server-side;
 *  - `source` — one entry per row of a rows-envelope system source, projected
 *    through `labelKey` + `hrefTemplate`.
 *
 * A group may carry both, authored first, which is what lets "All tables" sit
 * above a live list of every table without inventing a second group.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Sidebar Admin' }

const staticGroupsApp = {
  name: 'sidebar-groups-app',
  pages: [
    {
      id: 'shell',
      name: 'shell',
      path: '/',
      meta: { lang: 'en-US', title: 'Shell', description: 'App shell with a grouped sidebar' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'Overview',
              items: [
                { label: 'Home', href: '/', icon: 'home' },
                { label: 'Activity', href: '/activity' },
              ],
            },
            {
              label: 'Settings',
              items: [{ label: 'Profile', href: '/profile' }],
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A group whose entries come from a rows source. `products` stands in for any
 * collection the operator declares: the sidebar must list what EXISTS at request
 * time, which is the whole reason an authored list is not enough.
 */
const sourcedGroupsApp = {
  name: 'sidebar-sourced-groups-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'products', fields: [{ name: 'name', type: 'single-line-text' }] }],
  pages: [
    {
      id: 'shell',
      name: 'shell',
      path: '/',
      meta: { lang: 'en-US', title: 'Shell', description: 'Sidebar fed by an endpoint' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'Products',
              items: [{ label: 'All products', href: '/products' }],
              source: {
                endpoint: '/api/tables/products/records',
                rowsKey: 'records',
                labelKey: 'name',
                hrefTemplate: '/products/{name}',
              },
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A CRM whose sidebar lists every table its reader may read, fetched from
 * `GET /api/tables` (APP-PAGES-SIDEBAR-GROUPS-026). That endpoint answers a
 * BARE array, not an envelope, so the group names no `rowsKey`. `payroll` is
 * read by admins only, so a member is never listed it.
 */
const allTablesApp = {
  name: 'sidebar-all-tables-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    { name: 'companies', fields: [{ name: 'name', type: 'single-line-text' as const }] },
    { name: 'deals', fields: [{ name: 'title', type: 'single-line-text' as const }] },
    {
      name: 'payroll',
      fields: [{ name: 'employee', type: 'single-line-text' as const }],
      permissions: { read: ['admin'] },
    },
  ],
  pages: [
    {
      id: 'shell',
      name: 'shell',
      path: '/',
      meta: { lang: 'en-US', title: 'Shell', description: 'Every table, fetched' },
      components: [
        {
          type: 'sidebar' as const,
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'All tables',
              items: [{ label: 'Overview', href: '/' }],
              source: { endpoint: '/api/tables', labelKey: 'name', hrefTemplate: '/{name}' },
            },
          ],
        },
      ],
    },
  ],
}

/**
 * An engineering portal whose sidebar mixes an authored SECTION entry
 * (`Overview`, prefix-matched on `/engineer`) with one fetched entry per
 * project. Every address it is opened at renders the same sidebar, so the only
 * variable is the request path. `activeMatch` is the project source's.
 */
/**
 * APP-PAGES-SIDEBAR-GROUPS-027: a staff handbook whose Handbook entry claims every
 * page below /handbook by prefix, beside an Onboarding entry for one of those
 * pages, and a Policies entry claiming /policies by prefix over a Leave sub-entry.
 */
const handbookSidebar = {
  type: 'sidebar' as const,
  props: { id: 'handbook-sidebar' },
  groups: [
    {
      label: 'Staff',
      items: [
        { label: 'Handbook', href: '/handbook', activeMatch: 'prefix' as const },
        { label: 'Onboarding', href: '/handbook/onboarding', activeMatch: 'exact' as const },
        {
          label: 'Policies',
          href: '/policies',
          activeMatch: 'prefix' as const,
          children: [{ label: 'Leave', href: '/policies/leave' }],
        },
      ],
    },
  ],
}

const handbookPage = (name: string, path: string, heading: string) => ({
  name,
  path,
  meta: { lang: 'en-US', title: heading, description: `${heading} page` },
  components: [
    handbookSidebar,
    { type: 'text' as const, element: 'h1' as const, content: heading },
  ],
})

const staffHandbookApp = {
  name: 'staff-handbook',
  pages: [
    handbookPage('handbook', '/handbook', 'Handbook'),
    handbookPage('onboarding', '/handbook/onboarding', 'Onboarding'),
    handbookPage('expenses', '/handbook/expenses', 'Expenses'),
    handbookPage('policies', '/policies', 'Policies'),
    handbookPage('leave', '/policies/leave', 'Leave'),
  ],
}

const fetchedProjectsApp = (activeMatch?: 'exact' | 'prefix') => {
  const sidebar = {
    type: 'sidebar' as const,
    props: { id: 'engineer-sidebar' },
    groups: [
      {
        label: 'Engineering',
        items: [{ label: 'Overview', href: '/engineer', activeMatch: 'prefix' as const }],
      },
      {
        label: 'Projects',
        source: {
          endpoint: '/api/tables/projects/records',
          rowsKey: 'records',
          labelKey: 'name',
          hrefTemplate: '/engineer/projects/{slug}',
          ...(activeMatch === undefined ? {} : { activeMatch }),
        },
      },
    ],
  }
  const at = (id: string, path: string, title: string) => ({
    id,
    name: id,
    path,
    meta: { lang: 'en-US', title, description: `${title} — engineering portal` },
    components: [sidebar, { type: 'text' as const, element: 'h1' as const, content: title }],
  })
  return {
    name: 'engineering-portal',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        name: 'projects',
        fields: [
          { name: 'name', type: 'single-line-text' as const },
          { name: 'slug', type: 'single-line-text' as const },
        ],
      },
    ],
    pages: [
      at('overview', '/engineer', 'Overview'),
      at('project', '/engineer/projects/:slug', 'Project'),
      at('drawings', '/engineer/projects/:slug/drawings', 'Drawings'),
    ],
  }
}

/** {@link fetchedProjectsApp} in a violet brand (`-025`). */
const brandedPortal = () => ({
  ...fetchedProjectsApp(),
  design: { colors: { primary: '#6737b7' } },
})

/**
 * The one sidebar every page of {@link markedGroupsApp} renders, so the only
 * variable between the assertions below is the REQUEST PATH.
 */
const SIDEBAR_WITH_MARKS = {
  type: 'sidebar',
  props: { id: 'app-sidebar' },
  groups: [
    {
      label: 'Overview',
      items: [{ label: 'Home', href: '/' }],
    },
    {
      label: 'Data',
      items: [
        {
          label: 'Tables',
          href: '/tables',
          activeMatch: 'prefix',
          badge: { endpoint: '/api/admin/tables/overview', valuePath: 'totals.tables' },
        },
        { label: 'Agents', href: '/agents', badge: 'Beta' },
      ],
    },
  ],
} as const

/**
 * A sidebar whose entries state where they are and what they count.
 *
 * `Tables` matches by PREFIX, so it stays marked while the visitor is inside
 * `/tables/customers`; `Home` matches exactly, because a prefix match on `/`
 * would mark every page in the app as current.
 */
const markedGroupsApp = {
  name: 'sidebar-marked-app',
  // The badge below reads an admin endpoint, so the host must have auth for an
  // admin to exist at all; the pages themselves stay public.
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'customers', fields: [{ name: 'name', type: 'single-line-text' }] }],
  pages: [
    {
      id: 'shell',
      name: 'shell',
      path: '/',
      meta: { lang: 'en-US', title: 'Shell', description: 'Sidebar marking the current page' },
      components: [SIDEBAR_WITH_MARKS],
    },
    {
      id: 'tables',
      name: 'tables',
      path: '/tables',
      meta: { lang: 'en-US', title: 'Tables', description: 'Tables index' },
      components: [SIDEBAR_WITH_MARKS],
    },
    {
      id: 'table-detail',
      name: 'table-detail',
      path: '/tables/customers',
      meta: { lang: 'en-US', title: 'Customers', description: 'One table' },
      components: [SIDEBAR_WITH_MARKS],
    },
  ],
} as const

/**
 * A sidebar whose three entries each count something different out of the SAME
 * admin endpoint — the shape an operator console's attention badges take.
 *
 * The three `valuePath`s resolve to three different numbers on purpose (two
 * tables, five live rows, four rows in the trash), so a badge showing its
 * neighbour's value cannot pass for a badge showing its own.
 */
const SHARED_FEED_ENDPOINT = '/api/admin/tables/overview'
const sharedFeedBadgesApp = {
  name: 'sidebar-shared-feed-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    { name: 'customers', fields: [{ name: 'name', type: 'single-line-text' }] },
    { name: 'orders', fields: [{ name: 'reference', type: 'single-line-text' }] },
  ],
  pages: [
    {
      id: 'shell',
      name: 'shell',
      path: '/',
      meta: { lang: 'en-US', title: 'Shell', description: 'Three badges, one feed' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'Data',
              items: [
                {
                  label: 'Tables',
                  href: '/tables',
                  badge: { endpoint: SHARED_FEED_ENDPOINT, valuePath: 'totals.tables' },
                },
                {
                  label: 'Records',
                  href: '/records',
                  badge: { endpoint: SHARED_FEED_ENDPOINT, valuePath: 'totals.total_rows' },
                },
                {
                  label: 'Trash',
                  href: '/trash',
                  badge: { endpoint: SHARED_FEED_ENDPOINT, valuePath: 'totals.soft_deleted_rows' },
                },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/** Five live customers and four in the trash — `total_rows` 5, `soft_deleted_rows` 4. */
const SHARED_FEED_ROWS = [
  `INSERT INTO customers (name) VALUES ('Acme'), ('Globex'), ('Initech'), ('Umbrella'), ('Hooli')`,
  `INSERT INTO customers (name, deleted_at) VALUES ('Vandelay', '2026-09-01T08:00:00.000Z'), ('Soylent', '2026-09-01T08:00:00.000Z'), ('Wonka', '2026-09-01T08:00:00.000Z'), ('Stark', '2026-09-01T08:00:00.000Z')`,
]

/**
 * True when the element matching `a` precedes the one matching `b` in DOCUMENT
 * order.
 *
 * Deliberately not a y-coordinate comparison: "above the first heading" read as
 * geometry has a null result that an empty sidebar and a broken feature produce
 * alike, and it goes red on a restyle that changes nothing structural.
 * `compareDocumentPosition` is exact, needs no control, and is what a label-less
 * group actually has to satisfy — groups render BEFORE authored children, so no
 * authored child can ever pass this.
 */
const precedesInDocument = (page: Page, a: string, b: string): Promise<boolean> =>
  page.evaluate(
    ({ a: first, b: second }) => {
      const one = document.querySelector(first)
      const two = document.querySelector(second)
      if (one === null || two === null) return false
      return Boolean(one.compareDocumentPosition(two) & Node.DOCUMENT_POSITION_FOLLOWING)
    },
    { a, b }
  )

/** The rendered width of the sidebar box, whatever element the component resolves to. */
const sidebarWidth = async (page: Page): Promise<number> => {
  const box = await page.getByTestId('nav').boundingBox()
  expect(box, 'the sidebar did not render at all').not.toBeNull()
  return box!.width
}

/**
 * How much of the row is taken up by its LABEL — 0 when no element inside the
 * row holds that text at all.
 *
 * Deliberately located by TEXT rather than by a class or a testid: the label is a bare span and an
 * implementation is free to wrap it differently, so an assertion keyed on markup would go red on a
 * correct change. Returning 0 for "no such element" is the honest reading of a label that was
 * removed rather than hidden — which -002's accessible-name half is what catches.
 */
const paintedLabelWidth = (page: Page, rowTestId: string, label: string): Promise<number> =>
  page.evaluate(
    ({ rowTestId: id, label: text }) => {
      const row = document.querySelector(`[data-testid="${id}"]`)
      if (row === null) return -1
      const holder = [...row.querySelectorAll('*')].find(
        (node) => (node.textContent ?? '').trim() === text
      )
      if (holder === undefined) return 0
      return holder.getBoundingClientRect().width
    },
    { rowTestId, label }
  )

/** The painted width of a group heading, located the same way and for the same reason. */
const paintedHeadingWidth = (page: Page, heading: string): Promise<number> =>
  page.evaluate((text) => {
    const nav = document.querySelector('[data-testid="nav"]')
    if (nav === null) return -1
    const holder = [...nav.querySelectorAll('p, h2, h3, h4, h5, h6')].find(
      (node) => (node.textContent ?? '').trim() === text
    )
    if (holder === undefined) return 0
    return holder.getBoundingClientRect().width
  }, heading)

/** The sidebar's own ground, under its shadcn name first and the Tailwind alias after. */
const SIDEBAR_GROUND = ['--color-sidebar', '--sidebar'] as const
/** The ground the current entry is painted on. */
const SIDEBAR_ACCENT = ['--color-sidebar-accent', '--sidebar-accent'] as const
/** The sidebar's own ink. */
const SIDEBAR_FOREGROUND = ['--color-sidebar-foreground', '--sidebar-foreground'] as const
/** The app's primary — the ink a bare link would otherwise take. */
const APP_PRIMARY = ['--color-primary', '--primary'] as const

/**
 * A shop whose primary is a saturated pink, and a sidebar of three entries,
 * each with an icon. A link takes the app's primary as its ink by default, so
 * this is the app in which a sidebar entry that merely INHERITS link styling
 * shows: every resting entry would be pink, and read as a second kind of link.
 */
const brandedSidebarApp = {
  name: 'sidebar-branded-ink-app',
  design: { colors: { primary: '#db2777' } },
  pages: [
    {
      id: 'orders',
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-US', title: 'Orders', description: 'Open orders' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'shop-sidebar' },
          groups: [
            {
              label: 'Shop',
              items: [
                { label: 'Orders', href: '/orders', icon: 'shopping-cart' },
                { label: 'Products', href: '/products', icon: 'package' },
                { label: 'Customers', href: '/customers', icon: 'users' },
              ],
            },
          ],
        },
      ],
    },
  ],
} as const

/**
 * {@link markedGroupsApp}'s sidebar, read on a page where `Tables` is the
 * current entry, named with shadcn/ui's Sidebar parts beside the names it
 * already had: `sidebar` on the box, `sidebar-content` on the navigation root
 * (still `data-sidebar-root`), `sidebar-group` on each group (still
 * `data-sidebar-group`) with its `sidebar-group-label`, a `sidebar-menu` list of
 * `sidebar-menu-item`s, `sidebar-menu-button` on each entry (still
 * `data-sidebar-entry`) and `sidebar-menu-badge` on the literal badge. The
 * current entry states `data-active` beside `aria-current` and is the one entry
 * painted on the sidebar accent; Home, beside it, is the control.
 */
async function expectSidebarAnatomy(page: Page): Promise<void> {
  const sidebar = page.locator('#app-sidebar')
  await expect(sidebar).toHaveAttribute('data-slot', 'sidebar')
  await expectTokenBound(sidebar, 'background-color', SIDEBAR_GROUND, {
    message: 'the sidebar box paints the sidebar ground',
  })

  const content = sidebar.locator('[data-slot="sidebar-content"]')
  await expect(content).toHaveCount(1)
  await expect(content).toHaveAttribute('data-sidebar-root')

  const groups = content.locator('[data-slot="sidebar-group"]')
  await expect(groups).toHaveCount(2)
  for (const group of await groups.all()) {
    await expect(group).toHaveAttribute('data-sidebar-group')
    await expect(group.locator('ul[data-slot="sidebar-menu"]')).toHaveCount(1)
  }
  await expect(groups.locator('[data-slot="sidebar-group-label"]')).toHaveText(['Overview', 'Data'])

  const items = content.locator('ul[data-slot="sidebar-menu"] li[data-slot="sidebar-menu-item"]')
  await expect(items).toHaveCount(3)

  const tables = content.getByRole('link', { name: /Tables/ })
  const home = content.getByRole('link', { name: 'Home' })
  for (const entry of [home, tables, content.getByRole('link', { name: /Agents/ })]) {
    await expect(entry).toHaveAttribute('data-slot', 'sidebar-menu-button')
    await expect(entry).toHaveAttribute('data-sidebar-entry')
  }

  await expect(tables).toHaveAttribute('aria-current', 'page')
  await expect(tables).toHaveAttribute('data-active', /^(true|)$/)
  await expect(home).not.toHaveAttribute('data-active', /^(true|)$/)
  await expectTokenBound(tables, 'background-color', SIDEBAR_ACCENT, {
    message: 'the current entry paints the sidebar accent',
  })
  await expectTokenNotBound(home, 'background-color', SIDEBAR_ACCENT, {
    message: 'an entry that is not current does not paint the sidebar accent',
  })

  await expect(
    content.locator('[data-slot="sidebar-menu-badge"]').filter({ hasText: 'Beta' })
  ).toHaveCount(1)
}

/**
 * A workspace sidebar of three COLLAPSIBLE groups (shadcn/ui's collapsible
 * sidebar group). `Activity` carries a destructive count — every incident row is
 * a failure an operator must see — so whether it opens on arrival is decided by
 * the data, while `Data` opens because it holds the current page and
 * `Developers` stays shut.
 */
const COLLAPSIBLE_SIDEBAR = {
  type: 'sidebar',
  props: { id: 'workspace-sidebar' },
  groups: [
    {
      label: 'Activity',
      collapsible: true,
      items: [
        {
          label: 'Incidents',
          href: '/incidents',
          badge: {
            endpoint: '/api/admin/tables/overview',
            valuePath: 'totals.total_rows',
            variant: 'destructive',
          },
          props: { 'data-testid': 'nav-incidents' },
        },
      ],
    },
    {
      label: 'Data',
      collapsible: true,
      items: [
        {
          label: 'Records',
          href: '/records',
          activeMatch: 'prefix',
          props: { 'data-testid': 'nav-records' },
        },
      ],
    },
    {
      label: 'Developers',
      collapsible: true,
      items: [{ label: 'API', href: '/api-docs', props: { 'data-testid': 'nav-api' } }],
    },
  ],
} as const

const collapsibleGroupsApp = {
  name: 'sidebar-collapsible-app',
  // The destructive count reads an admin endpoint, so an admin must exist.
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'incidents', fields: [{ name: 'summary', type: 'single-line-text' }] }],
  pages: [
    {
      id: 'records',
      name: 'records',
      path: '/records',
      meta: { lang: 'en-US', title: 'Records', description: 'The records index' },
      components: [COLLAPSIBLE_SIDEBAR, { type: 'text', element: 'h1', content: 'Records' }],
    },
    {
      id: 'incidents',
      name: 'incidents',
      path: '/incidents',
      meta: { lang: 'en-US', title: 'Incidents', description: 'What went wrong' },
      components: [COLLAPSIBLE_SIDEBAR, { type: 'text', element: 'h1', content: 'Incidents' }],
    },
    {
      id: 'api-docs',
      name: 'api-docs',
      path: '/api-docs',
      meta: { lang: 'en-US', title: 'API', description: 'How programs reach the app' },
      components: [COLLAPSIBLE_SIDEBAR, { type: 'text', element: 'h1', content: 'API' }],
    },
  ],
} as const

test.describe('US-PAGES-NAVIGATION-SIDEBAR-GROUPS: Sidebar Navigation Groups', () => {
  test(
    'APP-PAGES-SIDEBAR-GROUPS-001: authored groups render as a navigation landmark of real links under their headings',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sidebar with two authored groups
      await startServerWithSchema(staticGroupsApp)

      // WHEN: the page loads
      await page.goto('/')

      // THEN: the sidebar holds each group's heading. The landmark assertion
      // belongs to -005, which is where a group being reachable BY NAME is the
      // property under test — a sidebar of two groups holds two landmarks, so
      // there is no single `navigation` here to point at.
      const nav = page.locator('#app-sidebar')
      await expect(nav).toBeVisible()
      await expect(nav).toContainText('Overview')
      await expect(nav).toContainText('Settings')

      // AND: every entry is a real link carrying its declared href
      await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/')
      await expect(nav.getByRole('link', { name: 'Activity' })).toHaveAttribute('href', '/activity')
      await expect(nav.getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/profile')
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-002: an entry icon renders as an inline SVG before its label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the Home entry declares icon: home
      await startServerWithSchema(staticGroupsApp)

      // WHEN: the page loads
      await page.goto('/')

      // THEN: that link carries an icon; the entry without one does not
      const nav = page.locator('#app-sidebar')
      await expect(nav.getByRole('link', { name: 'Home' }).locator('svg')).toBeVisible()
      await expect(nav.getByRole('link', { name: 'Activity' }).locator('svg')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-003: a sourced group lists one entry per row, after the authored entries',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: two product rows behind a sourced group that also authors one entry
      await startServerWithSchema(sourcedGroupsApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO products (name) VALUES ('anvil')",
        "INSERT INTO products (name) VALUES ('bolt')",
      ])

      // WHEN: the page loads
      await page.goto('/')

      // THEN: the fetched rows appear as links built from hrefTemplate
      const nav = page.locator('#app-sidebar')
      await expect(nav.getByRole('link', { name: 'anvil' })).toHaveAttribute(
        'href',
        '/products/anvil'
      )
      await expect(nav.getByRole('link', { name: 'bolt' })).toHaveAttribute(
        'href',
        '/products/bolt'
      )

      // AND: the authored entry precedes them — authored first, fetched after
      const labels = await nav.getByRole('link').allInnerTexts()
      expect(labels.map((label) => label.trim())).toEqual(['All products', 'anvil', 'bolt'])
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-026: a group sourced from an endpoint answering a bare array lists one entry per item, so a sidebar over GET /api/tables lists the tables its reader may read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: a CRM with companies, deals and an admin-only payroll table, whose
      // sidebar group "All tables" is fetched from GET /api/tables, read by a member
      await startServerWithSchema(allTablesApp)
      await createAuthenticatedMember({ email: 'nadia.okafor@example.com' })

      // Control: the endpoint answers the member an array naming the two tables she may read
      const listed = await page.request.get('/api/tables')
      expect(listed.status()).toBe(200)
      const tables = (await listed.json()) as ReadonlyArray<{ readonly name: string }>
      expect(tables.map((table) => table.name).toSorted()).toEqual(['companies', 'deals'])

      // WHEN: the page loads
      await page.goto('/')

      // THEN: the group lists one entry per table, linking to /{name}, after the authored entry
      const nav = page.locator('#app-sidebar')
      await expect(nav.getByRole('link', { name: 'companies' })).toHaveAttribute(
        'href',
        '/companies'
      )
      await expect(nav.getByRole('link', { name: 'deals' })).toHaveAttribute('href', '/deals')
      const labels = await nav.getByRole('link').allInnerTexts()
      expect(labels.map((label) => label.trim())).toEqual(['Overview', 'companies', 'deals'])

      // AND: the table the member may not read is not listed
      await expect(nav.getByRole('link', { name: 'payroll' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-004: a group with neither items nor source is refused at boot, naming the group',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a group that is a heading with nothing under it
      const boot = startServerWithSchema({
        name: 'empty-sidebar-group-app',
        pages: [
          {
            id: 'shell',
            name: 'shell',
            path: '/',
            meta: { lang: 'en-US', title: 'Shell', description: 'Shell' },
            components: [
              { type: 'sidebar', props: { id: 'app-sidebar' }, groups: [{ label: 'Orphan' }] },
            ],
          },
        ],
      })

      // THEN: the app refuses to start and names the group
      await expect(boot).rejects.toThrow(/Orphan/)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-005: each group is its own named navigation landmark',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sidebar with two labelled groups
      await startServerWithSchema(staticGroupsApp)

      // WHEN: the page loads
      await page.goto('/')

      // THEN: each group is reachable BY NAME. One unnamed landmark holding
      // every group means a screen-reader user cycling landmarks meets one
      // "navigation" and has to read all of it to find the section they want —
      // the group heading is already the name, so not using it is a loss.
      await expect(page.getByRole('navigation', { name: 'Overview' })).toBeVisible()
      await expect(page.getByRole('navigation', { name: 'Settings' })).toBeVisible()

      // AND: each holds only its own entries
      await expect(
        page.getByRole('navigation', { name: 'Overview' }).getByRole('link')
      ).toHaveCount(2)
      await expect(
        page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Profile' })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-006: the entry for the current page is marked, server-side',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sidebar whose Home entry matches exactly
      await startServerWithSchema(markedGroupsApp)

      // WHEN: the visitor is on the home page
      await page.goto('/')

      // THEN: Home is marked current and Tables is not
      const nav = page.locator('#app-sidebar')
      await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
      await expect(nav.getByRole('link', { name: 'Tables' })).not.toHaveAttribute(
        'aria-current',
        'page'
      )

      // WHEN: the visitor moves to /tables
      await page.goto('/tables')

      // THEN: the mark moves with them — and Home does NOT stay marked, which
      // is what an unguarded prefix match on `/` would have done
      await expect(nav.getByRole('link', { name: 'Tables' })).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(nav.getByRole('link', { name: 'Home' })).not.toHaveAttribute(
        'aria-current',
        'page'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-007: a prefix entry stays marked when the visitor drills in',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Tables declares activeMatch: prefix
      await startServerWithSchema(markedGroupsApp)

      // WHEN: the visitor is inside a table rather than on the index
      await page.goto('/tables/customers')

      // THEN: the section entry is still the current one. Without prefix
      // matching a nav loses its place the moment anyone opens a record, which
      // is the failure this option exists for.
      await expect(
        page.locator('#app-sidebar').getByRole('link', { name: 'Tables' })
      ).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-008: an entry badge renders its literal, or a live count from its endpoint',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: one literal badge and one endpoint-backed badge
      await startServerWithSchema(markedGroupsApp)
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Sidebar Admin',
      })

      // WHEN: the page loads
      await page.goto('/')

      // THEN: the literal is server-rendered beside its label
      const nav = page.locator('#app-sidebar')
      await expect(nav.getByRole('link', { name: /Agents/ })).toContainText('Beta')

      // AND: the fetched one shows the count the endpoint reports — one table is
      // declared, so a config file could not have stated this truthfully
      await expect(nav.getByRole('link', { name: /Tables/ })).toContainText('1')
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-019: badges bound to one endpoint each show their own value, read from a single request per page load',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: three badges counting three different things out of one endpoint,
      // over two tables holding five live rows and four in the trash
      await startServerWithSchema(sharedFeedBadgesApp)
      await executeQuery(SHARED_FEED_ROWS)
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Sidebar Admin',
      })
      const feedReads: string[] = []
      page.on('request', (request) => {
        if (new URL(request.url()).pathname === SHARED_FEED_ENDPOINT) feedReads.push(request.url())
      })

      // WHEN: the page loads and every badge has drawn its count
      await page.goto('/')
      const nav = page.locator('#app-sidebar')
      await expect(nav.getByRole('link', { name: /Tables/ })).toContainText('2')
      await expect(nav.getByRole('link', { name: /Records/ })).toContainText('5')
      await expect(nav.getByRole('link', { name: /Trash/ })).toContainText('4')
      // A quiet window rather than networkidle: a late reader (a lazily mounted
      // island, ~400 ms after load) is what this count exists to catch.
      await page.waitForTimeout(1500)

      // THEN: the endpoint was read ONCE. Three badges reading the same feed is
      // one question asked three ways, and each extra read is a full aggregate
      // the server computes for nothing on every page of the app.
      expect(feedReads, 'one read of the shared feed per page load').toHaveLength(1)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-020: a fetched entry whose href is the request path is the current page, and takes the mark from a shorter authored prefix entry',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: an engineering portal whose "Overview" entry claims every page
      // under /engineer by prefix, above a group listing each project fetched
      // from the projects table
      await startServerWithSchema(fetchedProjectsApp(), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO projects (name, slug) VALUES ('Bridge retrofit', 'bridge-retrofit')",
        "INSERT INTO projects (name, slug) VALUES ('Harbour wall', 'harbour-wall')",
      ])

      // WHEN: the engineer opens one project's page
      await page.goto('/engineer/projects/harbour-wall')
      const nav = page.locator('#engineer-sidebar')
      const project = nav.getByRole('link', { name: 'Harbour wall' })
      await expect(project).toHaveAttribute('href', '/engineer/projects/harbour-wall')

      // THEN: the fetched entry for that page is the current one — matched by
      // the exact rule an authored entry follows by default
      await expect(project).toHaveAttribute('aria-current', 'page')
      // AND: its sibling, fetched from the same source, is not
      await expect(nav.getByRole('link', { name: 'Bridge retrofit' })).not.toHaveAttribute(
        'aria-current',
        'page'
      )
      // AND: the authored section entry gives the mark up — the longer href is
      // the page the reader is on, and one navigation answers "where am I" once
      await expect(nav.getByRole('link', { name: 'Overview' })).not.toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1)

      // AND — THE CONTROL: on the section's own page, where no project matches,
      // the authored prefix entry keeps the mark it has always had
      await page.goto('/engineer')
      await expect(nav.getByRole('link', { name: 'Harbour wall' })).toBeVisible()
      await expect(nav.getByRole('link', { name: 'Overview' })).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-021: a fetched source declaring activeMatch prefix keeps its entry marked while the reader is below it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: the same portal, its project source matching by prefix so a
      // project stays current on its own sub-pages
      await startServerWithSchema(fetchedProjectsApp('prefix'), { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO projects (name, slug) VALUES ('Bridge retrofit', 'bridge-retrofit')",
        "INSERT INTO projects (name, slug) VALUES ('Harbour wall', 'harbour-wall')",
      ])

      // WHEN: the engineer drills into a project's drawings
      await page.goto('/engineer/projects/harbour-wall/drawings')
      const nav = page.locator('#engineer-sidebar')

      // THEN: the project's entry is still the current page …
      await expect(nav.getByRole('link', { name: 'Harbour wall' })).toHaveAttribute(
        'aria-current',
        'page'
      )
      // … and neither its sibling nor the shorter authored section entry is
      await expect(nav.getByRole('link', { name: 'Bridge retrofit' })).not.toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(nav.getByRole('link', { name: 'Overview' })).not.toHaveAttribute(
        'aria-current',
        'page'
      )

      // AND — THE CONTROL: a sibling address that merely starts with the same
      // characters is not "below" the project
      await page.goto('/engineer/projects/harbour-wall-archive')
      await expect(nav.getByRole('link', { name: 'Harbour wall' })).toBeVisible()
      await expect(nav.getByRole('link', { name: 'Harbour wall' })).not.toHaveAttribute(
        'aria-current',
        'page'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-027: among authored entries matching the address, only the one with the longest href is current, on arrival and after an announced navigation, and a sub-entry takes the mark from its prefix parent, whose list stays open',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a staff handbook whose Handbook entry claims every page below
      // /handbook by prefix, beside an Onboarding entry for one of those pages,
      // and a Policies entry claiming /policies by prefix over a Leave sub-entry
      await startServerWithSchema(staffHandbookApp)
      const nav = page.locator('#handbook-sidebar')
      const currentLabels = (): Promise<readonly string[]> =>
        nav
          .locator('a[aria-current="page"]')
          .evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').trim()))

      // WHEN: a new hire opens the onboarding page
      await page.goto('/handbook/onboarding')

      // THEN: the navigation answers "where am I" once, with the entry for this
      // very page; the Handbook entry also matches by prefix, but its href is
      // shorter, so it gives the mark up
      await expect(nav.getByRole('link', { name: 'Onboarding' })).toHaveAttribute(
        'aria-current',
        'page'
      )
      expect(await currentLabels()).toEqual(['Onboarding'])

      // WHEN: she opens a handbook page no entry names
      await page.goto('/handbook/expenses')

      // THEN: the Handbook entry holds the mark, alone
      await expect(nav.getByRole('link', { name: 'Handbook' })).toHaveAttribute(
        'aria-current',
        'page'
      )
      expect(await currentLabels()).toEqual(['Handbook'])

      // WHEN: on /handbook, the page's content is swapped in place and the swap
      // announced (the documented `sovrium:navigated` contract) to the
      // onboarding page
      await page.goto('/handbook')
      await expect(nav.getByRole('link', { name: 'Handbook' })).toHaveAttribute(
        'aria-current',
        'page'
      )
      await page.evaluate((target) => {
        window.history.pushState({}, '', target)
        document.dispatchEvent(
          new CustomEvent('sovrium:navigated', { detail: { path: window.location.pathname } })
        )
      }, '/handbook/onboarding')

      // THEN: the mark moves to Onboarding only, by the same rule as on arrival
      await expect(nav.getByRole('link', { name: 'Onboarding' })).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(nav.getByRole('link', { name: 'Handbook' })).not.toHaveAttribute(
        'aria-current',
        'page'
      )

      // WHEN: she opens the leave policy, a sub-entry of Policies
      await page.goto('/policies/leave')

      // THEN: the sub-entry is the current page and its prefix parent is not,
      // while the parent's list is open on arrival, since she is inside it
      await expect(nav.getByRole('link', { name: 'Leave' })).toHaveAttribute('aria-current', 'page')
      expect(await currentLabels()).toEqual(['Leave'])
      await expect(page.getByRole('button', { name: 'Collapse Policies' })).toHaveAttribute(
        'aria-expanded',
        'true'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-013: names its parts as shadcn/ui does: the sidebar, its content, each group, its heading, each list, each item, each entry and each badge name their part, and the current entry states it is active, on the sidebar accent colours',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sidebar of two groups, one entry carrying a literal badge
      await startServerWithSchema(markedGroupsApp)

      // WHEN: the visitor is on /tables, so Tables is the current entry
      await page.goto('/tables')

      // THEN: the parts carry shadcn/ui's names (Reference: shadcn/ui Sidebar),
      // and the current entry is the one painted on the sidebar accent
      await expectSidebarAnatomy(page)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-REGRESSION: a grouped sidebar renders authored and fetched entries as one accessible navigation',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      startServerWithSchema,
      signIn,
      signUp,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      // Some twenty boots, one per sidebar shape the story walks
      test.setTimeout(300_000)
      await startServerWithSchema(staticGroupsApp)

      await test.step('APP-PAGES-SIDEBAR-GROUPS-001: authored groups render as navigation links', async () => {
        await page.goto('/')
        const nav = page.locator('#app-sidebar')
        await expect(nav).toContainText('Overview')
        await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('href', '/')
        await expect(nav.getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/profile')
      })

      await test.step('APP-PAGES-SIDEBAR-GROUPS-002: a declared icon renders before its label', async () => {
        const nav = page.locator('#app-sidebar')
        await expect(nav.getByRole('link', { name: 'Home' }).locator('svg')).toBeVisible()
      })

      await test.step('APP-PAGES-SIDEBAR-GROUPS-003: a sourced group lists one entry per row, after the authored ones', async () => {
        await startServerWithSchema(sourcedGroupsApp, { adminBootstrap: ADMIN })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await executeQuery([
          "INSERT INTO products (name) VALUES ('anvil')",
          "INSERT INTO products (name) VALUES ('bolt')",
        ])
        await page.goto('/')
        const nav = page.locator('#app-sidebar')
        await expect(nav.getByRole('link', { name: 'anvil' })).toHaveAttribute(
          'href',
          '/products/anvil'
        )
        const labels = await nav.getByRole('link').allInnerTexts()
        expect(labels.map((label) => label.trim())).toEqual(['All products', 'anvil', 'bolt'])
      })

      await test.step('APP-PAGES-SIDEBAR-GROUPS-005: each group is its own named landmark', async () => {
        await expect(page.getByRole('navigation', { name: 'Products' })).toBeVisible()
      })

      await test.step('APP-PAGES-SIDEBAR-GROUPS-006: the current entry is marked server-side', async () => {
        // The products seeded above belong to an app this step replaces; a boot
        // refuses to drop a populated table the config no longer declares.
        await emptyAppTables(executeQuery)
        await startServerWithSchema(markedGroupsApp)
        await page.goto('/')
        const marked = page.locator('#app-sidebar')
        await expect(marked.getByRole('link', { name: 'Home' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        await page.goto('/tables/customers')
        await expect(marked.getByRole('link', { name: 'Tables' })).toHaveAttribute(
          'aria-current',
          'page'
        )
      })

      await test.step('APP-PAGES-SIDEBAR-GROUPS-007: a prefix entry survives a drill-in', async () => {
        await expect(
          page.locator('#app-sidebar').getByRole('link', { name: 'Tables' })
        ).toHaveAttribute('aria-current', 'page')
      })

      await test.step('APP-PAGES-SIDEBAR-GROUPS-008: a literal badge is server-rendered beside its label', async () => {
        await expect(
          page.locator('#app-sidebar').getByRole('link', { name: /Agents/ })
        ).toContainText('Beta')
      })

      await test.step('APP-PAGES-SIDEBAR-GROUPS-013: the parts carry the shadcn/ui names, the current entry on the accent', async () => {
        await expectSidebarAnatomy(page)
      })

      await test.step('APP-PAGES-SIDEBAR-GROUPS-004: an entry-less group is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'empty-sidebar-group-regression-app',
          pages: [
            {
              id: 'shell',
              name: 'shell',
              path: '/',
              meta: { lang: 'en-US', title: 'Shell', description: 'Shell' },
              components: [
                { type: 'sidebar', props: { id: 'app-sidebar' }, groups: [{ label: 'Orphan' }] },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/Orphan/)
      })

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-REGRESSION-2: a railing sidebar collapses below its breakpoint and comes back above it, without losing a name or a tab stop', async () => {
          // A SECOND regression sibling rather than steps folded into the one above.
          // Every reading here is geometry taken at TWO viewports on one boot, and the
          // existing fixture is a single-viewport navigation whose four steps never
          // needed a width at all; reshaping it to carry both would drag them through conditions
          // they do not have.
          await startServerWithSchema(railApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-SIDEBAR-RAIL-003: above the breakpoint the railing sidebar is the ordinary one', async () => {
          await page.setViewportSize(DESKTOP)
          await page.goto('/plain')
          await expect(page.getByTestId('nav').getByRole('link', { name: 'Tables' })).toBeVisible()
          const plainDesktop = await sidebarWidth(page)
          await page.goto('/tables')
          await expect(page.getByTestId('nav').getByRole('link', { name: 'Tables' })).toBeVisible()
          expect(Math.abs((await sidebarWidth(page)) - plainDesktop)).toBeLessThanOrEqual(1)
          expect(await paintedLabelWidth(page, 'row-tables', 'Tables')).toBeGreaterThan(20)
        })

        await test.step('APP-PAGES-SIDEBAR-RAIL-001: below it the sidebar becomes the rail, icons intact', async () => {
          await page.setViewportSize(LAPTOP)
          await expect(page.getByTestId('nav').getByRole('link', { name: 'Tables' })).toBeVisible()
          expect(Math.abs((await sidebarWidth(page)) - RAIL_WIDTH)).toBeLessThanOrEqual(1)
          await expect(page.getByTestId('row-tables').locator('svg')).toHaveCount(1)
        })

        await test.step('APP-PAGES-SIDEBAR-RAIL-002: the labels stop being painted and keep their names', async () => {
          expect(await paintedLabelWidth(page, 'row-tables', 'Tables')).toBeLessThan(2)
          expect(await paintedHeadingWidth(page, 'Data')).toBeLessThan(2)
          await expect(
            page.getByTestId('nav').getByRole('link', { name: 'Environment' })
          ).toHaveCount(1)
          await expect(page.getByTestId('row-tables')).toHaveAttribute('title', 'Tables')
        })

        await test.step('APP-PAGES-SIDEBAR-RAIL-004: the rail keeps its mark and its tab stops', async () => {
          await expect(page.getByTestId('row-tables')).toHaveAttribute('aria-current', 'page')
          await page.getByTestId('row-tables').focus()
          await expect(page.getByTestId('row-tables')).toBeFocused()
          await page.keyboard.press('Tab')
          await expect(page.getByTestId('row-files')).toBeFocused()
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-REGRESSION-3: a toggle parent opens its list and marks nothing, while the linking parent beside it still navigates', async () => {
          // A THIRD regression sibling rather than steps folded into the two above.
          // Both of those boot their own app — the first a group fixture with no
          // disclosures at all, the second a rail fixture read at two viewports —
          // and neither carries a parent without a destination.
          await startServerWithSchema(toggleApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-SIDEBAR-TOGGLE-001: the destination-less parent is one toggle, and opens in place', async () => {
          await page.goto('/')
          const nav = page.getByTestId('nav')
          const opened = page.url()
          const toggle = nav.getByRole('button', { name: 'Records', exact: true })
          await expect(nav.getByRole('link', { name: 'Records', exact: true })).toHaveCount(0)
          await expect(toggle).toHaveAttribute('aria-expanded', 'false')
          await toggle.click()
          await expect(nav.getByRole('link', { name: 'Customers' })).toBeVisible()
          expect(page.url()).toBe(opened)
        })

        await test.step('APP-PAGES-SIDEBAR-TOGGLE-003: the parent that declares a destination still navigates and marks', async () => {
          const nav = page.getByTestId('nav')
          await nav.getByRole('link', { name: 'Files', exact: true }).click()
          await expect(page).toHaveURL(/\/files$/)
          await expect(nav.getByRole('link', { name: 'Files', exact: true })).toHaveAttribute(
            'aria-current',
            'page'
          )
        })

        await test.step('APP-PAGES-SIDEBAR-TOGGLE-002: on a child page the child is marked and the toggle is not', async () => {
          await page.goto('/tables/customers')
          const nav = page.getByTestId('nav')
          await expect(nav.getByRole('link', { name: 'Customers' })).toHaveAttribute(
            'aria-current',
            'page'
          )
          await expect(page.getByTestId('row-records').locator('[aria-current]')).toHaveCount(0)
        })

        await test.step('APP-PAGES-SIDEBAR-TOGGLE-004: a row that is neither a link nor a control is refused at boot', async () => {
          await expect(
            startServerWithSchema({
              name: 'sidebar-dead-entry-regression-app',
              pages: [
                {
                  id: 'shell',
                  name: 'shell',
                  path: '/',
                  meta: { lang: 'en-US', title: 'Shell', description: 'Shell' },
                  components: [
                    {
                      type: 'sidebar',
                      props: { id: 'app-sidebar' },
                      groups: [
                        { label: 'Application', items: [{ label: 'Records', icon: 'table' }] },
                      ],
                    },
                  ],
                },
              ],
            })
          ).rejects.toThrow(/neither href nor children/)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-REGRESSION-4: a label-less group leads the navigation with no heading and no landmark, marks its entry current, and rails with the rest', async () => {
          // GIVEN: one boot carrying the label-less group, a page elsewhere in the
          // console, and the labelled control
          await startServerWithSchema(unlabelledApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-SIDEBAR-UNLABELLED-001: the entry leads, naming nothing', async () => {
          await page.goto('/')
          await expect(page.getByTestId('nav').getByRole('link', { name: 'Welcome' })).toHaveCount(
            1
          )
          expect(
            await precedesInDocument(page, '[data-testid="row-welcome"]', '[data-sidebar-group]')
          ).toBe(true)
          await expect(
            page.locator('[data-sidebar-group] [data-testid="row-welcome"]')
          ).toHaveCount(0)
          await expect(page.getByTestId('nav').getByRole('navigation')).toHaveCount(1)
          await expect(page.getByTestId('nav').getByRole('link')).toHaveCount(3)
        })

        await test.step('APP-PAGES-SIDEBAR-UNLABELLED-002: it is current here and not elsewhere', async () => {
          await expect(page.getByTestId('row-welcome')).toHaveAttribute('aria-current', 'page')
          await page.goto('/system/decisions')
          await expect(page.getByTestId('row-welcome')).not.toHaveAttribute('aria-current', 'page')
          await expect(
            page.getByTestId('nav').getByRole('link', { name: 'Decisions' })
          ).toHaveAttribute('aria-current', 'page')
        })

        await test.step('APP-PAGES-SIDEBAR-UNLABELLED-003: labelling it back restores both', async () => {
          await page.goto('/labelled')
          await expect(
            page.getByTestId('nav').getByRole('navigation', { name: 'Overview' })
          ).toHaveCount(1)
          await expect(page.getByTestId('nav').getByRole('navigation')).toHaveCount(2)
          await expect(
            page.locator('[data-sidebar-group] [data-testid="row-welcome"]')
          ).toHaveCount(1)
          await expect(page.getByTestId('nav').getByRole('link')).toHaveCount(3)
        })

        await test.step('APP-PAGES-SIDEBAR-UNLABELLED-004: it rails with the rest of the navigation', async () => {
          await startServerWithSchema({
            name: 'sidebar-unlabelled-rail-regression-app',
            pages: [
              {
                id: 'welcome',
                name: 'welcome',
                path: '/',
                meta: { lang: 'en-US', title: 'Welcome', description: 'A railing console home' },
                components: [
                  {
                    type: 'sidebar',
                    props: { id: 'app-sidebar', 'data-testid': 'nav' },
                    rail: { below: 'xl' },
                    groups: unlabelledGroups,
                  },
                ],
              },
            ],
          })
          await page.setViewportSize(LAPTOP)
          await page.goto('/')
          expect(Math.abs((await sidebarWidth(page)) - RAIL_WIDTH)).toBeLessThanOrEqual(1)
          expect(await paintedLabelWidth(page, 'row-welcome', 'Welcome')).toBeLessThan(2)
          await expect(page.getByTestId('nav').getByRole('link', { name: 'Welcome' })).toHaveCount(
            1
          )
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-REGRESSION-5: a reader opens a console whose sidebar group is bound to a filtered table, and meets only the rows the filter admits', async () => {
          // A FIFTH sibling, for the reason each of the four above gives: this is
          // the only fixture in the file that is AUTH-ENABLED and table-bound, and
          // none of the others carries a fetched group at all. Coverage is
          // collective across a file's `@regression` tests.
          await startServerWithSchema(
            {
              name: 'sidebar-group-query-app',
              auth: { strategies: [{ type: 'emailAndPassword' }] },
              tables: [
                {
                  name: 'projects',
                  fields: [
                    { name: 'name', type: 'single-line-text' },
                    { name: 'archived', type: 'checkbox' },
                  ],
                },
              ],
              pages: [
                {
                  id: '1',
                  name: 'home',
                  path: '/',
                  meta: { lang: 'en-US', title: 'Home', description: 'Home' },
                  components: [
                    {
                      type: 'sidebar',
                      props: { id: 'app-sidebar' },
                      groups: [
                        {
                          label: 'Projects',
                          source: {
                            endpoint: '/api/tables/projects/records',
                            rowsKey: 'records',
                            labelKey: 'name',
                            hrefTemplate: '/projects/{name}',
                            // The WIRE filter grammar, not the one a page binding
                            // writes: `dataSource.filter` in config is an ARRAY,
                            // while the records endpoint parses
                            // `?filter={"and":[…]}`. The array spelling JSON-parses,
                            // matches no `{ and? }` structure, and contributes no
                            // clause — an unfiltered group with nothing in the log.
                            query: {
                              filter:
                                '{"and":[{"field":"archived","operator":"equals","value":false}]}',
                            },
                          },
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true, adminBootstrap: ADMIN }
          )
          await executeQuery(`INSERT INTO projects (name, archived) VALUES ('Apollo', false)`)
          await executeQuery(`INSERT INTO projects (name, archived) VALUES ('Gemini', true)`)
          await signIn({ email: ADMIN.email, password: ADMIN.password })
        })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-009: a group source query reaches the fetch, so a filtered group renders filtered', async () => {
          await page.goto('/')
          const sidebar = page.locator('#app-sidebar')

          // The archived project is NOT in the group — the claim.
          await expect(sidebar.getByRole('link', { name: 'Apollo' })).toBeVisible()
          await expect(
            sidebar.getByRole('link', { name: 'Gemini' }),
            'the archived project is listed, so the group query never reached the fetch'
          ).toHaveCount(0)

          // AND the group is not empty for some unrelated reason: a binding that
          // fetched nothing at all satisfies the absence above and proves nothing.
          await expect(sidebar.getByRole('link', { name: 'Apollo' })).toHaveCount(1)
        })
      }

      {
        // A story starts on the page the test started on.
        await page.setViewportSize({ width: 1280, height: 720 })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-REGRESSION-6: a reader reads the sidebar badges by their type', async () => {
          await startServerWithSchema(markedGroupsApp, { freshDatabase: true })
          await createAuthenticatedAdmin({
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Sidebar Admin',
          })
        })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-010: the literal and the fetched badge are named', async () => {
          await page.goto('/')
          const nav = page.locator('#app-sidebar')
          await expect(nav.getByRole('link', { name: /Tables/ })).toContainText('1')
          await expect(nav.locator('[data-component-type="badge"]')).toHaveText(['1', 'Beta'])
        })
      }

      {
        await test.step('APP-PAGES-SIDEBAR-GROUPS-REGRESSION-7: a reader of a bilingual portal finds the translated entry marked in both languages', async () => {
          await startServerWithSchema(translatedHrefPortalApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-011: the translated entry is current in French and in English', async () => {
          const invoices = page.locator('#portal-sidebar').getByRole('link', { name: 'Factures' })
          await page.goto('/varendouce/factures')
          await expect(invoices).toHaveAttribute('aria-current', 'page')
          await page.goto('/en/varendouce/factures')
          await expect(invoices).toHaveAttribute('href', '/en/varendouce/factures')
          await expect(invoices).toHaveAttribute('aria-current', 'page')
        })
      }

      {
        // ── Story: APP-PAGES-SIDEBAR-PERSIST-REGRESSION (PERSIST-001, -002)
        await test.step('APP-PAGES-SIDEBAR-PERSIST-REGRESSION: a reader collapses the workspace navigation and finds it collapsed after a reload, and the author cannot ask it to forget — APP-PAGES-SIDEBAR-PERSIST-001: the collapse survives a reload, served from the cookie', async () => {
          await startServerWithSchema(collapsibleSidebarApp(), { freshDatabase: true })
          await page.goto('/inbox')
          await page.getByRole('button', { name: 'Collapse navigation' }).click()
          await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'collapsed')
          await page.reload()
          expect(await servedCollapsed(page)).toBe(true)
          await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'collapsed')
        })

        await test.step('APP-PAGES-SIDEBAR-PERSIST-002: a sidebar written with persist is refused at load', async () => {
          const configPath = await createTempConfigFile(
            JSON.stringify(collapsibleSidebarApp({ persist: 'none' })),
            'json'
          )
          const result = await captureCliCommand('validate', [configPath])
          expect(result.exitCode).toBe(1)
          expect(result.stderr).toContain('`persist` has been removed from `sidebar`')
        })
      }

      {
        // ── Story: APP-PAGES-SIDEBAR-COLLAPSE-REGRESSION (COLLAPSE-001..-007)
        await page.setViewportSize({ width: 1280, height: 800 })

        await test.step('APP-PAGES-SIDEBAR-COLLAPSE-REGRESSION: a reader folds the workspace navigation by trigger, shortcut and rail, on a floating sidebar placed right — APP-PAGES-SIDEBAR-COLLAPSE-004: no collapsing means no trigger', async () => {
          await startServerWithSchema(shellApp({ trigger: { label: 'Collapse navigation' } }), {
            freshDatabase: true,
          })
          await page.goto('/inbox')
          await expect(collapseTrigger(page)).toHaveCount(0)
        })

        await startServerWithSchema(
          shellApp({
            collapsible: 'icon',
            trigger: { label: 'Collapse navigation' },
            side: 'right',
            variant: 'floating',
            railHandle: true,
          })
        )
        await page.goto('/inbox')

        await test.step('APP-PAGES-SIDEBAR-COLLAPSE-005: the sidebar is on the right', async () => {
          const sidebar = await sidebarBox(page)
          expect(sidebar.x).toBeGreaterThan(640)
        })

        await test.step('APP-PAGES-SIDEBAR-COLLAPSE-006: the sidebar is floating', async () => {
          await expect(workspaceSidebar(page)).toHaveAttribute('data-variant', 'floating')
        })

        await test.step('APP-PAGES-SIDEBAR-COLLAPSE-001: the trigger folds it to icons', async () => {
          await collapseTrigger(page).click()
          await expect(workspaceSidebar(page)).toHaveAttribute('data-collapsible', 'icon')
          await expect(page.getByRole('link', { name: 'Projects' })).toBeVisible()
        })

        await test.step('APP-PAGES-SIDEBAR-COLLAPSE-003: the shortcut unfolds it', async () => {
          await page.keyboard.press('ControlOrMeta+b')
          await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'expanded')
        })

        await test.step('APP-PAGES-SIDEBAR-COLLAPSE-007: the rail folds it', async () => {
          await page.locator('#workspace-sidebar [data-sidebar="rail"]').click()
          await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'collapsed')
        })

        await test.step('APP-PAGES-SIDEBAR-COLLAPSE-002: an offcanvas sidebar leaves the page', async () => {
          await startServerWithSchema(
            shellApp({ collapsible: 'offcanvas', trigger: { label: 'Collapse navigation' } })
          )
          // The rail above left the fold in the state cookie, which this
          // sidebar would read back: start it expanded
          await page.context().clearCookies()
          await page.goto('/inbox')
          await collapseTrigger(page).click()
          await expect(page.getByRole('link', { name: 'Projects' })).not.toBeInViewport()
        })
      }

      {
        // ── Story: APP-PAGES-SIDEBAR-GROUPS-REGRESSION-8 (-012)
        await test.step('APP-PAGES-SIDEBAR-GROUPS-REGRESSION-8: a project lead starts a project from the action of the Projects group — APP-PAGES-SIDEBAR-GROUPS-012: the group action opens its page', async () => {
          await startServerWithSchema(projectsActionApp, { freshDatabase: true })
          await page.goto('/projects')
          await page
            .locator('#workspace-sidebar')
            .getByRole('link', { name: 'New project' })
            .click()
          await expect(page).toHaveURL('/projects/new')
        })
      }

      {
        // ── Story: APP-PAGES-SIDEBAR-GROUPS-REGRESSION-9 (-014 .. -017), collapsible groups
        await test.step('APP-PAGES-SIDEBAR-GROUPS-REGRESSION-9: an operator lands on Records and finds the failures open beside it while everything else is folded — APP-PAGES-SIDEBAR-GROUPS-014 + APP-PAGES-SIDEBAR-GROUPS-015', async () => {
          await startServerWithSchema(collapsibleGroupsApp, { freshDatabase: true })
          await createAuthenticatedAdmin({
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Sidebar Admin',
          })
          await executeQuery("INSERT INTO incidents (summary) VALUES ('Nightly export failed')")
          await page.goto('/records')
          const sidebar = page.locator('#workspace-sidebar')
          await expect(sidebar.getByRole('button', { name: 'Data' })).toHaveAttribute(
            'aria-expanded',
            'true'
          )
          await expect(sidebar.getByRole('button', { name: 'Developers' })).toHaveAttribute(
            'aria-expanded',
            'false'
          )
          const activity = sidebar.getByRole('button', { name: 'Activity' })
          await expect(activity).toHaveAttribute('aria-expanded', 'true')
          await activity.click()
          await expect(activity).toContainText('1')
        })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-016: with no failure left the count is not drawn and Activity starts shut', async () => {
          await executeQuery('DELETE FROM incidents')
          await page.goto('/records')
          const sidebar = page.locator('#workspace-sidebar')
          await expect(sidebar.getByRole('button', { name: 'Activity' })).toHaveAttribute(
            'aria-expanded',
            'false'
          )
        })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-017: a collapsible group with no label is refused at boot', async () => {
          await expect(
            startServerWithSchema({
              name: 'sidebar-collapsible-unlabelled-regression-app',
              pages: [
                {
                  id: 'home',
                  name: 'home',
                  path: '/',
                  meta: {
                    lang: 'en-US',
                    title: 'Home',
                    description: 'Unlabelled collapsible group',
                  },
                  components: [
                    {
                      type: 'sidebar',
                      groups: [{ collapsible: true, items: [{ label: 'Home', href: '/' }] }],
                    },
                  ],
                },
              ],
            })
          ).rejects.toThrow(/collapsible/)
        })
      }

      // ── Story: APP-PAGES-SIDEBAR-GROUPS-018 ──
      {
        // Page state outlives a story: start this one from the default viewport, media and routes.
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-018: in an app with a pink primary, resting entries keep the sidebar ink and only the current one is filled', async () => {
          await startServerWithSchema(brandedSidebarApp, { freshDatabase: true })
          await page.goto('/orders')
          const sidebar = page.locator('#shop-sidebar')
          const current = sidebar.getByRole('link', { name: 'Orders' })
          for (const name of ['Products', 'Customers']) {
            const resting = sidebar.getByRole('link', { name })
            await expectTokenBound(resting, 'color', SIDEBAR_FOREGROUND)
            await expectTokenNotBound(resting, 'color', APP_PRIMARY)
            await expectTokenNotBound(resting.locator('svg'), 'color', APP_PRIMARY)
            await expectTokenNotBound(resting, 'background-color', SIDEBAR_ACCENT)
          }
          await expectTokenBound(current, 'background-color', SIDEBAR_ACCENT)
        })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-025: an entry the browser un-marks goes back to the resting ink', async () => {
          await startServerWithSchema(brandedPortal(), {
            adminBootstrap: ADMIN,
            freshDatabase: true,
          })
          await signIn({ email: ADMIN.email, password: ADMIN.password })
          await executeQuery([
            "INSERT INTO projects (name, slug) VALUES ('Bridge retrofit', 'bridge-retrofit')",
            "INSERT INTO projects (name, slug) VALUES ('Harbour wall', 'harbour-wall')",
          ])
          await page.goto('/engineer/projects/harbour-wall')
          const nav = page.locator('#engineer-sidebar')
          await expect(nav.getByRole('link', { name: 'Harbour wall' })).toHaveAttribute(
            'aria-current',
            'page'
          )
          const overview = nav.getByRole('link', { name: 'Overview' })
          await expect(overview).not.toHaveAttribute('aria-current', 'page')
          await expect(overview).toHaveClass(/(^|\s)text-sidebar-foreground(\s|$)/)
          await expectTokenBound(overview, 'color', SIDEBAR_FOREGROUND)
          await expectTokenNotBound(overview, 'color', APP_PRIMARY)
          await expectTokenNotBound(overview, 'background-color', SIDEBAR_ACCENT)
        })
      }

      // ── Story: APP-PAGES-SIDEBAR-GROUPS-019 ──
      {
        await page.setViewportSize({ width: 1280, height: 720 })
        await page.emulateMedia({ colorScheme: null, media: null, reducedMotion: null })
        await page.unrouteAll({ behavior: 'ignoreErrors' })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-019: three badges on one endpoint show their own values from one read', async () => {
          await startServerWithSchema(sharedFeedBadgesApp, { freshDatabase: true })
          await executeQuery(SHARED_FEED_ROWS)
          await createAuthenticatedAdmin({
            email: 'admin@example.com',
            password: 'AdminPass123!',
            name: 'Sidebar Admin',
          })
          const feedReads: string[] = []
          page.on('request', (request) => {
            if (new URL(request.url()).pathname === SHARED_FEED_ENDPOINT)
              feedReads.push(request.url())
          })
          await page.goto('/')
          const nav = page.locator('#app-sidebar')
          await expect(nav.getByRole('link', { name: /Tables/ })).toContainText('2')
          await expect(nav.getByRole('link', { name: /Records/ })).toContainText('5')
          await expect(nav.getByRole('link', { name: /Trash/ })).toContainText('4')
          // A quiet window rather than networkidle: a late reader (a lazily mounted
          // island, ~400 ms after load) is what this count exists to catch.
          await page.waitForTimeout(1500)
          expect(feedReads).toHaveLength(1)
        })
      }

      await test.step('APP-PAGES-SIDEBAR-GROUPS-020: a fetched entry on its own page is current and takes the mark from a shorter authored prefix entry', async () => {
        await startServerWithSchema(fetchedProjectsApp(), {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await executeQuery([
          "INSERT INTO projects (name, slug) VALUES ('Bridge retrofit', 'bridge-retrofit')",
          "INSERT INTO projects (name, slug) VALUES ('Harbour wall', 'harbour-wall')",
        ])
        await page.goto('/engineer/projects/harbour-wall')
        const nav = page.locator('#engineer-sidebar')
        await expect(nav.getByRole('link', { name: 'Harbour wall' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        await expect(nav.getByRole('link', { name: 'Overview' })).not.toHaveAttribute(
          'aria-current',
          'page'
        )
        await expect(nav.locator('[aria-current="page"]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-SIDEBAR-GROUPS-021: a prefix source keeps its entry marked below it, never on a sibling address', async () => {
        await startServerWithSchema(fetchedProjectsApp('prefix'), {
          adminBootstrap: ADMIN,
          freshDatabase: true,
        })
        await signIn({ email: ADMIN.email, password: ADMIN.password })
        await executeQuery([
          "INSERT INTO projects (name, slug) VALUES ('Harbour wall', 'harbour-wall')",
        ])
        await page.goto('/engineer/projects/harbour-wall/drawings')
        const nav = page.locator('#engineer-sidebar')
        await expect(nav.getByRole('link', { name: 'Harbour wall' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        await page.goto('/engineer/projects/harbour-wall-archive')
        await expect(nav.getByRole('link', { name: 'Harbour wall' })).toBeVisible()
        await expect(nav.getByRole('link', { name: 'Harbour wall' })).not.toHaveAttribute(
          'aria-current',
          'page'
        )
      })

      {
        // ── Story: fetched entries narrowed to the reader (-022 .. -024)
        const asked: string[] = []
        page.on('request', (request) => {
          if (request.url().includes('/api/tables/')) asked.push(decodeURIComponent(request.url()))
        })
        const myApps = page.getByRole('navigation', { name: 'My apps' })
        let inesId = ''

        await test.step("APP-PAGES-SIDEBAR-GROUPS-024: an anonymous reader is sent no reference and lists nobody's rows", async () => {
          ;({ inesId } = await seedReaderScopedConsole(
            { page, startServerWithSchema, executeQuery, signUp, signIn },
            { freshDatabase: true }
          ))
          expect((await page.goto('/'))?.status()).toBe(200)
          await expect(
            page.locator('#app-sidebar').getByRole('link', { name: 'Recent' })
          ).toBeVisible()
          await expect(myApps.getByRole('link', { name: 'Harbor console' })).toHaveCount(0)
          await expect(myApps.getByRole('link', { name: 'Bob storefront' })).toHaveCount(0)
          expect(await (await page.request.get('/')).text()).not.toContain('$currentUser')
        })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-022: a group source query naming $currentUser.id lists each reader their own rows', async () => {
          await signIn({ email: READER_ADMIN.email, password: READER_ADMIN.password })
          await page.goto('/')
          await expect(myApps.getByRole('link', { name: 'Harbor console' })).toBeVisible()
          await expect(myApps.getByRole('link', { name: 'Bob storefront' })).toHaveCount(0)
          const html = await (await page.request.get('/')).text()
          expect(html).toContain(inesId)
          expect(html).not.toContain('$currentUser')
          await page.context().clearCookies()
          await signIn({ email: READER_MEMBER.email, password: READER_MEMBER.password })
          await page.goto('/')
          await expect(myApps.getByRole('link', { name: 'Bob storefront' })).toBeVisible()
          await expect(myApps.getByRole('link', { name: 'Harbor console' })).toHaveCount(0)
        })

        await test.step('APP-PAGES-SIDEBAR-GROUPS-023: an entry source and a childrenSource naming $currentUser.id are resolved the same way', async () => {
          const sidebar = page.locator('#app-sidebar')
          await sidebar.getByRole('button', { name: 'Expand Recent' }).click()
          await sidebar.getByRole('button', { name: 'Expand Studio' }).click()
          await expect(sidebar.getByRole('link', { name: 'Bob storefront' })).toHaveCount(3)
          await expect(sidebar.getByRole('link', { name: 'Harbor console' })).toHaveCount(0)
          expect(asked.length).toBeGreaterThan(0)
          expect(asked.filter((url) => url.includes('$currentUser'))).toEqual([])
        })
      }

      await test.step('APP-PAGES-SIDEBAR-GROUPS-026: a group over GET /api/tables, a bare array, lists the tables its reader may read', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(allTablesApp, { freshDatabase: true })
        await createAuthenticatedMember({ email: 'nadia.okafor@example.com' })
        await page.goto('/')
        const nav = page.locator('#app-sidebar')
        await expect(nav.getByRole('link', { name: 'companies' })).toHaveAttribute(
          'href',
          '/companies'
        )
        await expect(nav.getByRole('link', { name: 'deals' })).toHaveAttribute('href', '/deals')
        await expect(nav.getByRole('link', { name: 'payroll' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-SIDEBAR-GROUPS-027: only the longest matching entry is current, a sub-entry taking the mark from its prefix parent', async () => {
        await startServerWithSchema(staffHandbookApp, { freshDatabase: true })
        const nav = page.locator('#handbook-sidebar')
        const currentLabels = (): Promise<readonly string[]> =>
          nav
            .locator('a[aria-current="page"]')
            .evaluateAll((nodes) => nodes.map((node) => (node.textContent ?? '').trim()))
        await page.goto('/handbook/onboarding')
        await expect(nav.getByRole('link', { name: 'Onboarding' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        expect(await currentLabels()).toEqual(['Onboarding'])
        await page.goto('/handbook/expenses')
        await expect(nav.getByRole('link', { name: 'Handbook' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        expect(await currentLabels()).toEqual(['Handbook'])
        await page.goto('/handbook')
        await expect(nav.getByRole('link', { name: 'Handbook' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        await page.evaluate((target) => {
          window.history.pushState({}, '', target)
          document.dispatchEvent(
            new CustomEvent('sovrium:navigated', { detail: { path: window.location.pathname } })
          )
        }, '/handbook/onboarding')
        await expect(nav.getByRole('link', { name: 'Onboarding' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        await expect(nav.getByRole('link', { name: 'Handbook' })).not.toHaveAttribute(
          'aria-current',
          'page'
        )
        await page.goto('/policies/leave')
        await expect(nav.getByRole('link', { name: 'Leave' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        expect(await currentLabels()).toEqual(['Leave'])
        await expect(page.getByRole('button', { name: 'Collapse Policies' })).toHaveAttribute(
          'aria-expanded',
          'true'
        )
      })
    }
  )

  /**
   * `SidebarGroupSource` accepts `query` and sends it.
   *
   * The schema spreads `SystemSourceSchema.fields`, so `query` decodes, and the
   * schema's own doc names it as a supported capability in as many words:
   * reusing the system source is what lets a data-driven sidebar speak the
   * binding a `table` already speaks — *"including `param` (a group listing
   * whichever collection the route names) and `query` (a statically filtered
   * group)."*
   *
   * A filter that was not applied would leave nothing to notice: the config validates and the group
   * renders.
   *
   * Asserted on the ROWS rather than on the request, because a query that
   * reached the fetch and was ignored by the server would satisfy a
   * request-shape assertion and still be broken for the author.
   */
  test(
    'APP-PAGES-SIDEBAR-GROUPS-009: a group source query reaches the fetch, so a filtered group renders filtered',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signIn }) => {
      // GIVEN: a sidebar group bound to a table and filtered to one of its rows
      await startServerWithSchema(
        {
          name: 'sidebar-group-query-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              name: 'projects',
              fields: [
                { name: 'name', type: 'single-line-text' },
                { name: 'archived', type: 'checkbox' },
              ],
            },
          ],
          pages: [
            {
              id: '1',
              name: 'home',
              path: '/',
              meta: { lang: 'en-US', title: 'Home', description: 'Home' },
              components: [
                {
                  type: 'sidebar',
                  props: { id: 'app-sidebar' },
                  groups: [
                    {
                      label: 'Projects',
                      source: {
                        endpoint: '/api/tables/projects/records',
                        rowsKey: 'records',
                        labelKey: 'name',
                        hrefTemplate: '/projects/{name}',
                        // The WIRE filter grammar, which is not the one a
                        // page binding writes. `dataSource.filter` in config is
                        // an ARRAY of `{ field, operator, value }`; the records
                        // endpoint parses `?filter={"and":[…]}`. The config spelling
                        // would JSON-parse into a bare array, match no `{ and? }` structure and contribute no clause, so the group would come back
                        // unfiltered; this literal is the wire one.
                        query: {
                          filter:
                            '{"and":[{"field":"archived","operator":"equals","value":false}]}',
                        },
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
        { adminBootstrap: ADMIN }
      )
      await executeQuery(`INSERT INTO projects (name, archived) VALUES ('Apollo', false)`)
      await executeQuery(`INSERT INTO projects (name, archived) VALUES ('Gemini', true)`)
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the page loads and the fetched group renders
      await page.goto('/')
      const sidebar = page.locator('#app-sidebar')
      await expect(sidebar.getByRole('link', { name: 'Apollo' })).toBeVisible()

      // THEN: the archived project is NOT in the group. The query reached the fetch and was
      // applied.
      await expect(
        sidebar.getByRole('link', { name: 'Gemini' }),
        'the archived project is listed, so the group query never reached the fetch'
      ).toHaveCount(0)

      // AND: the group is not empty for some unrelated reason — a binding that
      // fetched nothing at all would satisfy the assertion above and prove
      // nothing about the query
      await expect(sidebar.getByRole('link', { name: 'Apollo' })).toHaveCount(1)
    }
  )

  /**
   * ============================================================================
   * The icon rail: `sidebar.rail` (APP-PAGES-SIDEBAR-RAIL-001 … -004)
   * ============================================================================
   *
   * A sidebar wide enough to read costs a laptop a quarter of its width, and the
   * surface beside it is usually the one the reader came for. `rail: { below: … }`
   * keeps the navigation present and reachable at that width while giving the
   * column back.
   *
   * The key carries THREE consequences that an author cannot get separately (a fixed narrow width,
   * labels and group headings no longer painted, icons centred), so they are pinned together rather
   * than one flag at a time.
   *
   * Every reading here is GEOMETRY, and every geometric reading has a null result
   * that a broken feature and an empty sidebar produce alike. Each spec therefore
   * carries its own control on the SAME boot — a second sidebar identical but for
   * the key, or the same sidebar at a second viewport — so a number is a
   * difference between two live navigations rather than a hope.
   */

  /** The rail's width, in CSS pixels. Not an author's choice: it is the one the design system draws. */
  const RAIL_WIDTH = 56

  /** A viewport BELOW the `xl` breakpoint the fixture names — the laptop the rail exists for. */
  const LAPTOP = { width: 1024, height: 900 }

  /** A viewport AT the `xl` breakpoint — where the full sidebar must come back. */
  const DESKTOP = { width: 1440, height: 900 }

  const railGroups = [
    {
      label: 'Data',
      items: [
        {
          label: 'Tables',
          href: '/tables',
          icon: 'table',
          props: { 'data-testid': 'row-tables' },
        },
        {
          label: 'Files',
          href: '/files',
          icon: 'folder',
          props: { 'data-testid': 'row-files' },
        },
      ],
    },
    {
      label: 'Developers',
      items: [
        {
          label: 'Environment',
          href: '/env',
          icon: 'settings',
          props: { 'data-testid': 'row-env' },
        },
      ],
    },
  ] as const

  /**
   * Two pages carrying the SAME navigation, differing only in the `rail` key —
   * which is what makes the control a control. The railed one is served at
   * `/tables` so that one of its own entries is the current page, which -004
   * needs and no other shape provides.
   */
  const railApp = {
    name: 'sidebar-rail-app',
    pages: [
      {
        id: 'railed',
        name: 'railed',
        path: '/tables',
        meta: { lang: 'en-US', title: 'Tables', description: 'A railing sidebar' },
        components: [
          {
            type: 'sidebar',
            props: { id: 'app-sidebar', 'data-testid': 'nav' },
            rail: { below: 'xl' },
            groups: railGroups,
          },
        ],
      },
      {
        id: 'plain',
        name: 'plain',
        path: '/plain',
        meta: { lang: 'en-US', title: 'Plain', description: 'The same sidebar, declaring no rail' },
        components: [
          {
            type: 'sidebar',
            props: { id: 'app-sidebar', 'data-testid': 'nav' },
            groups: railGroups,
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-SIDEBAR-RAIL-001: below the named breakpoint the sidebar is a fixed-width icon rail, and every entry still draws its icon',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: two identical navigations, one of them declaring `rail: { below: xl }`
      await startServerWithSchema(railApp)
      await page.setViewportSize(LAPTOP)

      // WHEN: the reader opens the page whose sidebar declares NO rail — the control
      await page.goto('/plain')
      await expect(page.getByTestId('nav').getByRole('link', { name: 'Tables' })).toBeVisible()
      const plainWidth = await sidebarWidth(page)

      // THEN (control): it is nowhere near a rail at this width. Without this
      // reading the subject below would also be satisfied by a sidebar that is
      // narrow for some reason of its own, and by a page that never rendered a
      // sidebar at all.
      expect(plainWidth, 'the control sidebar was already rail-width').toBeGreaterThan(
        RAIL_WIDTH * 2
      )

      // WHEN: the reader opens the page whose sidebar declares the rail, at the
      // same viewport
      await page.goto('/tables')
      await expect(page.getByTestId('nav').getByRole('link', { name: 'Tables' })).toBeVisible()

      // THEN: the sidebar is the rail, and the width is the design system's rather
      // than anything the config named
      expect(Math.abs((await sidebarWidth(page)) - RAIL_WIDTH)).toBeLessThanOrEqual(1)

      // AND: the rail is still a navigation a reader can aim at — every declared
      // icon is drawn, inside that width. A 56px column of nothing would satisfy
      // the width reading above on its own.
      for (const row of ['row-tables', 'row-files', 'row-env']) {
        const icon = page.getByTestId(row).locator('svg')
        await expect(icon).toHaveCount(1)
        const iconBox = await icon.boundingBox()
        expect(iconBox, `the ${row} icon is not drawn`).not.toBeNull()
        expect(iconBox!.width).toBeGreaterThan(8)
        expect(iconBox!.width).toBeLessThanOrEqual(RAIL_WIDTH)
      }
    }
  )

  test(
    'APP-PAGES-SIDEBAR-RAIL-002: in the rail the labels and group headings stop being painted, and every entry keeps its accessible name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the railing sidebar, first at a width where the rail does NOT apply
      await startServerWithSchema(railApp)
      await page.setViewportSize(DESKTOP)
      await page.goto('/tables')
      await expect(page.getByTestId('nav').getByRole('link', { name: 'Tables' })).toBeVisible()

      // THEN (control): the same elements this test will read as unpainted are
      // painted here, on the same boot and the same markup. This is what makes the
      // measurement channel trustworthy — a helper that can only ever return 0
      // would "pass" the subject below while reading nothing.
      expect(
        await paintedLabelWidth(page, 'row-tables', 'Tables'),
        'the label was already unpainted above the breakpoint'
      ).toBeGreaterThan(20)
      expect(await paintedHeadingWidth(page, 'Developers')).toBeGreaterThan(20)

      // WHEN: the reader narrows to a width below the breakpoint
      await page.setViewportSize(LAPTOP)
      await expect(page.getByTestId('nav').getByRole('link', { name: 'Tables' })).toBeVisible()

      // THEN: neither the entry labels nor the group headings are painted
      expect(await paintedLabelWidth(page, 'row-tables', 'Tables')).toBeLessThan(2)
      expect(await paintedLabelWidth(page, 'row-env', 'Environment')).toBeLessThan(2)
      expect(await paintedHeadingWidth(page, 'Data')).toBeLessThan(2)
      expect(await paintedHeadingWidth(page, 'Developers')).toBeLessThan(2)

      // AND: every entry still resolves BY NAME. This is the half that separates a
      // rail from a sidebar whose labels were deleted: an entry whose accessible
      // name changed with the viewport is a link that a deep link, a runbook and
      // an assertion can each reach at one width and not at another, while the
      // page looks correct in both. `toBeVisible()` is deliberately NOT the oracle
      // here — visually-hidden text is visible to it, so it would pass either way.
      const nav = page.getByTestId('nav')
      await expect(nav.getByRole('link', { name: 'Tables' })).toHaveCount(1)
      await expect(nav.getByRole('link', { name: 'Files' })).toHaveCount(1)
      await expect(nav.getByRole('link', { name: 'Environment' })).toHaveCount(1)

      // AND: a pointer reader can still name a row without following it
      await expect(page.getByTestId('row-tables')).toHaveAttribute('title', 'Tables')
      await expect(page.getByTestId('row-env')).toHaveAttribute('title', 'Environment')
    }
  )

  test(
    'APP-PAGES-SIDEBAR-RAIL-003: at the breakpoint the full sidebar returns, and a sidebar declaring no rail never collapses',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the two navigations again — this is the control for the whole
      // feature: the other three would pass if every sidebar were simply narrowed, and this one
      // would not.
      await startServerWithSchema(railApp)
      await page.setViewportSize(DESKTOP)

      // WHEN: both pages are read at and above the breakpoint
      await page.goto('/plain')
      await expect(page.getByTestId('nav').getByRole('link', { name: 'Tables' })).toBeVisible()
      const plainDesktop = await sidebarWidth(page)

      await page.goto('/tables')
      await expect(page.getByTestId('nav').getByRole('link', { name: 'Tables' })).toBeVisible()
      const railedDesktop = await sidebarWidth(page)

      // THEN: the railing sidebar is indistinguishable from the one that declares
      // no rail — same box, labels painted
      expect(Math.abs(railedDesktop - plainDesktop)).toBeLessThanOrEqual(1)
      expect(await paintedLabelWidth(page, 'row-tables', 'Tables')).toBeGreaterThan(20)
      expect(await paintedHeadingWidth(page, 'Data')).toBeGreaterThan(20)

      // WHEN: the reader narrows the page that declares NO rail
      await page.goto('/plain')
      await page.setViewportSize(LAPTOP)
      await expect(page.getByTestId('nav').getByRole('link', { name: 'Tables' })).toBeVisible()

      // THEN: omitting the key keeps the full sidebar at every width — the labels are still painted
      // and the sidebar has not become a rail
      expect(await paintedLabelWidth(page, 'row-tables', 'Tables')).toBeGreaterThan(20)
      expect(await sidebarWidth(page)).toBeGreaterThan(RAIL_WIDTH * 2)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-RAIL-004: the rail keeps its keyboard order and its current-entry mark',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the railing sidebar, served AT one of its own entries, below the
      // breakpoint
      await startServerWithSchema(railApp)
      await page.setViewportSize(LAPTOP)
      await page.goto('/tables')
      await expect(page.getByTestId('nav').getByRole('link', { name: 'Tables' })).toBeVisible()

      // THEN (precondition): the sidebar really did collapse. Asserted before
      // anything else, because every reading below this line is ALREADY true of
      // an ordinary sidebar — a tab order that survived a collapse which never
      // happened is the null result this whole test would otherwise mistake for
      // coverage.
      expect(
        Math.abs((await sidebarWidth(page)) - RAIL_WIDTH),
        'the sidebar never became a rail, so there is no collapse to survive'
      ).toBeLessThanOrEqual(1)

      // AND: the entry for the page being read is still the marked one. A
      // navigation that answers "where am I" with a colour alone has stopped
      // answering it for half its readers, and a rail has less colour to spare
      // than a sidebar does.
      await expect(page.getByTestId('row-tables')).toHaveAttribute('aria-current', 'page')
      await expect(page.getByTestId('row-files')).not.toHaveAttribute('aria-current', 'page')

      // WHEN: the reader puts focus on the first row and tabs onward
      //
      // Focused explicitly rather than tabbed into from the document, which
      // would couple this spec to whatever the page's first focusable happens
      // to be — a question about the page, not about the rail. `focus()` is
      // still a real reading: it does nothing at all on an element removed from
      // the layout, so a rail that HID its rows rather than narrowing them
      // fails on the very next line.
      await page.getByTestId('row-tables').focus()
      await expect(page.getByTestId('row-tables')).toBeFocused()

      // THEN: the rows take focus in their declared order, and every one of them
      // is reachable — a row that is not painted must still be a tab stop, or the
      // rail has hidden the navigation rather than narrowed it
      await page.keyboard.press('Tab')
      await expect(page.getByTestId('row-files')).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(page.getByTestId('row-env')).toBeFocused()

      // AND: pressing Enter on the focused row follows it, so the rail is a
      // navigation and not a strip of decorations
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(/\/env$/)
    }
  )

  /**
   * ============================================================================
   * The toggle parent: an entry with children and no `href`
   * (APP-PAGES-SIDEBAR-TOGGLE-001 … -004)
   * ============================================================================
   *
   * A parent that is not itself a page has no destination to give. Inventing one would leave the
   * row with TWO controls and two states: a link taking the current-page fill whenever the reader
   * is anywhere inside the section, and a 16px chevron beside it that opens the list.
   *
   * Omitting `href` makes the WHOLE row the toggle: one button carrying the icon,
   * the label and the chevron, hover treatment only, and never the current page.
   *
   * `-003` and `-004` are the controls — `-003` because a parent that declares a destination must
   * navigate, and `-004` because the rule is held when the config is decoded.
   */

  /**
   * Two parents side by side, differing ONLY in whether they declare a
   * destination. That pairing is what makes every reading below a difference
   * between two live rows rather than a hope: an assertion that Records is not a
   * link would also hold on a sidebar that rendered no links at all, and Files
   * standing beside it rules that out on the same boot.
   */
  const toggleGroups = [
    {
      label: 'Application',
      items: [
        {
          label: 'Records',
          icon: 'table',
          props: { 'data-testid': 'row-records' },
          childrenProps: { 'data-testid': 'records-list' },
          children: [
            { label: 'Customers', href: '/tables/customers' },
            { label: 'Orders', href: '/tables/orders' },
          ],
        },
        {
          label: 'Files',
          href: '/files',
          icon: 'folder',
          props: { 'data-testid': 'row-files' },
          children: [{ label: 'Uploads', href: '/files/uploads' }],
        },
      ],
    },
  ] as const

  const toggleSidebar = {
    type: 'sidebar',
    props: { id: 'app-sidebar', 'data-testid': 'nav' },
    groups: toggleGroups,
  } as const

  /**
   * Three real pages carrying that one navigation: the shell, a CHILD of the
   * toggle parent (which `-002` needs, and which nothing else provides), and the
   * linking parent`s own destination.
   */
  const toggleApp = {
    name: 'sidebar-toggle-parent-app',
    pages: [
      {
        id: 'shell',
        name: 'shell',
        path: '/',
        meta: { lang: 'en-US', title: 'Shell', description: 'A sidebar with a toggle parent' },
        components: [toggleSidebar],
      },
      {
        id: 'customers',
        name: 'customers',
        path: '/tables/customers',
        meta: { lang: 'en-US', title: 'Customers', description: 'A child of the toggle parent' },
        components: [toggleSidebar],
      },
      {
        id: 'files',
        name: 'files',
        path: '/files',
        meta: { lang: 'en-US', title: 'Files', description: 'The linking parent destination' },
        components: [toggleSidebar],
      },
    ],
  } as const

  test(
    'APP-PAGES-SIDEBAR-TOGGLE-001: an entry with children and no href is one toggle button that opens its list without leaving the page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sidebar whose Records parent declares no destination, beside a
      // Files parent that does
      await startServerWithSchema(toggleApp)

      // WHEN: the reader opens the shell
      await page.goto('/')
      const nav = page.getByTestId('nav')
      const opened = page.url()
      const toggle = nav.getByRole('button', { name: 'Records', exact: true })

      await test.step('the destination-less parent is one button, beside a parent that is still a link', async () => {
        // THEN: Records is a BUTTON named by its own label, and not a link. The
        // name is matched exactly, because the chevron of a linking parent is named "Expand
        // Records" and a substring match would accept it.
        await expect(toggle).toBeVisible()
        await expect(nav.getByRole('link', { name: 'Records', exact: true })).toHaveCount(0)

        // AND (control): the parent that DOES declare a destination is still a
        // link on the same boot, so "Records is not a link" is a difference
        // between two rows rather than a sidebar that rendered nothing
        await expect(nav.getByRole('link', { name: 'Files', exact: true })).toHaveCount(1)

        // AND: the row is one control, not two — there is no second button
        // governing the same list beside it
        await expect(nav.getByRole('button', { name: /Records/ })).toHaveCount(1)

        // AND: its list is shut, and says so
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await expect(nav.getByRole('link', { name: 'Customers' })).toHaveCount(0)
      })

      await test.step('clicking the row opens its list, and goes nowhere', async () => {
        // WHEN: the reader clicks the row
        await toggle.click()

        // THEN: the list opens
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
        await expect(nav.getByRole('link', { name: 'Customers' })).toBeVisible()
        await expect(nav.getByRole('link', { name: 'Orders' })).toBeVisible()

        // AND: the reader has not gone anywhere. This is the whole point of the shape: the row
        // opens its list and goes nowhere.
        expect(page.url()).toBe(opened)
      })

      await test.step('clicking it again shuts the list, and still goes nowhere', async () => {
        // WHEN: the reader clicks it again
        await toggle.click()

        // THEN: the list shuts, and the reader has still not gone anywhere
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await expect(nav.getByRole('link', { name: 'Customers' })).toHaveCount(0)
        expect(page.url()).toBe(opened)
      })
    }
  )

  test(
    'APP-PAGES-SIDEBAR-TOGGLE-002: a toggle parent is never the current page, even while the reader is on one of its children',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same navigation
      await startServerWithSchema(toggleApp)

      // WHEN: the reader is on a CHILD of the toggle parent — the one moment a parent whose
      // destination prefixes the child path would be marked
      await page.goto('/tables/customers')
      const nav = page.getByTestId('nav')

      await test.step('the child the reader is on carries the mark', async () => {
        // THEN (control): the marking pass ran and reached this list — the child
        // carries the mark. Without this reading, a navigation that had stopped
        // marking anything at all would satisfy the assertion below.
        await expect(nav.getByRole('link', { name: 'Customers' })).toHaveAttribute(
          'aria-current',
          'page'
        )
      })

      await test.step('and nothing in the toggle row carries it', async () => {
        // AND: the toggle carries no mark of any value. `aria-current` says "this
        // is the page you are on", and a row that is not a page can never be one.
        await expect(nav.getByRole('button', { name: 'Records', exact: true })).not.toHaveAttribute(
          'aria-current',
          /.*/
        )

        // AND: nothing else in the row carries it either — the mark must be gone
        // from the row, not moved onto a wrapper the reader cannot see
        await expect(page.getByTestId('row-records').locator('[aria-current]')).toHaveCount(0)
      })
    }
  )

  test(
    'APP-PAGES-SIDEBAR-TOGGLE-003: a parent that declares an href still navigates, with its chevron beside it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same navigation, whose Files parent declares a destination
      await startServerWithSchema(toggleApp)
      await page.goto('/')
      const nav = page.getByTestId('nav')

      // WHEN: the reader opens the chevron beside it
      await nav.getByRole('button', { name: 'Expand Files' }).click()

      // THEN: the list opens and the reader stays where they are
      await expect(nav.getByRole('link', { name: 'Uploads' })).toBeVisible()
      await expect(page).toHaveURL(/\/$/)

      // WHEN: the reader clicks the label itself
      await nav.getByRole('link', { name: 'Files', exact: true }).click()

      // THEN: it navigates, and marks itself current on arrival. This is the
      // control for the whole family: it is what stops the other three being
      // greened by a change that turned every parent into a toggle.
      await expect(page).toHaveURL(/\/files$/)
      await expect(nav.getByRole('link', { name: 'Files', exact: true })).toHaveAttribute(
        'aria-current',
        'page'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-TOGGLE-004: an entry with neither an href nor children is refused at boot, naming the entry',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a row that is neither a link nor a control — rendered,
      // unclickable, and legal in every remaining field, so the decoder cannot
      // catch it on its own
      const boot = startServerWithSchema({
        name: 'sidebar-dead-entry-app',
        pages: [
          {
            id: 'shell',
            name: 'shell',
            path: '/',
            meta: { lang: 'en-US', title: 'Shell', description: 'Shell' },
            components: [
              {
                type: 'sidebar',
                props: { id: 'app-sidebar' },
                groups: [{ label: 'Application', items: [{ label: 'Records', icon: 'table' }] }],
              },
            ],
          },
        ],
      })

      // THEN: the app refuses to start, names the entry, and says which of the
      // two things it is missing
      await expect(boot).rejects.toThrow(/Records/)
      await expect(boot).rejects.toThrow(/neither href nor children/)
    }
  )

  /**
   * ============================================================================
   * The label-less group (APP-PAGES-SIDEBAR-UNLABELLED-001 … -004)
   * ============================================================================
   *
   * A console's landing page is not a section of the navigation; it is the way
   * back out of every section. `SidebarGroupSchema.label` is optional, so a one-row group can be
   * unlabelled — and the two ways around it are worse:
   *
   *   - groups render BEFORE authored children (`structural-components.tsx`), so
   *     an authored `link` child lands under every group, never above the first;
   *   - a hand-rolled anchor gets none of the shared treatment — the fill from
   *     `computeSidebarEntryClasses`, the client mark from `SidebarCurrentIsland`
   *     over `a[data-sidebar-entry]`, and the rail's row rules, which are
   *     DESCENDANT rules on `data-sidebar-root`.
   *
   * A group omitting `label` contributes neither a heading nor a landmark: its entries render
   * straight into the navigation root, above the first labelled group. The `aria-label=""` hazard
   * cannot arise here: the renderer computes an accessible name only where it emits a `nav`
   * (`run.landmark ?? first?.label ?? ''`), and this shape emits none.
   *
   * -001 asserts DOM ORDER rather than geometry, deliberately. "Above the first
   * heading" read as a y-coordinate has a null result an empty sidebar produces
   * too; `compareDocumentPosition` is exact, needs no control, and survives a
   * restyle. -003 is the control for the whole block: it boots the SAME
   * navigation with the first group LABELLED, so every absence -001 measures is
   * a difference between two pages rather than a sidebar that rendered nothing.
   */

  /** The entry the label-less group exists to carry, shared with the control. */
  const WELCOME_ROW = {
    label: 'Welcome',
    href: '/',
    icon: 'home',
    activeMatch: 'exact',
    props: { 'data-testid': 'row-welcome' },
  } as const

  const SYSTEM_GROUP = {
    label: 'System',
    items: [
      { label: 'Decisions', href: '/system/decisions', icon: 'file-text' },
      {
        label: 'Changelog',
        href: '/system/changelog',
        icon: 'history',
        props: { 'data-testid': 'row-changelog' },
      },
    ],
  } as const

  /** The shape under test: a leading group that states no category name. */
  const unlabelledGroups = [{ items: [WELCOME_ROW] }, SYSTEM_GROUP] as const

  /**
   * The control: the SAME three entries in the same order, with the leading
   * group LABELLED. It is what "contributes neither a heading nor a landmark"
   * is measured against — two landmarks and two group wrappers here, one of
   * each on the page above.
   */
  const labelledGroups = [{ label: 'Overview', items: [WELCOME_ROW] }, SYSTEM_GROUP] as const

  /**
   * Three pages on ONE boot: the home page itself (where the leading entry is
   * current), a page elsewhere in the console (where it is not), and the
   * labelled control.
   */
  const unlabelledApp = {
    name: 'sidebar-unlabelled-app',
    pages: [
      {
        id: 'welcome',
        name: 'welcome',
        path: '/',
        meta: { lang: 'en-US', title: 'Welcome', description: 'The console home' },
        components: [
          {
            type: 'sidebar',
            props: { id: 'app-sidebar', 'data-testid': 'nav' },
            groups: unlabelledGroups,
          },
        ],
      },
      {
        id: 'decisions',
        name: 'decisions',
        path: '/system/decisions',
        meta: { lang: 'en-US', title: 'Decisions', description: 'Elsewhere in the console' },
        components: [
          {
            type: 'sidebar',
            props: { id: 'app-sidebar', 'data-testid': 'nav' },
            groups: unlabelledGroups,
          },
        ],
      },
      {
        id: 'labelled',
        name: 'labelled',
        path: '/labelled',
        meta: {
          lang: 'en-US',
          title: 'Labelled',
          description: 'The same navigation, with its leading group named',
        },
        components: [
          {
            type: 'sidebar',
            props: { id: 'app-sidebar', 'data-testid': 'nav' },
            groups: labelledGroups,
          },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-SIDEBAR-UNLABELLED-001: a group with no label renders its entries above the first heading, contributing neither a heading nor a landmark',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sidebar whose leading group states no category name
      await startServerWithSchema(unlabelledApp)

      // WHEN: the console home is served
      await page.goto('/')

      // THEN: its entry is an ordinary link, with its own label and icon
      const nav = page.getByTestId('nav')
      await expect(nav.getByRole('link', { name: 'Welcome' })).toHaveCount(1)
      await expect(page.getByTestId('row-welcome').locator('svg')).toHaveCount(1)

      // THEN: it precedes the first group wrapper in DOCUMENT order — which is
      // what "above the System heading" means, and what authoring a child
      // cannot achieve because groups render before every authored child
      expect(
        await precedesInDocument(page, '[data-testid="row-welcome"]', '[data-sidebar-group]')
      ).toBe(true)

      // THEN: it is inside the navigation ROOT — which is how it inherits the
      // rail's descendant rules and reaches the client tracker — and inside no
      // GROUP wrapper, because a label-less group contributes none
      await expect(page.locator('[data-sidebar-root] [data-testid="row-welcome"]')).toHaveCount(1)
      await expect(page.locator('[data-sidebar-group] [data-testid="row-welcome"]')).toHaveCount(0)

      // THEN: exactly ONE landmark and ONE group wrapper — `System`'s. The leading entry adds no
      // second "navigation" to a landmark- cycling reader. -003 boots the labelled twin and
      // measures two of each.
      await expect(nav.getByRole('navigation')).toHaveCount(1)
      await expect(page.locator('[data-sidebar-group]')).toHaveCount(1)

      // AND: all three links are present, so "one landmark" was not reached by
      // dropping the group rather than by unlabelling it
      await expect(nav.getByRole('link')).toHaveCount(3)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-UNLABELLED-002: an entry in a label-less group takes the shared current-entry treatment, aria-current included',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same navigation on both pages
      await startServerWithSchema(unlabelledApp)

      // WHEN: the reader is ON the page that entry points at
      await page.goto('/')

      // THEN: it is marked server-side, and carries the marker the client
      // tracker addresses (`a[data-sidebar-entry]`) — without it the mark goes
      // stale on the first in-app navigation, which is the whole reason this is
      // a group rather than a hand-written anchor
      await expect(page.getByTestId('row-welcome')).toHaveAttribute('aria-current', 'page')
      await expect(page.getByTestId('row-welcome')).toHaveAttribute('data-sidebar-entry', '')

      // WHEN: the reader moves elsewhere in the console
      await page.goto('/system/decisions')

      // THEN: it is not current — the control without which the assertion above passes for a row
      // that is unconditionally marked
      await expect(page.getByTestId('row-welcome')).not.toHaveAttribute('aria-current', 'page')

      // AND (control): the entry the reader DID navigate to is marked on the
      // same boot, so "Welcome is not current" is a difference between two rows
      // rather than a navigation that stopped marking anything at all
      await expect(
        page.getByTestId('nav').getByRole('link', { name: 'Decisions' })
      ).toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'APP-PAGES-SIDEBAR-UNLABELLED-003: the same navigation with that group LABELLED gets its heading and its own landmark back',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the SAME three entries in the same order, leading group labelled
      await startServerWithSchema(unlabelledApp)

      // WHEN: that page is served
      await page.goto('/labelled')

      // THEN: the leading group is its own landmark, named by its own label —
      // which is exactly what omitting the label gives up, and what every
      // absence -001 asserts is measured against
      const nav = page.getByTestId('nav')
      await expect(nav.getByRole('navigation', { name: 'Overview' })).toHaveCount(1)
      await expect(nav.getByRole('navigation')).toHaveCount(2)
      await expect(page.locator('[data-sidebar-group]')).toHaveCount(2)

      // THEN: the entry now sits INSIDE a group wrapper — the one relationship
      // -001 asserts the label-less form does not create
      await expect(page.locator('[data-sidebar-group] [data-testid="row-welcome"]')).toHaveCount(1)

      // AND: the same three links, unchanged. A change that simply stopped
      // emitting group landmarks would satisfy -001 and fail here; one that
      // dropped the unlabelled group's entries would fail -001 and pass here.
      await expect(nav.getByRole('link')).toHaveCount(3)
      await expect(nav.getByRole('link', { name: 'Welcome' })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-UNLABELLED-004: in a rail a label-less group entry centres its icon and keeps its accessible name',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the label-less group inside a sidebar that rails below `xl`
      await startServerWithSchema({
        name: 'sidebar-unlabelled-rail-app',
        pages: [
          {
            id: 'welcome',
            name: 'welcome',
            path: '/',
            meta: { lang: 'en-US', title: 'Welcome', description: 'A railing console home' },
            components: [
              {
                type: 'sidebar',
                props: { id: 'app-sidebar', 'data-testid': 'nav' },
                rail: { below: 'xl' },
                groups: unlabelledGroups,
              },
            ],
          },
        ],
      })

      // WHEN: the viewport is below the breakpoint
      await page.setViewportSize(LAPTOP)
      await page.goto('/')

      // THEN: the sidebar is the rail, and the label-less group's entry rails
      // WITH it. This is the consequence that a hand-written anchor cannot get:
      // the rail's row rules are descendant rules on `data-sidebar-root`, so a
      // link outside it keeps a full-width label inside a 56px column.
      expect(Math.abs((await sidebarWidth(page)) - RAIL_WIDTH)).toBeLessThanOrEqual(1)
      expect(await paintedLabelWidth(page, 'row-welcome', 'Welcome')).toBeLessThan(2)

      // THEN: the name survives in the document. A label hidden from the PAINT
      // is a rail; a label removed from the DOCUMENT is a link with no name.
      await expect(page.getByTestId('nav').getByRole('link', { name: 'Welcome' })).toHaveCount(1)
      await expect(page.getByTestId('row-welcome').locator('svg')).toHaveCount(1)
    }
  )

  // ───────────────────────────────────────────────────────────────────────────
  // An entry badge names its type (010)
  //
  // The fetched badge and the literal one both carry `data-component-type` (DEC-244 point 4): both
  // are named `badge`, like a `badge` component anywhere else on the page.
  // ───────────────────────────────────────────────────────────────────────────

  test(
    'APP-PAGES-SIDEBAR-GROUPS-010: an entry badge is named a badge, whether its value is written or fetched',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: a sidebar with a literal badge (Agents · Beta) and a badge that
      // fetches its count (Tables), read by an administrator
      await startServerWithSchema(markedGroupsApp)
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Sidebar Admin',
      })

      // WHEN: the page is served
      const html = await (await page.request.get('/')).text()

      // THEN: the fetched badge's host is named a badge in the served page
      const host = html.match(/<span\b[^>]*\bdata-island="sidebar-badge"[^>]*>/g) ?? []
      expect(host).toHaveLength(1)
      expect(host[0]).toContain('data-component-type="badge"')

      // WHEN: the page loads and the count arrives
      await page.goto('/')
      const nav = page.locator('#app-sidebar')
      await expect(nav.getByRole('link', { name: /Tables/ })).toContainText('1')

      // THEN: each entry's badge is named a badge, once, holding its value
      const agents = nav
        .getByRole('link', { name: /Agents/ })
        .locator('[data-component-type="badge"]')
      await expect(agents).toHaveCount(1)
      await expect(agents).toHaveText('Beta')
      const tables = nav
        .getByRole('link', { name: /Tables/ })
        .locator('[data-component-type="badge"]')
      await expect(tables).toHaveCount(1)
      await expect(tables).toHaveText('1')

      // AND: nothing else in the sidebar is named a badge
      await expect(nav.locator('[data-component-type="badge"]')).toHaveCount(2)
    }
  )
})

/**
 * A bilingual client portal whose sidebar links are TRANSLATION KEYS, so each
 * language links to its own address: French (the default) has no prefix,
 * English lives under `/en`. The direct-debit entry keeps a literal href — the
 * control that the current-entry mark works on this portal at all.
 */
const PORTAL_SIDEBAR = {
  type: 'sidebar',
  props: { id: 'portal-sidebar' },
  groups: [
    {
      label: 'Mon compte',
      items: [
        { label: 'Factures', href: '$t:href.portal.invoices', activeMatch: 'prefix' },
        { label: 'Prélèvement', href: '/varendouce/prelevement', activeMatch: 'prefix' },
      ],
    },
  ],
} as const

const translatedHrefPortalApp = {
  name: 'varendouce-portal',
  languages: {
    default: 'fr',
    detectBrowser: false,
    supported: [
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' as const },
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' as const },
    ],
    translations: {
      fr: { 'href.portal.invoices': '/varendouce/factures' },
      en: { 'href.portal.invoices': '/en/varendouce/factures' },
    },
  },
  pages: [
    {
      id: 'invoices',
      name: 'invoices',
      path: '/varendouce/factures',
      meta: { title: 'Factures', description: 'Les factures de La Varendouce' },
      components: [
        PORTAL_SIDEBAR,
        { type: 'text' as const, element: 'h1' as const, content: 'Vos factures' },
      ],
    },
    {
      id: 'direct-debit',
      name: 'direct-debit',
      path: '/varendouce/prelevement',
      meta: { title: 'Prélèvement', description: 'Le mandat de prélèvement' },
      components: [
        PORTAL_SIDEBAR,
        { type: 'text' as const, element: 'h1' as const, content: 'Votre prélèvement' },
      ],
    },
  ],
}

test.describe('US-PAGES-NAVIGATION-SIDEBAR-GROUPS: an entry whose href is a translation key', () => {
  test(
    'APP-PAGES-SIDEBAR-GROUPS-011: an entry whose href is a translation key is marked current on the address it resolves to, in every language, and keeps its localised link',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a bilingual portal whose Factures entry links through
      // `$t:href.portal.invoices`
      await startServerWithSchema(translatedHrefPortalApp)
      const nav = page.locator('#portal-sidebar')
      const invoices = nav.getByRole('link', { name: 'Factures' })
      const directDebit = nav.getByRole('link', { name: 'Prélèvement' })

      // WHEN: a reader opens the invoices page in French, the default language
      await page.goto('/varendouce/factures')
      await expect(page.getByRole('heading', { name: 'Vos factures' })).toBeVisible()

      // THEN: the Factures entry links to the French address and is marked current
      await expect(invoices).toHaveAttribute('href', '/varendouce/factures')
      await expect(invoices).toHaveAttribute('aria-current', 'page')
      // AND: the literal entry beside it is not marked
      await expect(directDebit).not.toHaveAttribute('aria-current', 'page')

      // WHEN: the reader opens the same page in English
      await page.goto('/en/varendouce/factures')

      // THEN: the entry links to the English address and is still marked current
      await expect(invoices).toHaveAttribute('href', '/en/varendouce/factures')
      await expect(invoices).toHaveAttribute('aria-current', 'page')

      // WHEN (control): the reader opens the direct-debit page
      await page.goto('/varendouce/prelevement')

      // THEN (control): the mark moves to the literal entry and leaves Factures,
      // so the marks above are the match at work rather than a stuck attribute
      await expect(directDebit).toHaveAttribute('aria-current', 'page')
      await expect(invoices).not.toHaveAttribute('aria-current', 'page')
    }
  )
})

// ── Collapse that survives a reload ──
//
// `collapsible` and `trigger` on `sidebar` (Reference: shadcn/ui Sidebar). The served HTML is read
// with `page.request`, which shares the browser context's cookies, so "served collapsed" is a fact
// about the document before any script ran.

/** A workspace shell whose sidebar the reader may collapse to an icon strip. */
/**
 * `retired` adds keys a sidebar no longer accepts, for the refusal criterion.
 */
const collapsibleSidebarApp = (retired: Readonly<Record<string, unknown>> = {}) => ({
  name: 'sidebar-persist-app',
  pages: [
    {
      id: 'inbox',
      name: 'inbox',
      path: '/inbox',
      meta: { lang: 'en-US', title: 'Inbox', description: 'Workspace inbox' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'workspace-sidebar' },
          collapsible: 'icon',
          trigger: { label: 'Collapse navigation' },
          ...retired,
          groups: [
            {
              label: 'Workspace',
              items: [
                { label: 'Inbox', href: '/inbox', icon: 'inbox' },
                { label: 'Projects', href: '/projects', icon: 'folder' },
              ],
            },
          ],
        } as unknown,
      ],
    },
  ],
})

/** The workspace sidebar, whose collapse state is shadcn's `data-state`. */
const workspaceSidebar = (page: Page) => page.locator('#workspace-sidebar')

/** Whether the document the server sends already carries the collapsed sidebar. */
const servedCollapsed = async (page: Page): Promise<boolean> => {
  const html = await (await page.request.get('/inbox')).text()
  return /id="workspace-sidebar"[^>]*data-state="collapsed"|data-state="collapsed"[^>]*id="workspace-sidebar"/.test(
    html
  )
}

test.describe('US-PAGES-NAVIGATION-SIDEBAR-GROUPS: a collapsed sidebar survives a reload', () => {
  test(
    'APP-PAGES-SIDEBAR-PERSIST-001: a collapsed sidebar is served collapsed after a reload, from a cookie read on the server',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A workspace shell with a collapsible sidebar and the default persistence
      await startServerWithSchema(collapsibleSidebarApp())
      await page.goto('/inbox')
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'expanded')

      // WHEN: The reader collapses the navigation and reloads the page
      await page.getByRole('button', { name: 'Collapse navigation' }).click()
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'collapsed')
      await page.reload()

      // THEN: The server sends the sidebar already collapsed — no expanded
      // first paint — and the live page agrees
      expect(await servedCollapsed(page)).toBe(true)
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'collapsed')

      // AND: The entries keep their names in the icon strip
      await expect(page.getByRole('link', { name: 'Projects' })).toBeAttached()
    }
  )

  test(
    'APP-PAGES-SIDEBAR-PERSIST-002: a sidebar written with persist is refused at load, naming that the fold is always remembered',
    { tag: ['@spec', '@domain:pages'] },
    async () => {
      // GIVEN: the workspace shell, its sidebar still told to forget the fold
      const configPath = await createTempConfigFile(
        JSON.stringify(collapsibleSidebarApp({ persist: 'none' })),
        'json'
      )

      // WHEN: the config is validated
      const result = await captureCliCommand('validate', [configPath])

      // THEN: it is refused, naming the key and the cookie that keeps the fold
      expect(result.exitCode).toBe(1)
      expect(result.stderr).toContain('`persist` has been removed from `sidebar`')
      expect(result.stderr).toContain('`sidebar_state`')
    }
  )
})

// ── Collapsing, placing and framing the sidebar
//
// `sidebar` takes shadcn's `collapsible: offcanvas | icon | none` (default `none`), `trigger`
// (`label`, `shortcut` = Cmd/Ctrl+B, default on), `side: left | right`, `variant: sidebar |
// floating | inset` and `railHandle` (Reference: shadcn/ui Sidebar). The state is shadcn's
// `data-state` and `data-collapsible` on the sidebar; the rail is shadcn's `data-sidebar="rail"`;
// placement is read from measured boxes. Widths are polled, because shadcn's sidebar animates its
// width when it folds. Where the sidebar's drawn panel stands is read on shadcn's inner
// `data-sidebar="sidebar"` surface: a floating sidebar keeps its outer box against the page edge
// and pads the panel inside it.

/** A workspace shell: the sidebar with the given keys, and a main column. */
const shellApp = (sidebar: Record<string, unknown>) => ({
  name: 'sidebar-shell-app',
  pages: [
    {
      id: 'inbox',
      name: 'inbox',
      path: '/inbox',
      meta: { lang: 'en-US', title: 'Inbox', description: 'Workspace inbox' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'workspace-sidebar' },
          groups: [
            {
              label: 'Workspace',
              items: [
                { label: 'Inbox', href: '/inbox', icon: 'inbox' },
                { label: 'Projects', href: '/projects', icon: 'folder' },
              ],
            },
          ],
          ...sidebar,
        } as unknown,
        {
          type: 'container',
          element: 'main',
          props: { id: 'inbox-main' },
          children: [{ type: 'text', element: 'h1', content: 'Inbox' }],
        },
      ],
    },
  ],
})

const collapseTrigger = (page: Page) => page.getByRole('button', { name: 'Collapse navigation' })

const sidebarBox = async (page: Page) => {
  const box = await workspaceSidebar(page).boundingBox()
  if (!box) throw new Error('the sidebar has no layout box')
  return box
}

/** The sidebar's drawn panel, shadcn's inner `data-sidebar="sidebar"` surface. */
const sidebarSurfaceBox = async (page: Page) => {
  const box = await workspaceSidebar(page).locator('[data-sidebar="sidebar"]').boundingBox()
  if (!box) throw new Error('the sidebar panel has no layout box')
  return box
}

test.describe('US-PAGES-NAVIGATION-SIDEBAR-GROUPS: collapsing, placing and framing the sidebar', () => {
  test(
    'APP-PAGES-SIDEBAR-COLLAPSE-001: collapsible icon and a trigger fold the sidebar to an icon strip whose entries keep their names, and unfold it again',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A shell whose sidebar folds to icons
      await page.setViewportSize({ width: 1280, height: 800 })
      await startServerWithSchema(
        shellApp({ collapsible: 'icon', trigger: { label: 'Collapse navigation' } })
      )
      await page.goto('/inbox')
      const expandedWidth = (await sidebarBox(page)).width

      // WHEN: The reader presses the trigger
      await collapseTrigger(page).click()

      // THEN: The sidebar is an icon strip, much narrower than before …
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'collapsed')
      await expect(workspaceSidebar(page)).toHaveAttribute('data-collapsible', 'icon')
      await expect.poll(async () => (await sidebarBox(page)).width).toBeLessThan(expandedWidth / 2)

      // … whose entries are still links named by their label
      await expect(page.getByRole('link', { name: 'Projects' })).toBeVisible()

      // WHEN: The reader presses the trigger again
      await collapseTrigger(page).click()

      // THEN: The sidebar is back to its full width
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'expanded')
      await expect.poll(async () => (await sidebarBox(page)).width).toBe(expandedWidth)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-COLLAPSE-002: collapsible offcanvas moves the sidebar off the page, gives its width to the main column, and the trigger brings it back',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A shell whose sidebar slides off the canvas
      await page.setViewportSize({ width: 1280, height: 800 })
      await startServerWithSchema(
        shellApp({ collapsible: 'offcanvas', trigger: { label: 'Collapse navigation' } })
      )
      await page.goto('/inbox')
      const mainBefore = await page.locator('#inbox-main').boundingBox()

      // WHEN: The reader collapses it
      await collapseTrigger(page).click()

      // THEN: The sidebar is off the page and the main column took its width
      await expect(workspaceSidebar(page)).toHaveAttribute('data-collapsible', 'offcanvas')
      await expect(page.getByRole('link', { name: 'Projects' })).not.toBeInViewport()
      expect(mainBefore).not.toBeNull()
      if (!mainBefore) return
      await expect
        .poll(async () => (await page.locator('#inbox-main').boundingBox())?.width ?? 0)
        .toBeGreaterThan(mainBefore.width)

      // AND: The trigger is still on screen and brings the sidebar back
      await expect(collapseTrigger(page)).toBeInViewport()
      await collapseTrigger(page).click()
      await expect(page.getByRole('link', { name: 'Projects' })).toBeInViewport()
    }
  )

  test(
    'APP-PAGES-SIDEBAR-COLLAPSE-003: Control or Command with B toggles a collapsible sidebar, unless the trigger turns its shortcut off',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A collapsible sidebar with the default shortcut
      await startServerWithSchema(
        shellApp({ collapsible: 'icon', trigger: { label: 'Collapse navigation' } })
      )
      await page.goto('/inbox')

      // WHEN: The reader presses the shortcut twice
      await page.keyboard.press('ControlOrMeta+b')
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'collapsed')
      await page.keyboard.press('ControlOrMeta+b')

      // THEN: The sidebar folded and unfolded
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'expanded')

      // GIVEN: The same sidebar with the shortcut turned off
      await startServerWithSchema(
        shellApp({
          collapsible: 'icon',
          trigger: { label: 'Collapse navigation', shortcut: false },
        })
      )
      await page.goto('/inbox')

      // WHEN: The reader folds it with the trigger, which proves the sidebar is
      // live, and then presses the shortcut
      await collapseTrigger(page).click()
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'collapsed')
      await page.keyboard.press('ControlOrMeta+b')

      // THEN: The shortcut unfolds nothing; the trigger still does
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'collapsed')
      await collapseTrigger(page).click()
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'expanded')
    }
  )

  test(
    'APP-PAGES-SIDEBAR-COLLAPSE-004: with collapsible none, the default, no trigger is drawn and the shortcut leaves the sidebar expanded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A sidebar that declares a trigger but no collapsing
      await startServerWithSchema(shellApp({ trigger: { label: 'Collapse navigation' } }))
      await page.goto('/inbox')

      // THEN: No trigger is drawn
      await expect(collapseTrigger(page)).toHaveCount(0)

      // WHEN: The reader presses the shortcut
      await page.keyboard.press('ControlOrMeta+b')

      // THEN: The sidebar is still there in full, its entries on screen
      await expect(page.getByRole('link', { name: 'Projects' })).toBeInViewport()
      await expect(page.getByRole('link', { name: 'Projects' })).toHaveText(/Projects/)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-COLLAPSE-005: side right places the sidebar against the right edge, after the main column',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A shell whose sidebar sits on the right
      await page.setViewportSize({ width: 1280, height: 800 })
      await startServerWithSchema(shellApp({ side: 'right' }))

      // WHEN: The inbox is rendered
      await page.goto('/inbox')
      const sidebar = await sidebarBox(page)
      const main = await page.locator('#inbox-main').boundingBox()

      // THEN: The sidebar ends at the right edge and the main column is to its left
      expect(Math.abs(sidebar.x + sidebar.width - 1280)).toBeLessThanOrEqual(1)
      expect(main).not.toBeNull()
      if (!main) return
      expect(main.x + main.width).toBeLessThanOrEqual(sidebar.x + 1)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-COLLAPSE-006: variant floating stands the sidebar off the page edge, and each variant is named on the sidebar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      await page.setViewportSize({ width: 1280, height: 800 })

      // GIVEN: The default variant
      await startServerWithSchema(shellApp({}))

      // WHEN: The inbox is rendered
      await page.goto('/inbox')

      // THEN: The sidebar names it and touches the page edge
      await expect(workspaceSidebar(page)).toHaveAttribute('data-variant', 'sidebar')
      expect((await sidebarSurfaceBox(page)).x).toBeLessThanOrEqual(1)

      // GIVEN: The floating variant
      await startServerWithSchema(shellApp({ variant: 'floating' }))
      await page.goto('/inbox')

      // THEN: It names it and stands off the edge
      await expect(workspaceSidebar(page)).toHaveAttribute('data-variant', 'floating')
      expect((await sidebarSurfaceBox(page)).x).toBeGreaterThan(1)

      // GIVEN: The inset variant
      await startServerWithSchema(shellApp({ variant: 'inset' }))
      await page.goto('/inbox')

      // THEN: It names it too
      await expect(workspaceSidebar(page)).toHaveAttribute('data-variant', 'inset')
    }
  )

  test(
    'APP-PAGES-SIDEBAR-COLLAPSE-007: railHandle draws a rail along the sidebar edge that folds and unfolds it when pressed',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A collapsible sidebar with a rail handle
      await startServerWithSchema(
        shellApp({
          collapsible: 'icon',
          trigger: { label: 'Collapse navigation' },
          railHandle: true,
        })
      )
      await page.goto('/inbox')
      const rail = page.locator('#workspace-sidebar [data-sidebar="rail"]')

      // THEN: The rail is drawn along the sidebar's inner edge
      await expect(rail).toHaveCount(1)
      const railBox = await rail.boundingBox()
      const sidebar = await sidebarBox(page)
      expect(railBox).not.toBeNull()
      if (!railBox) return
      expect(
        Math.abs(railBox.x + railBox.width / 2 - (sidebar.x + sidebar.width))
      ).toBeLessThanOrEqual(railBox.width)

      // WHEN: The reader presses it, twice
      await rail.click()
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'collapsed')
      await rail.click()

      // THEN: The sidebar folded and unfolded
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'expanded')

      // AND — THE CONTROL: without railHandle there is no rail
      await startServerWithSchema(
        shellApp({ collapsible: 'icon', trigger: { label: 'Collapse navigation' } })
      )
      await page.goto('/inbox')
      await expect(page.locator('#workspace-sidebar [data-sidebar="rail"]')).toHaveCount(0)
    }
  )
})

// ── Group actions ─────────────────────
//
// A group takes `action: { icon, label, href | action }` (shadcn's SidebarGroupAction; Reference:
// shadcn/ui Sidebar).

/** A projects group with a "New project" action, and the page it leads to. */
const projectsActionApp = {
  name: 'sidebar-group-action-app',
  pages: [
    {
      id: 'projects',
      name: 'projects',
      path: '/projects',
      meta: { lang: 'en-US', title: 'Projects', description: 'Every project' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'workspace-sidebar' },
          groups: [
            {
              label: 'Projects',
              action: { icon: 'plus', label: 'New project', href: '/projects/new' },
              items: [
                { label: 'Harbour renovation', href: '/projects/harbour' },
                { label: 'Library extension', href: '/projects/library' },
              ],
            },
          ],
        } as unknown,
      ],
    },
    {
      id: 'new-project',
      name: 'new-project',
      path: '/projects/new',
      meta: { lang: 'en-US', title: 'New project', description: 'Start a project' },
      components: [{ type: 'text', element: 'h1', content: 'Start a project' }],
    },
  ],
}

test.describe('US-PAGES-NAVIGATION-SIDEBAR-GROUPS: group actions', () => {
  test(
    'APP-PAGES-SIDEBAR-GROUPS-012: a group action draws a named icon button in the group heading row that follows its link',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A Projects group offering to start a new project
      await startServerWithSchema(projectsActionApp)
      await page.goto('/projects')
      const sidebar = page.locator('#workspace-sidebar')

      // THEN: The action is drawn on the heading's row, to its right, as an icon
      const action = sidebar.getByRole('link', { name: 'New project' })
      await expect(action.locator('svg')).toBeVisible()
      // The heading row is a full-width flex box in shadcn's anatomy, so "to its
      // right" is measured against the end of the heading's TEXT, not its box
      const heading = sidebar.getByText('Projects', { exact: true })
      const headingBox = await heading.boundingBox()
      const headingTextEnd = await heading.evaluate((element) => {
        const range = document.createRange()
        range.selectNodeContents(element)
        return range.getBoundingClientRect().right
      })
      const actionBox = await action.boundingBox()
      expect(headingBox && actionBox).toBeTruthy()
      if (!headingBox || !actionBox) return
      expect(actionBox.x).toBeGreaterThanOrEqual(headingTextEnd)
      expect(actionBox.y).toBeLessThan(headingBox.y + headingBox.height)

      // AND: It is not one of the group's entries
      await expect(sidebar.getByRole('listitem').filter({ hasText: 'New project' })).toHaveCount(0)

      // WHEN: The reader presses it
      await action.click()

      // THEN: The new-project page is open
      await expect(page).toHaveURL('/projects/new')
      await expect(page.getByRole('heading', { name: 'Start a project' })).toBeVisible()
    }
  )
})

// ── Entries that open a menu, and a sidebar folded on a first visit ──────────
//
// Two engine capabilities shadcn/ui's sidebar Blocks need and AppSchema does not
// have yet. Each key below is PROPOSED, not added, so the configs are built as plain objects (`as
// unknown`).
//
//   - `menu` on a sidebar entry (sidebar-06): the row is shadcn's
//     `SidebarMenuButton` and opens its pages as a dropdown menu, as
//     `<DropdownMenuTrigger asChild><SidebarMenuButton>` does in shadcn.
//   - `defaultOpen` on a collapsible sidebar (sidebar-09): the sidebar is served
//     folded on a first visit, before the reader ever set `sidebar_state`, as
//     shadcn's `SidebarProvider defaultOpen={false}` does.

/** A handbook whose section rows each open their pages as a menu. */
const sectionMenuSidebarApp = () => ({
  name: 'sidebar-entry-menu-app',
  pages: [
    {
      id: 'docs',
      name: 'docs',
      path: '/docs',
      meta: { lang: 'en-US', title: 'Docs', description: 'Handbook home' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'handbook-sidebar' },
          groups: [
            {
              label: 'Sections',
              items: [
                {
                  label: 'Getting Started',
                  menu: [
                    { label: 'Installation', href: '/docs/getting-started/installation' },
                    { label: 'Project Structure', href: '/docs/getting-started/structure' },
                  ],
                },
                {
                  label: 'API Reference',
                  menu: [
                    { label: 'Components', href: '/docs/api/components' },
                    { label: 'CLI', href: '/docs/api/cli' },
                  ],
                },
              ],
            },
          ],
        } as unknown,
      ],
    },
    {
      id: 'installation',
      name: 'installation',
      path: '/docs/getting-started/installation',
      meta: { lang: 'en-US', title: 'Installation', description: 'Install the handbook' },
      components: [{ type: 'text', element: 'h1', content: 'Installation' }],
    },
  ],
})

/** The workspace shell of the persistence specs, declared folded on a first visit. */
const foldedByDefaultSidebarApp = () => ({
  name: 'sidebar-default-fold-app',
  pages: [
    {
      id: 'inbox',
      name: 'inbox',
      path: '/inbox',
      meta: { lang: 'en-US', title: 'Inbox', description: 'Workspace inbox' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'workspace-sidebar' },
          collapsible: 'icon',
          trigger: { label: 'Collapse navigation' },
          defaultOpen: false,
          groups: [
            {
              label: 'Workspace',
              items: [
                { label: 'Inbox', href: '/inbox', icon: 'inbox' },
                { label: 'Projects', href: '/projects', icon: 'folder' },
              ],
            },
          ],
        } as unknown,
      ],
    },
  ],
})

test.describe('US-PAGES-NAVIGATION-SIDEBAR-GROUPS: entries that open a menu, and a sidebar folded by default', () => {
  test.fixme(
    // ENGINE GAP: the proposed key `menu` on a sidebar entry does not exist. Today `dropdown-menu`
    // always stamps its own `dropdown-menu-trigger` and ignores an authored `data-slot`, so no
    // config can draw a sidebar menu button that opens a menu.
    'APP-PAGES-SIDEBAR-MENU-001: a sidebar entry with a menu is a sidebar menu button that opens its pages as a menu, and a page in the menu is reached from it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A handbook whose two section rows each declare a menu of pages
      await startServerWithSchema(sectionMenuSidebarApp())
      await page.goto('/docs')
      const sidebar = page.locator('#handbook-sidebar')

      // THEN: Each section row is shadcn's sidebar menu button, inside a sidebar
      // menu item, announcing the menu it opens
      const row = sidebar.locator('[data-slot="sidebar-menu-button"]', {
        hasText: 'Getting Started',
      })
      await expect(row).toBeVisible()
      await expect(row).toHaveAttribute('aria-haspopup', 'menu')
      await expect(row).toHaveAttribute('aria-expanded', 'false')
      await expect(
        sidebar.locator('[data-slot="sidebar-menu-item"]').filter({ has: row })
      ).toHaveCount(1)
      await expect(sidebar.locator('[data-slot="dropdown-menu-trigger"]')).toHaveCount(0)

      // AND: The row is not a link, and is not marked current
      await expect(sidebar.getByRole('link', { name: 'Getting Started' })).toHaveCount(0)
      await expect(row).not.toHaveAttribute('data-active', 'true')

      // WHEN: The reader opens the row
      await row.click()

      // THEN: The section's pages open as shadcn's dropdown menu, and only that section's
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      await expect(row).toHaveAttribute('aria-expanded', 'true')
      await expect(menu.getByRole('menuitem')).toHaveText(['Installation', 'Project Structure'])

      // WHEN: The reader picks a page from the menu
      await menu.getByRole('menuitem', { name: 'Installation' }).click()

      // THEN: The page is reached
      await expect(page).toHaveURL(/\/docs\/getting-started\/installation$/)
      await expect(page.getByRole('heading', { name: 'Installation' })).toBeVisible()
    }
  )

  test.fixme(
    // ENGINE GAP: the proposed key `defaultOpen` on a collapsible sidebar does not exist. Today a
    // sidebar is served folded only once the reader folded it and `sidebar_state` says so.
    'APP-PAGES-SIDEBAR-PERSIST-003: a sidebar declared folded by default is served folded on a first visit, and a reader who unfolds it finds it unfolded after a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The workspace shell, declared folded until its reader unfolds it,
      // and a reader who has never visited (no state cookie)
      await startServerWithSchema(foldedByDefaultSidebarApp())
      expect((await page.context().cookies()).map((c) => c.name)).not.toContain('sidebar_state')

      // WHEN: The reader opens the page for the first time
      await page.goto('/inbox')

      // THEN: The server sends the sidebar already folded, and the live page agrees,
      // its entries keeping their names in the icon strip
      expect(await servedCollapsed(page)).toBe(true)
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'collapsed')
      await expect(page.getByRole('link', { name: 'Projects' })).toBeAttached()

      // WHEN: The reader unfolds it and reloads the page
      await page.getByRole('button', { name: 'Collapse navigation' }).click()
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'expanded')
      await page.reload()

      // THEN: The reader's choice wins over the default: the sidebar is served unfolded
      expect(await servedCollapsed(page)).toBe(false)
      await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'expanded')
    }
  )

  // REGRESSION-SPLIT: red-rollup APP-PAGES-SIDEBAR-MENU-001, APP-PAGES-SIDEBAR-PERSIST-003 — a sidebar entry that opens a menu and a sidebar folded by default need two AppSchema keys the schema does not declare (menu, defaultOpen); folds into APP-PAGES-SIDEBAR-GROUPS-REGRESSION once their criteria are green
  test.fixme(
    'APP-PAGES-SIDEBAR-MENU-REGRESSION: a reader opens a section menu from the sidebar, and finds a sidebar declared folded served folded on a first visit',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('APP-PAGES-SIDEBAR-MENU-001: a sidebar entry opens its pages as a menu', async () => {
        await startServerWithSchema(sectionMenuSidebarApp())
        await page.goto('/docs')
        const row = page
          .locator('#handbook-sidebar')
          .locator('[data-slot="sidebar-menu-button"]', { hasText: 'Getting Started' })
        await expect(row).toHaveAttribute('aria-haspopup', 'menu')
        await row.click()
        await page.getByRole('menu').getByRole('menuitem', { name: 'Installation' }).click()
        await expect(page).toHaveURL(/\/docs\/getting-started\/installation$/)
      })

      await test.step('APP-PAGES-SIDEBAR-PERSIST-003: a sidebar declared folded is served folded on a first visit', async () => {
        await page.context().clearCookies()
        await startServerWithSchema(foldedByDefaultSidebarApp())
        await page.goto('/inbox')
        expect(await servedCollapsed(page)).toBe(true)
        await page.getByRole('button', { name: 'Collapse navigation' }).click()
        await page.reload()
        await expect(workspaceSidebar(page)).toHaveAttribute('data-state', 'expanded')
      })
    }
  )
})

test.describe('US-PAGES-NAVIGATION-SIDEBAR-GROUPS: collapsible groups', () => {
  test(
    'APP-PAGES-SIDEBAR-GROUPS-014: a collapsible group is shut on arrival unless it holds the current entry, and its label opens it without moving',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: three collapsible groups and no incident recorded, so nothing is
      // loud and only the current page decides what is open
      await startServerWithSchema(collapsibleGroupsApp)
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Sidebar Admin',
      })

      // WHEN: the reader opens a page that the Data group links to
      await page.goto('/records')
      const sidebar = page.locator('#workspace-sidebar')

      // THEN: the group holding the current entry is open, its entry visible
      // and marked — "where am I" is never folded away
      const dataToggle = sidebar.getByRole('button', { name: 'Data' })
      await expect(dataToggle).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByTestId('nav-records')).toHaveAttribute('aria-current', 'page')

      // AND every other group is shut: its label is the control, and its entries
      // are out of reach until it is opened
      const developersToggle = sidebar.getByRole('button', { name: 'Developers' })
      await expect(developersToggle).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByTestId('nav-api')).toBeHidden()
      await expect(sidebar.getByRole('button', { name: 'Activity' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )

      // WHEN: the reader opens Developers from the keyboard (the label is
      // drawn disabled until its script wires it, so a press is never lost)
      await expect(developersToggle).toBeEnabled()
      const shutTop = (await developersToggle.boundingBox())?.y
      await developersToggle.focus()
      await page.keyboard.press('Enter')

      // THEN: it opens and its entry can be followed
      await expect(developersToggle).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByTestId('nav-api')).toBeVisible()

      // AND: the label the reader just pressed did not move. A group that only
      // takes its top padding while open jumps its own label down under the
      // pointer on every toggle, so the next press lands on what was below it.
      expect(shutTop, 'the Developers label has no box').toBeDefined()
      const openTop = (await developersToggle.boundingBox())?.y
      expect(
        Math.abs((openTop ?? 0) - (shutTop ?? 0)),
        'the Developers label moved when its group opened'
      ).toBeLessThanOrEqual(0.5)

      // WHEN: the reader shuts the group holding the current page
      await dataToggle.click()

      // THEN: it shuts — the derived state is where a group STARTS, never a lock
      await expect(dataToggle).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByTestId('nav-records')).toBeHidden()
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-015: a group holding a non-zero destructive count opens on arrival, and shut it repeats the count beside its label',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: three incidents recorded, so the Activity group carries a
      // destructive count of 3
      await startServerWithSchema(collapsibleGroupsApp)
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Sidebar Admin',
      })
      await executeQuery(
        "INSERT INTO incidents (summary) VALUES ('Nightly export failed'), ('Invoice sync timed out'), ('Webhook to CRM refused')"
      )

      // WHEN: the reader opens a page outside the Activity group
      await page.goto('/records')
      const sidebar = page.locator('#workspace-sidebar')
      const activityToggle = sidebar.getByRole('button', { name: 'Activity' })

      // THEN: Activity is open anyway — a failure is never folded away on
      // arrival — and its entry shows the count
      await expect(activityToggle).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByTestId('nav-incidents')).toContainText('3')

      // WHEN: the reader shuts it
      await activityToggle.click()

      // THEN: the entry is out of reach, and the count is repeated beside the
      // group's own label, so the failure is still in sight
      await expect(activityToggle).toHaveAttribute('aria-expanded', 'false')
      await expect(page.getByTestId('nav-incidents')).toBeHidden()
      await expect(activityToggle).toContainText('3')
      // AND the badge is not part of the control's name, which stays "Activity"
      await expect(sidebar.getByRole('button', { name: 'Activity', exact: true })).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-016: a destructive count of zero is not drawn and leaves its group shut',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin }) => {
      // GIVEN: no incident recorded — the destructive count is 0
      await startServerWithSchema(collapsibleGroupsApp)
      await createAuthenticatedAdmin({
        email: 'admin@example.com',
        password: 'AdminPass123!',
        name: 'Sidebar Admin',
      })

      // WHEN: the reader opens a page outside the Activity group and opens it
      await page.goto('/records')
      const sidebar = page.locator('#workspace-sidebar')
      const activityToggle = sidebar.getByRole('button', { name: 'Activity' })
      await expect(activityToggle).toHaveAttribute('aria-expanded', 'false')
      await activityToggle.click()

      // THEN: the entry is there with no badge at all — "0 failed" is nothing to
      // look at — while the positive control on the same sidebar is the open
      // Data group holding the current page
      await expect(page.getByTestId('nav-incidents')).toBeVisible()
      await expect(
        page.getByTestId('nav-incidents').locator('[data-slot="sidebar-menu-badge"]')
      ).toHaveCount(0)
      await expect(sidebar.getByRole('button', { name: 'Data' })).toHaveAttribute(
        'aria-expanded',
        'true'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-017: a collapsible group with no label is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a group asking to fold behind a label it does not have
      const boot = startServerWithSchema({
        name: 'sidebar-collapsible-unlabelled-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/',
            meta: {
              lang: 'en-US',
              title: 'Home',
              description: 'A collapsible group with no label',
            },
            components: [
              {
                type: 'sidebar',
                groups: [{ collapsible: true, items: [{ label: 'Home', href: '/' }] }],
              },
            ],
          },
        ],
      })

      // WHEN/THEN: the app refuses to start, naming the key — the label IS the
      // control, so a group with none would fold away with nothing to reopen it
      await expect(boot).rejects.toThrow(/collapsible/)
    }
  )
})

test.describe('US-PAGES-NAVIGATION-SIDEBAR-GROUPS: the ink of resting entries', () => {
  test(
    'APP-PAGES-SIDEBAR-GROUPS-018: in an app whose primary is not neutral, a resting entry and its icon keep the sidebar ink, never the primary, and only the current entry is filled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a shop whose primary is pink, and a sidebar of three entries with icons
      await startServerWithSchema(brandedSidebarApp)

      // WHEN: the reader is on the Orders page
      await page.goto('/orders')
      const sidebar = page.locator('#shop-sidebar')
      const current = sidebar.getByRole('link', { name: 'Orders' })
      await expect(current).toHaveAttribute('aria-current', 'page')

      for (const name of ['Products', 'Customers']) {
        const resting = sidebar.getByRole('link', { name })

        // THEN: a resting entry is written in the sidebar's ink — the same ink
        // as the group heading above it — and not in the app's pink, which
        // would make it read as a link of another kind
        await expectTokenBound(resting, 'color', SIDEBAR_FOREGROUND, {
          message: `${name} is written in the sidebar foreground`,
        })
        await expectTokenNotBound(resting, 'color', APP_PRIMARY, {
          message: `${name} is not written in the app primary`,
        })

        // AND: its icon is not painted in the primary either
        await expect(resting.locator('svg')).toBeVisible()
        await expectTokenNotBound(resting.locator('svg'), 'color', APP_PRIMARY, {
          message: `the ${name} icon is not painted in the app primary`,
        })

        // AND: it carries no fill — the accent ground belongs to the current entry
        await expectTokenNotBound(resting, 'background-color', SIDEBAR_ACCENT, {
          message: `${name} is not filled`,
        })
      }

      // AND — THE CONTROL: the current entry is the one entry on the accent ground
      await expectTokenBound(current, 'background-color', SIDEBAR_ACCENT, {
        message: 'the current entry is filled with the sidebar accent',
      })
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-025: an entry the server marked current and the browser un-marks goes back to the resting ink, never the primary',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: the engineering portal in a violet brand, its authored Overview
      // entry claiming every page under /engineer by prefix, above the projects
      // fetched from the projects table
      await startServerWithSchema(brandedPortal(), {
        adminBootstrap: ADMIN,
        freshDatabase: true,
      })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO projects (name, slug) VALUES ('Bridge retrofit', 'bridge-retrofit')",
        "INSERT INTO projects (name, slug) VALUES ('Harbour wall', 'harbour-wall')",
      ])

      // WHEN: the engineer opens a project's page directly, so the server
      // marks Overview and the fetched project takes the mark once it loads
      await page.goto('/engineer/projects/harbour-wall')
      const nav = page.locator('#engineer-sidebar')
      await expect(nav.getByRole('link', { name: 'Harbour wall' })).toHaveAttribute(
        'aria-current',
        'page'
      )
      const overview = nav.getByRole('link', { name: 'Overview' })
      await expect(overview).not.toHaveAttribute('aria-current', 'page')

      // THEN: Overview carries the resting entry's ink class again …
      await expect(overview).toHaveClass(/(^|\s)text-sidebar-foreground(\s|$)/)
      // … and is drawn in the sidebar ink, not in the brand violet a bare
      // link takes, and on no accent ground
      await expectTokenBound(overview, 'color', SIDEBAR_FOREGROUND, {
        message: 'Overview is written in the sidebar foreground',
      })
      await expectTokenNotBound(overview, 'color', APP_PRIMARY, {
        message: 'Overview is not written in the app primary',
      })
      await expectTokenNotBound(overview, 'background-color', SIDEBAR_ACCENT, {
        message: 'Overview is not filled',
      })
    }
  )
})

// ============================================================================
// Fetched entries narrowed to the reader (APP-PAGES-SIDEBAR-GROUPS-022 .. -024)
//
// A fetched source's `query` is merged into the request the browser makes, so
// a `$currentUser.<path>` reference written in one of its values must be made
// concrete on the SERVER, per request, exactly as a `dataSource.filter` on the same page is. The
// token is written in both spellings the records route parses: inside a wire filter
// (`{"and":[…]}`), where it is replaced where it stands and the rest of the value is kept, and as
// the `field:value` shorthand (`owner:$currentUser.id`).
//
// Inès Moreau (the admin) owns "Harbor console"; Bob Martin owns "Bob's
// storefront". Both apps sit in the Studio workspace, so a group that ignored
// the reader would list both, and one that resolved to nobody would list none.
// ============================================================================

const READER_ADMIN = {
  email: 'ines.moreau@harbor.example',
  password: 'HarborAdmin-2026!',
  name: 'Inès Moreau',
}
const READER_MEMBER = {
  email: 'bob.martin@harbor.example',
  password: 'BobMartin-2026!',
  name: 'Bob Martin',
}

/** The wire filter the records route parses, keeping the rows `owner` equals the reader. */
const OWNED_BY_READER = '{"and":[{"field":"owner","operator":"equals","value":"$currentUser.id"}]}'

const readerScopedSidebarApp = {
  name: 'sidebar-reader-scope-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      name: 'workspaces',
      permissions: { read: 'all' as const },
      fields: [{ name: 'name', type: 'single-line-text' as const }],
    },
    {
      name: 'hosted_apps',
      permissions: { read: 'all' as const },
      fields: [
        { name: 'name', type: 'single-line-text' as const },
        { name: 'workspace', type: 'single-line-text' as const },
        { name: 'owner', type: 'user' as const },
      ],
    },
  ],
  pages: [
    {
      id: '1',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Home', description: 'Hosting console' },
      components: [
        {
          type: 'sidebar' as const,
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'My apps',
              source: {
                endpoint: '/api/tables/hosted_apps/records',
                rowsKey: 'records',
                labelKey: 'name',
                hrefTemplate: '/apps/{name}',
                query: { filter: OWNED_BY_READER },
              },
            },
            {
              label: 'Shortcuts',
              items: [
                {
                  label: 'Recent',
                  href: '/recent',
                  source: {
                    endpoint: '/api/tables/hosted_apps/records',
                    rowsKey: 'records',
                    labelKey: 'name',
                    hrefTemplate: '/recent/{name}',
                    query: { filter: 'owner:$currentUser.id' },
                    emptyLabel: 'Nothing here yet.',
                  },
                },
              ],
            },
            {
              label: 'Workspaces',
              source: {
                endpoint: '/api/tables/workspaces/records',
                rowsKey: 'records',
                labelKey: 'name',
                hrefTemplate: '/workspaces/{name}',
                childrenSource: {
                  endpoint: '/api/tables/hosted_apps/records',
                  rowsKey: 'records',
                  labelKey: 'name',
                  hrefTemplate: '/workspaces/apps/{name}',
                  query: { filter: 'owner:$currentUser.id' },
                  emptyLabel: 'No apps of yours here.',
                },
              },
            },
          ],
        },
      ],
    },
  ],
}

type ReaderScopeFixtures = Pick<
  ServerFixtures,
  'startServerWithSchema' | 'executeQuery' | 'signUp' | 'signIn'
> & { readonly page: Page }

/**
 * Boot the console with Inès as its admin, create Bob, seed one app each in
 * the Studio workspace, and leave the page signed out. Returns both ids.
 */
async function seedReaderScopedConsole(
  { page, startServerWithSchema, executeQuery, signUp, signIn }: ReaderScopeFixtures,
  boot: { readonly freshDatabase?: boolean } = {}
): Promise<{ readonly inesId: string; readonly bobId: string }> {
  await startServerWithSchema(readerScopedSidebarApp, { ...boot, adminBootstrap: READER_ADMIN })
  const bob = await signUp(READER_MEMBER)
  await page.context().clearCookies()
  const ines = await signIn({ email: READER_ADMIN.email, password: READER_ADMIN.password })
  await executeQuery([
    "INSERT INTO workspaces (name) VALUES ('Studio')",
    `INSERT INTO hosted_apps (name, workspace, owner) VALUES ('Harbor console', 'Studio', '${ines.user.id}')`,
    `INSERT INTO hosted_apps (name, workspace, owner) VALUES ('Bob storefront', 'Studio', '${bob.user.id}')`,
  ])
  await page.context().clearCookies()
  return { inesId: ines.user.id, bobId: bob.user.id }
}

/** Every records request the page makes, decoded, from now on. */
function recordRequests(page: Page): string[] {
  const asked: string[] = []
  page.on('request', (request) => {
    if (request.url().includes('/api/tables/')) asked.push(decodeURIComponent(request.url()))
  })
  return asked
}

test.describe('US-PAGES-NAVIGATION-SIDEBAR-GROUPS: fetched entries narrowed to the reader', () => {
  test(
    'APP-PAGES-SIDEBAR-GROUPS-022: a group source query naming $currentUser.id lists each reader their own rows, and the page carries the reader id rather than the reference',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: a "My apps" group whose source query keeps the rows owned by
      // `$currentUser.id`, over one app owned by Inès and one owned by Bob
      const { inesId } = await seedReaderScopedConsole({
        page,
        startServerWithSchema,
        executeQuery,
        signUp,
        signIn,
      })
      const asked = recordRequests(page)

      // WHEN: Inès opens the console
      await signIn({ email: READER_ADMIN.email, password: READER_ADMIN.password })
      await page.goto('/')
      const myApps = page.getByRole('navigation', { name: 'My apps' })

      // THEN: the group lists her app, and not Bob's
      await expect(myApps.getByRole('link', { name: 'Harbor console' })).toBeVisible()
      await expect(myApps.getByRole('link', { name: 'Bob storefront' })).toHaveCount(0)

      // AND: the served page carries her id where the reference was written,
      // and the reference itself never leaves the server
      const html = await (await page.request.get('/')).text()
      expect(html).toContain(inesId)
      expect(html).not.toContain('$currentUser')
      expect(asked.some((url) => url.includes(inesId))).toBe(true)
      expect(asked.filter((url) => url.includes('$currentUser'))).toEqual([])

      // WHEN: Bob opens the same console
      await page.context().clearCookies()
      await signIn({ email: READER_MEMBER.email, password: READER_MEMBER.password })
      await page.goto('/')

      // THEN: the group follows the reader — his app, and not hers
      await expect(myApps.getByRole('link', { name: 'Bob storefront' })).toBeVisible()
      await expect(myApps.getByRole('link', { name: 'Harbor console' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-023: an entry source query and a childrenSource query naming $currentUser.id are resolved the same way',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: the same console, whose Recent entry fetches the reader's apps
      // and whose Workspaces group opens each workspace onto the reader's apps,
      // both through the `owner:$currentUser.id` shorthand
      await seedReaderScopedConsole({ page, startServerWithSchema, executeQuery, signUp, signIn })
      const asked = recordRequests(page)

      // WHEN: Bob opens the console and expands Recent
      await signIn({ email: READER_MEMBER.email, password: READER_MEMBER.password })
      await page.goto('/')
      const sidebar = page.locator('#app-sidebar')
      await sidebar.getByRole('button', { name: 'Expand Recent' }).click()

      // THEN: Recent lists his app only
      await expect(sidebar.getByRole('link', { name: 'Bob storefront' })).toBeVisible()
      await expect(sidebar.getByRole('link', { name: 'Harbor console' })).toHaveCount(0)

      // WHEN: he expands the Studio workspace
      await sidebar.getByRole('button', { name: 'Expand Studio' }).click()

      // THEN: the workspace lists his app under it, and still not Inès's
      await expect(sidebar.getByRole('link', { name: 'Bob storefront' })).toHaveCount(2)
      await expect(sidebar.getByRole('link', { name: 'Harbor console' })).toHaveCount(0)

      // AND: no request ever named the reference
      expect(asked.length).toBeGreaterThan(0)
      expect(asked.filter((url) => url.includes('$currentUser'))).toEqual([])
    }
  )

  test(
    'APP-PAGES-SIDEBAR-GROUPS-024: an anonymous reader is sent no reference and lists nothing of anyone, and a reader signing in afterwards is not served the anonymous page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, signUp, signIn }) => {
      // GIVEN: the same console, opened first by a visitor signed in as nobody
      await seedReaderScopedConsole({ page, startServerWithSchema, executeQuery, signUp, signIn })
      const asked = recordRequests(page)

      // WHEN: the visitor opens it
      const response = await page.goto('/')

      // THEN: the page answers, and its authored entries are drawn (control)
      expect(response?.status()).toBe(200)
      await expect(page.locator('#app-sidebar').getByRole('link', { name: 'Recent' })).toBeVisible()

      // AND: the reader-scoped group lists no one's app, and no request — nor
      // the page — carries the reference as text
      const myApps = page.getByRole('navigation', { name: 'My apps' })
      await expect(myApps.getByRole('link', { name: 'Harbor console' })).toHaveCount(0)
      await expect(myApps.getByRole('link', { name: 'Bob storefront' })).toHaveCount(0)
      expect(asked.filter((url) => url.includes('$currentUser'))).toEqual([])
      const html = await (await page.request.get('/')).text()
      expect(html).not.toContain('$currentUser')

      // WHEN: Inès signs in and opens the same address
      await signIn({ email: READER_ADMIN.email, password: READER_ADMIN.password })
      await page.goto('/')

      // THEN: she is served her own resolution, not the anonymous one
      await expect(myApps.getByRole('link', { name: 'Harbor console' })).toBeVisible()
    }
  )
})
