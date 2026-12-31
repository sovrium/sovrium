/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Browser, BrowserContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `props`, `source.itemProps` and `childrenProps` — attributes
 * that make a sidebar row addressable by something other than its label.
 *
 * Source: src/domain/models/app/pages/components/component-types/layout/sidebar.ts
 * Source: src/domain/models/app/pages/sidebar-nav-validation.ts
 * Source: src/presentation/render/registry/sidebar-groups.tsx
 * Source: src/presentation/islands/navigation/sidebar-groups-island.tsx
 *
 * A nav entry carrying nothing but a label can only be reached BY that label, so
 * every assertion, analytics hook and operator runbook is coupled to display
 * copy — copy a translation, a rewording or a `$t:` key change moves out from
 * under all of them at once. A FETCHED entry is worse still: its label is
 * whatever the endpoint returned, so the row listing a table cannot be pointed
 * at until someone already knows which tables exist.
 *
 * `itemProps` fills `{field}` placeholders from the row, the same grammar
 * `hrefTemplate` uses two fields above it. Giving the same row a second spelling
 * would make the sidebar the one place in the config where one value is written
 * two ways.
 *
 * What a props bag may NOT set is the other half of the contract: `href`, the
 * classes, and the ARIA attributes the renderer computes have one owner each,
 * and a second one would be dropped in silence.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Sidebar Admin' }

/**
 * One authored entry named by a testid, one fetched group naming every row it
 * finds, and a disclosure naming both its list and its children. `products`
 * stands in for any collection whose members the config cannot enumerate.
 */
const addressableApp = {
  name: 'sidebar-entry-props-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [{ name: 'products', fields: [{ name: 'name', type: 'single-line-text' }] }],
  pages: [
    {
      id: 'shell',
      name: 'shell',
      path: '/',
      meta: { lang: 'en-US', title: 'Shell', description: 'Sidebar whose rows are addressable' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'Products',
              items: [
                {
                  label: 'All products',
                  href: '/products',
                  props: { 'data-testid': 'nav-products' },
                },
                {
                  label: 'Reports',
                  href: '/reports',
                  props: { 'data-testid': 'nav-reports' },
                  childrenProps: { 'data-testid': 'nav-reports-children' },
                  children: [
                    {
                      label: 'Monthly',
                      href: '/reports/monthly',
                      props: { 'data-testid': 'nav-reports-monthly' },
                    },
                  ],
                },
              ],
              source: {
                endpoint: '/api/tables/products/records',
                rowsKey: 'records',
                labelKey: 'name',
                hrefTemplate: '/products/{name}',
                itemProps: { 'data-testid': 'nav-product-{name}' },
              },
            },
          ],
        },
      ],
    },
  ],
} as const

/** A page carrying one sidebar, so a refusal case is one object rather than five lines. */
const withGroups = (name: string, groups: unknown) => ({
  name,
  pages: [
    {
      id: 'shell',
      name: 'shell',
      path: '/',
      meta: { lang: 'en-US', title: 'Shell', description: 'Shell' },
      components: [{ type: 'sidebar', props: { id: 'app-sidebar' }, groups }],
    },
  ],
})

test.describe('US-PAGES-NAVIGATION-SIDEBAR-ENTRY-PROPS: Sidebar Entry Props', () => {
  test(
    'APP-PAGES-SIDEBAR-ENTRY-PROPS-001: an authored entry carries its declared attributes on its own link',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: two authored entries, each naming itself
      await startServerWithSchema(addressableApp, { adminBootstrap: ADMIN })

      // WHEN: the page loads
      await page.goto('/')

      // THEN: each entry is reachable by its testid rather than by its label,
      // and the attribute is on the LINK — not on a wrapper, which would leave
      // the thing being clicked still unnamed
      await expect(page.getByTestId('nav-products')).toHaveAttribute('href', '/products')
      await expect(page.getByTestId('nav-products')).toHaveText('All products')
      await expect(page.getByTestId('nav-reports')).toHaveAttribute('href', '/reports')
    }
  )

  test(
    'APP-PAGES-SIDEBAR-ENTRY-PROPS-002: a fetched entry fills its {field} placeholders from its own row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn, executeQuery }) => {
      // GIVEN: two product rows behind a group that names each fetched entry
      await startServerWithSchema(addressableApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery([
        "INSERT INTO products (name) VALUES ('anvil')",
        "INSERT INTO products (name) VALUES ('bolt')",
      ])

      // WHEN: the page loads
      await page.goto('/')

      // THEN: each row is addressable by a name derived from the row itself.
      // A config file could not have written either testid: it does not know
      // what products exist.
      await expect(page.getByTestId('nav-product-anvil')).toHaveAttribute('href', '/products/anvil')
      await expect(page.getByTestId('nav-product-bolt')).toHaveAttribute('href', '/products/bolt')

      // AND: the placeholder was substituted rather than rendered literally
      await expect(page.getByTestId('nav-product-{name}')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-ENTRY-PROPS-003: a disclosure names its list and each of its children',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: an entry whose children each carry a testid, under a named list
      await startServerWithSchema(addressableApp, { adminBootstrap: ADMIN })

      // WHEN: the reader opens the disclosure
      await page.goto('/')
      await page.getByRole('button', { name: 'Expand Reports' }).click()

      // THEN: the LIST is addressable — a child's own testid names one row, and
      // nothing else names the set they belong to
      const children = page.getByTestId('nav-reports-children')
      await expect(children).toBeVisible()
      await expect(children.getByRole('link')).toHaveCount(1)

      // AND: the child row carries its own
      await expect(page.getByTestId('nav-reports-monthly')).toHaveAttribute(
        'href',
        '/reports/monthly'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-ENTRY-PROPS-004: a props key the renderer owns is refused at boot, naming the key and the entry',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: an entry trying to set the href its own field already states
      const boot = startServerWithSchema(
        withGroups('sidebar-owned-prop-app', [
          {
            label: 'Products',
            items: [{ label: 'All products', href: '/products', props: { href: '/elsewhere' } }],
          },
        ])
      )

      // THEN: the app refuses to start rather than picking a winner. Two owners
      // for one attribute means the loser is dropped in silence, which is the
      // failure a props bag surfaces worst.
      await expect(boot).rejects.toThrow(/"All products".*"href"/s)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-ENTRY-PROPS-005: a renderer-owned key in an itemProps template is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a fetched group trying to set aria-current on every row it
      // renders — which would mark every entry as the current page at once
      const boot = startServerWithSchema(
        withGroups('sidebar-owned-item-prop-app', [
          {
            label: 'Products',
            source: {
              endpoint: '/api/tables/products/records',
              rowsKey: 'records',
              labelKey: 'name',
              hrefTemplate: '/products/{name}',
              itemProps: { 'aria-current': 'page' },
            },
          },
        ])
      )

      // THEN: the app refuses to start, naming the field and the key
      await expect(boot).rejects.toThrow(/itemProps.*"aria-current"/s)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-ENTRY-PROPS-REGRESSION: every sidebar row is addressable by a name display copy cannot move',
    { tag: ['@regression', '@domain:pages'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      signIn,
      executeQuery,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
    }) => {
      await startServerWithSchema(addressableApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })
      await executeQuery(["INSERT INTO products (name) VALUES ('anvil')"])
      await page.goto('/')

      await test.step('APP-PAGES-SIDEBAR-ENTRY-PROPS-001: an authored entry carries its attributes on its link', async () => {
        await expect(page.getByTestId('nav-products')).toHaveAttribute('href', '/products')
        await expect(page.getByTestId('nav-products')).toHaveText('All products')
      })

      await test.step('APP-PAGES-SIDEBAR-ENTRY-PROPS-002: a fetched entry fills its placeholders from its row', async () => {
        await expect(page.getByTestId('nav-product-anvil')).toHaveAttribute(
          'href',
          '/products/anvil'
        )
        await expect(page.getByTestId('nav-product-{name}')).toHaveCount(0)
      })

      await test.step('APP-PAGES-SIDEBAR-ENTRY-PROPS-003: a disclosure names its list and its children', async () => {
        await page.getByRole('button', { name: 'Expand Reports' }).click()
        await expect(page.getByTestId('nav-reports-children').getByRole('link')).toHaveCount(1)
        await expect(page.getByTestId('nav-reports-monthly')).toHaveAttribute(
          'href',
          '/reports/monthly'
        )
      })

      {
        // ── Story: APP-PAGES-SIDEBAR-ENTRY-PROPS-ACTION-REGRESSION (-006). It runs before -004 and
        // -005, whose boots are meant to fail.
        await test.step('APP-PAGES-SIDEBAR-ENTRY-PROPS-ACTION-REGRESSION: a project lead opens a project settings from the action beside its entry — APP-PAGES-SIDEBAR-ENTRY-PROPS-006: the action opens the settings', async () => {
          await startServerWithSchema(entryActionApp, { freshDatabase: true })
          await page.goto('/projects/harbour')
          await page
            .locator('#workspace-sidebar')
            .getByRole('link', { name: 'Harbour renovation settings' })
            .click()
          await expect(page).toHaveURL('/projects/harbour/settings')
        })
      }

      await test.step('APP-PAGES-SIDEBAR-ENTRY-PROPS-004: a renderer-owned entry prop is refused at boot', async () => {
        await expect(
          startServerWithSchema(
            withGroups('sidebar-owned-prop-regression-app', [
              {
                label: 'Products',
                items: [
                  { label: 'All products', href: '/products', props: { href: '/elsewhere' } },
                ],
              },
            ])
          )
        ).rejects.toThrow(/"All products".*"href"/s)
      })

      await test.step('APP-PAGES-SIDEBAR-ENTRY-PROPS-005: a renderer-owned itemProps key is refused at boot', async () => {
        await expect(
          startServerWithSchema(
            withGroups('sidebar-owned-item-prop-regression-app', [
              {
                label: 'Products',
                source: {
                  endpoint: '/api/tables/products/records',
                  rowsKey: 'records',
                  labelKey: 'name',
                  hrefTemplate: '/products/{name}',
                  itemProps: { 'aria-current': 'page' },
                },
              },
            ])
          )
        ).rejects.toThrow(/itemProps.*"aria-current"/s)
      })

      await test.step('APP-PAGES-SIDEBAR-ENTRY-PROPS-010: an icon written out that is neither a Lucide name nor one emoji is refused at boot', async () => {
        await expect(
          startServerWithSchema(
            withGroups('sidebar-source-bad-icon-regression-app', [
              {
                label: 'Spaces',
                source: {
                  endpoint: '/api/tables/products/records',
                  rowsKey: 'records',
                  labelKey: 'name',
                  hrefTemplate: '/spaces/{id}',
                  icon: 'Not an icon!',
                },
              },
            ])
          )
        ).rejects.toThrow(/"Not an icon!".*Lucide icon name/s)
      })

      // The community app boots once per step: each walks its own spaces.
      const community: CommunityFixtures = {
        page,
        executeQuery,
        createAuthenticatedAdmin,
        startServerWithSchema: (schema, options) =>
          startServerWithSchema(schema, { ...options, freshDatabase: true }),
      }

      await test.step('APP-PAGES-SIDEBAR-ENTRY-PROPS-007: each fetched entry draws the icon its row names', async () => {
        await expectRowIcons(community)
      })

      await test.step('APP-PAGES-SIDEBAR-ENTRY-PROPS-008: each fetched entry draws the badge its row fills, none at 0', async () => {
        await expectRowBadges(community)
      })

      await test.step('APP-PAGES-SIDEBAR-ENTRY-PROPS-009: an unread-count badge drops for the reader only', async () => {
        await expectUnreadBadgePerReader({
          ...community,
          browser,
          request,
          createAuthenticatedMember,
        })
      })
    }
  )
})

// ── An action beside an entry ─────────
//
// A nav entry takes `menuAction: { icon, label, href | action }` — shadcn's SidebarMenuAction, the
// same shape as a group's `action` (Reference: shadcn/ui Sidebar).

/** A projects sidebar whose Harbour entry carries a settings action. */
const entryActionApp = {
  name: 'sidebar-entry-action-app',
  pages: [
    {
      id: 'harbour',
      name: 'harbour',
      path: '/projects/harbour',
      meta: { lang: 'en-US', title: 'Harbour renovation', description: 'A project' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'workspace-sidebar' },
          groups: [
            {
              label: 'Projects',
              items: [
                {
                  label: 'Harbour renovation',
                  href: '/projects/harbour',
                  menuAction: {
                    icon: 'settings',
                    label: 'Harbour renovation settings',
                    href: '/projects/harbour/settings',
                  },
                },
                { label: 'Library extension', href: '/projects/library' },
              ],
            },
          ],
        } as unknown,
      ],
    },
    {
      id: 'harbour-settings',
      name: 'harbour-settings',
      path: '/projects/harbour/settings',
      meta: { lang: 'en-US', title: 'Settings', description: 'Project settings' },
      components: [{ type: 'text', element: 'h1', content: 'Harbour renovation settings' }],
    },
  ],
}

test.describe('US-PAGES-NAVIGATION-SIDEBAR-ENTRY-PROPS: an action beside an entry', () => {
  test(
    'APP-PAGES-SIDEBAR-ENTRY-PROPS-006: menuAction draws a named icon control on the entry row that goes where the action says, not where the entry links',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: The Harbour entry with a settings action, beside a plain entry
      await startServerWithSchema(entryActionApp)
      await page.goto('/projects/harbour')
      const sidebar = page.locator('#workspace-sidebar')
      const entry = sidebar.getByRole('link', { name: 'Harbour renovation', exact: true })
      const action = sidebar.getByRole('link', { name: 'Harbour renovation settings' })

      // THEN: The action is an icon on the entry's row, to the right of its label …
      await expect(action.locator('svg')).toBeVisible()
      const entryBox = await entry.boundingBox()
      const actionBox = await action.boundingBox()
      expect(entryBox && actionBox).toBeTruthy()
      if (!entryBox || !actionBox) return
      expect(actionBox.y).toBeLessThan(entryBox.y + entryBox.height)
      expect(actionBox.x + actionBox.width).toBeGreaterThan(entryBox.x + entryBox.width / 2)

      // … and the plain entry beside it carries none
      await expect(sidebar.getByRole('link', { name: /Library extension settings/ })).toHaveCount(0)

      // WHEN: The reader presses the action
      await action.click()

      // THEN: The settings page opened, not the project the entry links to
      await expect(page).toHaveURL('/projects/harbour/settings')
      await expect(page.getByRole('heading', { name: 'Harbour renovation settings' })).toBeVisible()
    }
  )
})

// ── An icon and a badge on each fetched entry ────────────────────
//
// A sidebar fed from records — a community's spaces, a team's channels — gives each entry its own
// icon and its own count. `icon` and `badge` fill from the row with `hrefTemplate`'s `{field}`
// grammar, and `badge: '{unreadCount}'` reads the reader's OWN unread count a `readState`
// relationship gives the row, so it drops for the member who read the space and for no one else.

const SPACE_PASSWORD = 'CommunitySpaces2026!'
const SPACE_ADMIN = {
  email: 'ines.ferrand@commune.example',
  password: SPACE_PASSWORD,
  name: 'Inès Ferrand',
}
const SPACE_LEA = {
  email: 'lea.garnier@commune.example',
  password: SPACE_PASSWORD,
  name: 'Léa Garnier',
}
const SPACE_THEO = {
  email: 'theo.lemaire@commune.example',
  password: SPACE_PASSWORD,
  name: 'Théo Lemaire',
}

/**
 * A community whose sidebar lists its spaces from the `spaces` table, each with
 * the icon its row names and the reader's unread count, beside the count of
 * open questions a moderator keeps by hand.
 */
const communityApp = {
  name: 'community-spaces',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'spaces',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'emoji', type: 'single-line-text' as const },
        { id: 3, name: 'open_questions', type: 'integer' as const },
      ],
      permissions: { read: ['admin', 'member'] as const, create: ['admin'] as const },
    },
    {
      id: 2,
      name: 'messages',
      fields: [
        { id: 1, name: 'body', type: 'long-text' as const, required: true },
        {
          id: 2,
          name: 'space',
          type: 'relationship' as const,
          relatedTable: 'spaces',
          relationType: 'many-to-one' as const,
          readState: true,
        },
      ],
      permissions: { read: ['admin', 'member'] as const, create: ['admin', 'member'] as const },
    },
  ],
  pages: [
    {
      id: 'home',
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Community', description: 'The spaces of the community' },
      components: [
        {
          type: 'sidebar' as const,
          props: { id: 'community-sidebar' },
          groups: [
            {
              label: 'Spaces',
              source: {
                endpoint: '/api/tables/spaces/records',
                rowsKey: 'records',
                labelKey: 'name',
                hrefTemplate: '/spaces/{id}',
                itemProps: { 'data-testid': 'nav-space-{name}' },
                icon: '{emoji}',
                badge: '{unreadCount}',
              },
            },
            {
              label: 'Open questions',
              source: {
                endpoint: '/api/tables/spaces/records',
                rowsKey: 'records',
                labelKey: 'name',
                hrefTemplate: '/spaces/{id}/questions',
                itemProps: { 'data-testid': 'nav-questions-{name}' },
                badge: '{open_questions}',
              },
            },
          ],
        },
      ],
    },
  ],
}

/** A second person's browser on the same server, signed in as `credentials`. */
const openSpacesContext = async (
  browser: Browser,
  page: Page,
  credentials: { readonly email: string; readonly password: string }
): Promise<BrowserContext> => {
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: credentials.email, password: credentials.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return context
}

/** The badge drawn on one fetched entry, located by the entry's testid. */
const badgeOf = (page: Page, testId: string) =>
  page.getByTestId(testId).locator('[data-slot="sidebar-menu-badge"]')

/** Every fixture a test receives. */
type TestFixtures = Parameters<Parameters<typeof test>[2]>[0]

/** What the community bodies need from the test. */
type CommunityFixtures = Pick<
  TestFixtures,
  'page' | 'startServerWithSchema' | 'createAuthenticatedAdmin' | 'executeQuery'
>

/** What the unread-count body needs besides: a second reader's browser and member. */
type ReadersFixtures = CommunityFixtures &
  Pick<TestFixtures, 'browser' | 'request' | 'createAuthenticatedMember'>

/** The body of APP-PAGES-SIDEBAR-ENTRY-PROPS-007, walked by its @spec and the regression. */
async function expectRowIcons({
  page,
  startServerWithSchema,
  createAuthenticatedAdmin,
  executeQuery,
}: CommunityFixtures) {
  // GIVEN: three spaces — Design with an emoji, Engineering with a Lucide
  // name, and Lobby whose value is neither
  await startServerWithSchema(communityApp)
  await createAuthenticatedAdmin(SPACE_ADMIN)
  await executeQuery([
    "INSERT INTO spaces (id, name, emoji, open_questions) VALUES (1, 'Design', '🎨', 0)",
    "INSERT INTO spaces (id, name, emoji, open_questions) VALUES (2, 'Engineering', 'code', 0)",
    "INSERT INTO spaces (id, name, emoji, open_questions) VALUES (3, 'Lobby', 'not an icon!', 0)",
  ])

  // WHEN: the admin opens the community
  await page.goto('/')

  // THEN: Design shows its emoji before its label, and the emoji does not
  // become part of the entry's name
  const design = page.getByTestId('nav-space-Design')
  await expect(design).toContainText('🎨')
  // (the open-questions group lists a second Design link, so the name is
  // read off this entry rather than looked up by role)
  await expect(design).toHaveAccessibleName('Design')

  // AND: Engineering draws the Lucide icon its row names
  await expect(page.getByTestId('nav-space-Engineering').locator('svg')).toHaveCount(1)
  await expect(page.getByTestId('nav-space-Engineering')).not.toContainText('code')

  // AND: Lobby draws no icon, and its value is not written out as text
  await expect(page.getByTestId('nav-space-Lobby')).toHaveText('Lobby')
  await expect(page.getByTestId('nav-space-Lobby').locator('svg')).toHaveCount(0)
}

/** The body of APP-PAGES-SIDEBAR-ENTRY-PROPS-008, walked by its @spec and the regression. */
async function expectRowBadges({
  page,
  startServerWithSchema,
  createAuthenticatedAdmin,
  executeQuery,
}: CommunityFixtures) {
  // GIVEN: Design has three open questions and Engineering none
  await startServerWithSchema(communityApp)
  await createAuthenticatedAdmin(SPACE_ADMIN)
  await executeQuery([
    "INSERT INTO spaces (id, name, emoji, open_questions) VALUES (1, 'Design', '🎨', 3)",
    "INSERT INTO spaces (id, name, emoji, open_questions) VALUES (2, 'Engineering', 'code', 0)",
  ])

  // WHEN: the admin opens the community
  await page.goto('/')

  // THEN: the open-questions entry of Design carries a badge reading 3
  await expect(badgeOf(page, 'nav-questions-Design')).toHaveText('3')

  // AND: Engineering, at 0, carries no badge at all — not an empty pill
  await expect(page.getByTestId('nav-questions-Engineering')).toBeVisible()
  await expect(badgeOf(page, 'nav-questions-Engineering')).toHaveCount(0)
}

/** The body of APP-PAGES-SIDEBAR-ENTRY-PROPS-009, walked by its @spec and the regression. */
async function expectUnreadBadgePerReader({
  page,
  browser,
  request,
  startServerWithSchema,
  createAuthenticatedAdmin,
  createAuthenticatedMember,
  executeQuery,
}: ReadersFixtures) {
  // GIVEN: Inès posts three messages in Design, while Léa and Théo are members
  await startServerWithSchema(communityApp)
  await createAuthenticatedAdmin(SPACE_ADMIN)
  await executeQuery([
    "INSERT INTO spaces (id, name, emoji, open_questions) VALUES (1, 'Design', '🎨', 0)",
    "INSERT INTO spaces (id, name, emoji, open_questions) VALUES (2, 'Engineering', 'code', 0)",
  ])
  for (const body of ['New palette is up', 'Feedback by Friday', 'Mock-ups v2']) {
    const posted = await request.post('/api/tables/messages/records', {
      data: { fields: { body, space: 1 } },
    })
    expect(posted.status(), await posted.text()).toBe(201)
  }
  await createAuthenticatedMember(SPACE_THEO)
  await createAuthenticatedMember(SPACE_LEA)

  // AND: both see three unread messages in Design and none in Engineering
  await page.goto('/')
  await expect(badgeOf(page, 'nav-space-Design')).toHaveText('3')
  await expect(badgeOf(page, 'nav-space-Engineering')).toHaveCount(0)
  const theo = await openSpacesContext(browser, page, SPACE_THEO)
  const theoPage = await theo.newPage()
  await theoPage.goto('/')
  await expect(badgeOf(theoPage, 'nav-space-Design')).toHaveText('3')

  // WHEN: Léa reads Design
  const read = await page.request.post('/api/tables/spaces/records/1/read')
  expect(read.status(), await read.text()).toBe(200)

  // THEN: her Design badge is gone
  await page.reload()
  await expect(page.getByTestId('nav-space-Design')).toBeVisible()
  await expect(badgeOf(page, 'nav-space-Design')).toHaveCount(0)

  // AND: Théo, who read nothing, still sees three
  await theoPage.reload()
  await expect(badgeOf(theoPage, 'nav-space-Design')).toHaveText('3')
  await theo.close()
}

test.describe('US-PAGES-NAVIGATION-SIDEBAR-ENTRY-PROPS: an icon and a badge on each fetched entry', () => {
  test(
    'APP-PAGES-SIDEBAR-ENTRY-PROPS-007: each fetched entry draws the icon its row names, an emoji or a Lucide icon, and a row naming neither draws no icon',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: three spaces naming an emoji, a Lucide icon and neither
      // WHEN: the admin opens the community
      // THEN: each row draws the icon it names, Lobby none
      await expectRowIcons({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(page.getByTestId('nav-space-Lobby').locator('svg')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-ENTRY-PROPS-008: each fetched entry draws the badge its row fills, and a row whose value is 0 draws none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: Design with three open questions, Engineering with none
      // WHEN: the admin opens the community
      // THEN: Design carries a badge reading 3, Engineering none
      await expectRowBadges({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(badgeOf(page, 'nav-questions-Design')).toHaveText('3')
    }
  )

  test(
    "APP-PAGES-SIDEBAR-ENTRY-PROPS-009: a badge bound to the reader's unread count drops for the member who read the space, and only for her",
    { tag: ['@spec', '@domain:pages'] },
    async ({
      page,
      browser,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedMember,
      executeQuery,
    }) => {
      // GIVEN: three unread messages in Design for Léa and Théo
      // WHEN: Léa reads Design
      // THEN: her badge is gone while Théo still sees three
      await expectUnreadBadgePerReader({
        page,
        browser,
        request,
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        executeQuery,
      })
      // The workflow ends on its last assertion, repeated here as the spec's own.
      await expect(badgeOf(page, 'nav-space-Design')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-ENTRY-PROPS-010: an icon written out that is neither a Lucide name nor one emoji is refused at boot, naming the value',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a spaces group whose icon is written out as a sentence
      const boot = startServerWithSchema(
        withGroups('sidebar-source-bad-icon-app', [
          {
            label: 'Spaces',
            source: {
              endpoint: '/api/tables/products/records',
              rowsKey: 'records',
              labelKey: 'name',
              hrefTemplate: '/spaces/{id}',
              icon: 'Not an icon!',
            },
          },
        ])
      )

      // WHEN: the server reads the config
      // THEN: it refuses it, naming the value and what an icon may be
      await expect(boot).rejects.toThrow(/"Not an icon!".*Lucide icon name/s)
    }
  )
})
