/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Locator } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `sidebar.groups[].landmark` and `headingLevel` — several headed
 * SECTIONS inside one named navigation landmark.
 *
 * Source: src/domain/models/app/pages/components/component-types/layout/sidebar.ts
 * Source: src/domain/models/app/pages/sidebar-nav-validation.ts
 * Source: src/presentation/render/registry/sidebar-groups.tsx
 *
 * A group is its own navigation landmark, named by its own label. That is right
 * when the groups are unrelated, and wrong when several of them are subdivisions
 * of ONE navigation: a reader cycling landmarks meets four "navigation"s where
 * the author meant one holding four headings, and has to enter each to find out
 * which is which.
 *
 * `landmark` says which named landmark a group belongs to; `headingLevel` turns
 * its label into a real heading rather than a landmark's name. The two are
 * separate options because they answer different questions — "which landmark am
 * I in" and "how is my own label announced" — and because a group declaring
 * NEITHER must keep rendering exactly as it always has, which
 * `APP-PAGES-SIDEBAR-SECTIONS-003` is here to hold.
 */

/**
 * Two landmarks over four groups — the shape an operator console converges on:
 * one navigation for the data destinations, subdivided by heading, and a second
 * one beside it for a different kind of destination entirely.
 */
const sectionedApp = {
  name: 'sidebar-sections-app',
  pages: [
    {
      id: 'shell',
      name: 'shell',
      path: '/',
      meta: { lang: 'en-US', title: 'Shell', description: 'Sidebar with headed sections' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'app-sidebar' },
          groups: [
            {
              label: 'Application',
              landmark: 'Data',
              headingLevel: 2,
              items: [
                { label: 'Records', href: '/tables' },
                { label: 'Submissions', href: '/forms' },
              ],
            },
            {
              label: 'System',
              landmark: 'Data',
              headingLevel: 2,
              items: [{ label: 'Users', href: '/users' }],
            },
            {
              label: 'Developers',
              landmark: 'Developers',
              headingLevel: 2,
              items: [{ label: 'API', href: '/api-docs' }],
            },
            {
              label: 'Overview',
              items: [{ label: 'Home', href: '/' }],
            },
          ],
        },
      ],
    },
  ],
} as const

/** A sidebar that declares no `landmark`. */
const unsectionedApp = {
  name: 'sidebar-unsectioned-app',
  pages: [
    {
      id: 'shell',
      name: 'shell',
      path: '/',
      meta: { lang: 'en-US', title: 'Shell', description: 'Sidebar of plain groups' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'app-sidebar' },
          groups: [
            { label: 'Overview', items: [{ label: 'Home', href: '/' }] },
            { label: 'Settings', items: [{ label: 'Profile', href: '/profile' }] },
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

test.describe('US-PAGES-NAVIGATION-SIDEBAR-SECTIONS: Sidebar Landmarks and Sections', () => {
  test(
    'APP-PAGES-SIDEBAR-SECTIONS-001: groups sharing a landmark render as ONE navigation holding all their entries',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: two groups declaring the same landmark, and a third declaring another
      await startServerWithSchema(sectionedApp)

      // WHEN: the page loads
      await page.goto('/')

      // THEN: "Data" is ONE landmark carrying the entries of both its groups —
      // the reader meets it once, not once per subdivision
      const data = page.getByRole('navigation', { name: 'Data' })
      await expect(data).toHaveCount(1)
      await expect(data.getByRole('link', { name: 'Records' })).toHaveAttribute('href', '/tables')
      await expect(data.getByRole('link', { name: 'Submissions' })).toHaveAttribute(
        'href',
        '/forms'
      )
      await expect(data.getByRole('link', { name: 'Users' })).toHaveAttribute('href', '/users')

      // AND: neither group opened a landmark of its own
      await expect(page.getByRole('navigation', { name: 'Application' })).toHaveCount(0)
      await expect(page.getByRole('navigation', { name: 'System' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-SECTIONS-002: a group with headingLevel announces its label as a real heading',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: both groups of the Data landmark declare headingLevel 2
      await startServerWithSchema(sectionedApp)

      // WHEN: the page loads
      await page.goto('/')

      // THEN: each section label is a heading of the declared level. A styled
      // paragraph looks the same and is not reachable by a heading-navigation
      // key, which is the whole point of subdividing a landmark at all.
      const data = page.getByRole('navigation', { name: 'Data' })
      await expect(data.getByRole('heading', { name: 'Application', level: 2 })).toBeVisible()
      await expect(data.getByRole('heading', { name: 'System', level: 2 })).toBeVisible()

      // AND: the headings order the sections as declared
      await expect(data.getByRole('heading')).toHaveText(['Application', 'System'])
    }
  )

  test(
    'APP-PAGES-SIDEBAR-SECTIONS-003: a group declaring neither renders exactly as it always has',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sidebar whose groups declare neither landmark nor headingLevel
      await startServerWithSchema(unsectionedApp)

      // WHEN: the page loads
      await page.goto('/')

      // THEN: each group is its own landmark named by its own label — the default
      await expect(page.getByRole('navigation', { name: 'Overview' })).toHaveCount(1)
      await expect(page.getByRole('navigation', { name: 'Settings' })).toHaveCount(1)

      // AND: the group label is still NOT a heading. Promoting it would announce
      // the same words twice — once as the landmark's name, once as a heading.
      await expect(page.locator('#app-sidebar').getByRole('heading')).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-SECTIONS-004: two landmarks stay separate, each holding only its own sections',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a Data landmark of two sections, a Developers landmark of one, and
      // an unlandmarked group beside them
      await startServerWithSchema(sectionedApp)

      // WHEN: the page loads
      await page.goto('/')

      // THEN: each landmark holds its own entries and no others
      await expect(page.getByRole('navigation', { name: 'Data' }).getByRole('link')).toHaveCount(3)

      const developers = page.getByRole('navigation', { name: 'Developers' })
      await expect(developers.getByRole('link', { name: 'API' })).toBeVisible()
      await expect(developers.getByRole('link', { name: 'Records' })).toHaveCount(0)

      // AND: the group declaring no landmark is still its own, alongside them
      await expect(
        page.getByRole('navigation', { name: 'Overview' }).getByRole('link', { name: 'Home' })
      ).toBeVisible()
    }
  )

  test(
    'APP-PAGES-SIDEBAR-SECTIONS-005: headingLevel outside a landmark is refused at boot, naming the group',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a lone group asking for a heading it does not need — it is
      // already named by its own landmark, so the heading would say it twice
      const boot = startServerWithSchema(
        withGroups('sidebar-orphan-heading-app', [
          { label: 'Application', headingLevel: 2, items: [{ label: 'Records', href: '/tables' }] },
        ])
      )

      // THEN: the app refuses to start, naming the group and the field
      await expect(boot).rejects.toThrow(/"Application".*headingLevel/s)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-SECTIONS-006: groups of one landmark split by another are refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a landmark reopened after a different one closed it. Wrapping
      // these into one nav would silently reorder a navigation the author wrote
      // in a deliberate order.
      const boot = startServerWithSchema(
        withGroups('sidebar-split-landmark-app', [
          {
            label: 'Application',
            landmark: 'Data',
            items: [{ label: 'Records', href: '/tables' }],
          },
          { label: 'Developers', landmark: 'Developers', items: [{ label: 'API', href: '/api' }] },
          { label: 'System', landmark: 'Data', items: [{ label: 'Users', href: '/users' }] },
        ])
      )

      // THEN: the app refuses to start, naming the group that reopened the landmark
      await expect(boot).rejects.toThrow(/"System".*"Data"/s)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-SECTIONS-007: a landmark name a self-landmarked group already answers to is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: two navigation landmarks that would both be named "Data" —
      // a reader cycling landmarks meets "navigation, Data" twice and cannot
      // tell which one holds what
      const boot = startServerWithSchema(
        withGroups('sidebar-landmark-collision-app', [
          {
            label: 'Application',
            landmark: 'Data',
            items: [{ label: 'Records', href: '/tables' }],
          },
          { label: 'Data', items: [{ label: 'Users', href: '/users' }] },
        ])
      )

      // THEN: the app refuses to start, saying what the collision costs
      await expect(boot).rejects.toThrow(/cannot share an accessible name/)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-SECTIONS-REGRESSION: a sidebar subdivides one navigation into headed sections while plain groups keep their own',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      await startServerWithSchema(sectionedApp)
      await page.goto('/')

      await test.step('APP-PAGES-SIDEBAR-SECTIONS-001: groups sharing a landmark render as one navigation', async () => {
        const data = page.getByRole('navigation', { name: 'Data' })
        await expect(data).toHaveCount(1)
        await expect(data.getByRole('link', { name: 'Users' })).toHaveAttribute('href', '/users')
        await expect(page.getByRole('navigation', { name: 'Application' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-SIDEBAR-SECTIONS-002: each section label is a real heading', async () => {
        const data = page.getByRole('navigation', { name: 'Data' })
        await expect(data.getByRole('heading', { name: 'Application', level: 2 })).toBeVisible()
        await expect(data.getByRole('heading')).toHaveText(['Application', 'System'])
      })

      await test.step('APP-PAGES-SIDEBAR-SECTIONS-004: a second landmark holds only its own entries', async () => {
        const developers = page.getByRole('navigation', { name: 'Developers' })
        await expect(developers.getByRole('link', { name: 'API' })).toBeVisible()
        await expect(developers.getByRole('link', { name: 'Records' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-SIDEBAR-SECTIONS-003: a group declaring neither keeps its own landmark and no heading', async () => {
        await startServerWithSchema(unsectionedApp)
        await page.goto('/')
        await expect(page.getByRole('navigation', { name: 'Overview' })).toHaveCount(1)
        await expect(page.locator('#app-sidebar').getByRole('heading')).toHaveCount(0)
      })

      await test.step('APP-PAGES-SIDEBAR-SECTIONS-005: headingLevel outside a landmark is refused at boot', async () => {
        await expect(
          startServerWithSchema(
            withGroups('sidebar-orphan-heading-regression-app', [
              { label: 'Application', headingLevel: 2, items: [{ label: 'A', href: '/a' }] },
            ])
          )
        ).rejects.toThrow(/"Application".*headingLevel/s)
      })

      {
        // ── Story: APP-PAGES-SIDEBAR-SECTIONS-FRAME-REGRESSION (-008). It runs before -006 and
        // -007, whose boots are meant to fail.
        await test.step('APP-PAGES-SIDEBAR-SECTIONS-FRAME-REGRESSION: a member switches workspace from the sidebar header and opens her account from its footer — APP-PAGES-SIDEBAR-SECTIONS-008: the header and footer frame the groups', async () => {
          await startServerWithSchema(framedSidebarApp, { freshDatabase: true })
          await page.goto('/inbox')
          const sidebar = page.locator('#workspace-sidebar')
          await expect(
            sidebar.locator('[data-sidebar="header"]').getByRole('button', {
              name: 'Atelier Dufour workspace',
            })
          ).toBeVisible()
          await expect(
            sidebar.locator('[data-sidebar="footer"]').getByRole('button', {
              name: 'Léa Moreau — account',
            })
          ).toBeVisible()
        })

        await test.step('APP-PAGES-SIDEBAR-SECTIONS-009: a long navigation scrolls between a header and a footer that stay in view', async () => {
          await page.setViewportSize({ width: 1280, height: 640 })
          await startServerWithSchema(longFramedSidebarApp, { freshDatabase: true })
          await page.goto('/inbox')
          const sidebar = page.locator('#workspace-sidebar')
          const content = sidebar.locator('[data-slot="sidebar-content"]')
          expect(await overflows(content)).toBe(true)
          expect(await drawsEdgeFade(content)).toBe(true)
          const lastEntry = sidebar.getByRole('link', { name: 'Partners file 12' })
          await lastEntry.scrollIntoViewIfNeeded()
          await expect(lastEntry).toBeInViewport()
          await expect(
            sidebar.locator('[data-sidebar="footer"]').getByRole('button', {
              name: 'Léa Moreau — account',
            })
          ).toBeInViewport()
          await page.setViewportSize({ width: 1280, height: 720 })
        })

        await test.step('APP-PAGES-SIDEBAR-SECTIONS-010: a sidebar in the layout holds the screen and stays in view — APP-PAGES-SIDEBAR-SECTIONS-011: classes name its inner panel', async () => {
          // One boot for both: the side-by-side page, its sidebar given an inner class
          const row = sideBySideFramedApp.pages[0]!.components[0] as {
            readonly children: readonly unknown[]
          }
          await startServerWithSchema(
            {
              ...sideBySideFramedApp,
              pages: [
                {
                  ...sideBySideFramedApp.pages[0]!,
                  components: [
                    {
                      ...row,
                      children: [
                        innerClassedSidebarApp.pages[0]!.components[0],
                        ...row.children.slice(1),
                      ],
                    },
                  ],
                },
              ],
            },
            { freshDatabase: true }
          )
          await page.goto('/inbox')
          const sidebar = page.locator('#workspace-sidebar')
          const inner = sidebar.locator('[data-slot="sidebar-inner"]')
          const account = sidebar
            .locator('[data-sidebar="footer"]')
            .getByRole('button', { name: 'Léa Moreau — account' })
          expect((await inner.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(718)
          expect(await bottomOf(account)).toBeGreaterThan(720 - 64)
          await page.mouse.move(900, 360)
          await page.mouse.wheel(0, 2400)
          await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1000)
          await expect(account).toBeInViewport()
          await expect(inner).toHaveClass(/(^|\s)border-r-4(\s|$)/)
          await expect(sidebar).not.toHaveClass(/(^|\s)border-r-4(\s|$)/)
        })

        await test.step('APP-PAGES-SIDEBAR-SECTIONS-012: the current entry below the sidebar fold is scrolled into the sidebar view on load, without scrolling the page', async () => {
          await page.setViewportSize({ width: 1280, height: 800 })
          await startServerWithSchema(deepCurrentSidebarApp, { freshDatabase: true })
          await page.goto('/partners/11')
          const sidebar = page.locator('#workspace-sidebar')
          const current = sidebar.locator('[aria-current="page"]')
          await expect(current).toHaveAccessibleName('Partners file 11')
          expect(await overflows(sidebar.locator('[data-slot="sidebar-content"]'))).toBe(true)
          await expect
            .poll(() =>
              current.evaluate((entry) => {
                const region = entry.closest('[data-slot="sidebar-content"]')
                if (region === null) return false
                const box = entry.getBoundingClientRect()
                const view = region.getBoundingClientRect()
                return box.top >= view.top - 1 && box.bottom <= view.bottom + 1
              })
            )
            .toBe(true)
          expect(await page.evaluate(() => window.scrollY)).toBe(0)
          await page.setViewportSize({ width: 1280, height: 720 })
        })

        await test.step('APP-PAGES-SIDEBAR-SECTIONS-013: a footer link to the page being read is marked current, on a load and after a swap', async () => {
          await startServerWithSchema(footerLinksApp, { freshDatabase: true })
          const footer = page.locator('#directory-sidebar [data-sidebar="footer"]')
          const footerLink = (name: string) => footer.getByRole('link', { name, exact: true })
          await page.goto('/account')
          await expect(footerLink('Account')).toHaveAttribute('aria-current', 'page')
          await expect(footerLink('Account')).toHaveAttribute('data-active')
          await expect(footerLink('Billing')).not.toHaveAttribute('aria-current', 'page')
          await page.goto('/apps')
          await page.evaluate(() => {
            ;(window as unknown as { __footerMarker?: number }).__footerMarker = 1
          })
          await footerLink('Billing').click()
          await expect(page.getByRole('heading', { name: 'Billing', level: 1 })).toBeVisible()
          expect(
            await page.evaluate(
              () => (window as unknown as { __footerMarker?: number }).__footerMarker ?? null
            )
          ).toBe(1)
          await expect(footerLink('Billing')).toHaveAttribute('aria-current', 'page')
          await expect(page.locator('#directory-sidebar [aria-current="page"]')).toHaveCount(1)
        })
      }

      await test.step('APP-PAGES-SIDEBAR-SECTIONS-006: a split landmark run is refused at boot', async () => {
        await expect(
          startServerWithSchema(
            withGroups('sidebar-split-landmark-regression-app', [
              { label: 'Application', landmark: 'Data', items: [{ label: 'A', href: '/a' }] },
              { label: 'Developers', landmark: 'Developers', items: [{ label: 'B', href: '/b' }] },
              { label: 'System', landmark: 'Data', items: [{ label: 'C', href: '/c' }] },
            ])
          )
        ).rejects.toThrow(/"System".*"Data"/s)
      })

      await test.step('APP-PAGES-SIDEBAR-SECTIONS-007: a colliding landmark name is refused at boot', async () => {
        await expect(
          startServerWithSchema(
            withGroups('sidebar-landmark-collision-regression-app', [
              { label: 'Application', landmark: 'Data', items: [{ label: 'A', href: '/a' }] },
              { label: 'Data', items: [{ label: 'B', href: '/b' }] },
            ])
          )
        ).rejects.toThrow(/cannot share an accessible name/)
      })
    }
  )
})

// ── A header and a footer around the groups
//
// `sidebar` takes `header` and `footer`, two component arrays drawn in shadcn's SidebarHeader and
// SidebarFooter, above and below the groups (Reference: shadcn/ui Sidebar). Placement is read from
// measured boxes; the slots from shadcn's `data-sidebar="header"` and `data-sidebar="footer"`.

/** A workspace sidebar with a switcher in its header and the account in its footer. */
const framedSidebarApp = {
  name: 'sidebar-header-footer-app',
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
          header: [{ type: 'button', variant: 'ghost', label: 'Atelier Dufour workspace' }],
          groups: [
            {
              label: 'Workspace',
              items: [
                { label: 'Inbox', href: '/inbox' },
                { label: 'Projects', href: '/projects' },
              ],
            },
            { label: 'Reports', items: [{ label: 'Monthly', href: '/reports/monthly' }] },
          ],
          footer: [{ type: 'button', variant: 'ghost', label: 'Léa Moreau — account' }],
        } as unknown,
      ],
    },
  ],
}

/**
 * The same workspace sidebar with far more entries than a laptop screen holds:
 * three groups of twelve projects each, framed by the switcher and the account.
 */
const longFramedSidebarApp = {
  name: 'sidebar-long-framed-app',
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
          header: [{ type: 'button', variant: 'ghost', label: 'Atelier Dufour workspace' }],
          groups: ['Clients', 'Suppliers', 'Partners'].map((label) => ({
            label,
            items: Array.from({ length: 12 }, (_, index) => ({
              label: `${label} file ${String(index + 1)}`,
              href: `/${label.toLowerCase()}/${String(index + 1)}`,
            })),
          })),
          footer: [{ type: 'button', variant: 'ghost', label: 'Léa Moreau — account' }],
        } as unknown,
      ],
    },
  ],
}

/**
 * The framed workspace sidebar standing BESIDE its page, in a row, the way an
 * app lays a sidebar out: the inbox next to it is long enough to scroll.
 */
const sideBySideFramedApp = {
  name: 'sidebar-side-by-side-app',
  pages: [
    {
      ...framedSidebarApp.pages[0]!,
      components: [
        {
          type: 'flex',
          props: { className: 'flex' },
          children: [
            framedSidebarApp.pages[0]!.components[0],
            {
              type: 'container',
              props: { id: 'inbox-list' },
              children: Array.from({ length: 120 }, (_, index) => ({
                type: 'text',
                element: 'p',
                content: `Message ${String(index + 1)} — Delivery note from Atelier Dufour, week ${String((index % 52) + 1)}`,
              })),
            },
          ],
        } as unknown,
      ],
    },
  ],
}

/** The framed workspace sidebar whose inner panel is styled through `classes`. */
const innerClassedSidebarApp = {
  name: 'sidebar-inner-classes-app',
  pages: [
    {
      ...framedSidebarApp.pages[0]!,
      components: [
        {
          ...(framedSidebarApp.pages[0]!.components[0] as Record<string, unknown>),
          classes: { parts: { inner: 'border-r-4 border-sidebar-border' } },
        } as unknown,
      ],
    },
  ],
}

/** The bottom edge of an element, in viewport pixels. */
const bottomOf = async (element: Locator): Promise<number> => {
  const box = await element.boundingBox()
  return box === null ? -1 : box.y + box.height
}

/**
 * The same long sidebar served on the page of an entry near its END, so the
 * current row sits far below the sidebar's own fold when the page loads.
 */
const deepCurrentSidebarApp = {
  name: 'sidebar-deep-current-app',
  pages: [
    {
      id: 'partner-11',
      name: 'partner-11',
      path: '/partners/11',
      meta: { lang: 'en-US', title: 'Partners file 11', description: 'One partner file' },
      components: longFramedSidebarApp.pages[0]!.components,
    },
  ],
}

/**
 * True when the region signals that more lies beyond its edge: a mask fading
 * its edge, or a gradient drawn over it by a pseudo-element. The cue's exact
 * drawing is the recipe's; that it is drawn at all is the criterion.
 */
const drawsEdgeFade = (region: Locator): Promise<boolean> =>
  region.evaluate((element) => {
    const own = getComputedStyle(element)
    const mask = own.getPropertyValue('mask-image') || own.getPropertyValue('-webkit-mask-image')
    if (mask !== '' && mask !== 'none') return true
    return ['::before', '::after'].some((pseudo) =>
      getComputedStyle(element, pseudo).backgroundImage.includes('gradient')
    )
  })

/** True when the region's content is taller than the region itself. */
/**
 * A studio's sidebar for `-012`'s second half: a Projects group filled by a
 * read of its projects, which answers after the page first draws, above a
 * Settings group holding the page being read. The ten projects the read lists make the list
 * longer than a 600px screen once they arrive.
 */
const growingSidebarApp = {
  name: 'sidebar-growing-app',
  tables: [
    {
      id: 1,
      name: 'projects',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: { read: 'all' as const },
    },
  ],
  pages: [
    {
      id: 'billing',
      name: 'billing',
      path: '/settings/billing',
      meta: { lang: 'en-US', title: 'Billing', description: 'Billing settings' },
      components: [
        {
          type: 'sidebar',
          props: { id: 'studio-sidebar' },
          header: [{ type: 'button', variant: 'ghost', label: 'Atelier Dufour studio' }],
          groups: [
            {
              label: 'Projects',
              items: [{ label: 'All projects', href: '/projects' }],
              source: {
                endpoint: '/api/tables/projects/records',
                rowsKey: 'records',
                labelKey: 'name',
                hrefTemplate: '/projects/{name}',
              },
            },
            {
              label: 'Settings',
              items: [
                'Profile',
                'Team',
                'Notifications',
                'Integrations',
                'Security',
                'Billing',
              ].map((label) => ({ label, href: `/settings/${label.toLowerCase()}` })),
            },
          ],
          footer: [{ type: 'button', variant: 'ghost', label: 'Léa Moreau — account' }],
        } as unknown,
      ],
    },
  ],
}

const GROWING_PROJECTS_SEED = [
  `INSERT INTO projects (name) VALUES ${Array.from(
    { length: 12 },
    (_, index) => `('Studio project ${String(index + 1)}')`
  ).join(', ')}`,
]

const overflows = (region: Locator): Promise<boolean> =>
  region.evaluate((element) => element.scrollHeight > element.clientHeight + 1)

test.describe('US-PAGES-NAVIGATION-SIDEBAR-SECTIONS: a header and a footer around the groups', () => {
  test(
    'APP-PAGES-SIDEBAR-SECTIONS-008: header draws its components above the first group and footer draws its components below the last, at the foot of the sidebar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A sidebar framed by a workspace switcher and an account button
      await page.setViewportSize({ width: 1280, height: 900 })
      await startServerWithSchema(framedSidebarApp)

      // WHEN: The inbox is rendered
      await page.goto('/inbox')
      const sidebar = page.locator('#workspace-sidebar')
      const header = sidebar.locator('[data-sidebar="header"]')
      const footer = sidebar.locator('[data-sidebar="footer"]')

      // THEN: Each slot holds its component
      await expect(header.getByRole('button', { name: 'Atelier Dufour workspace' })).toBeVisible()
      await expect(footer.getByRole('button', { name: 'Léa Moreau — account' })).toBeVisible()

      // AND: The header is above the first entry and the footer below the last …
      const headerBox = await header.boundingBox()
      const firstEntry = await sidebar.getByRole('link', { name: 'Inbox' }).boundingBox()
      const lastEntry = await sidebar.getByRole('link', { name: 'Monthly' }).boundingBox()
      const footerBox = await footer.boundingBox()
      const sidebarBox = await sidebar.boundingBox()
      expect(headerBox && firstEntry && lastEntry && footerBox && sidebarBox).toBeTruthy()
      if (!headerBox || !firstEntry || !lastEntry || !footerBox || !sidebarBox) return
      expect(headerBox.y + headerBox.height).toBeLessThanOrEqual(firstEntry.y + 1)
      expect(footerBox.y).toBeGreaterThanOrEqual(lastEntry.y + lastEntry.height - 1)

      // … at the foot of the sidebar, not straight after the groups
      expect(sidebarBox.y + sidebarBox.height - (footerBox.y + footerBox.height)).toBeLessThan(32)

      // AND: Neither is an entry of the navigation
      await expect(sidebar.getByRole('link', { name: /workspace|account/ })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-SECTIONS-009: groups taller than the screen scroll inside the sidebar, between a header and a footer that stay in view, with a fade at the edge while more lies beyond',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a workspace sidebar of thirty-six entries, framed by a switcher
      // and the account, on a laptop screen
      await page.setViewportSize({ width: 1280, height: 640 })
      await startServerWithSchema(longFramedSidebarApp)

      // WHEN: the inbox is opened
      await page.goto('/inbox')
      const sidebar = page.locator('#workspace-sidebar')
      const content = sidebar.locator('[data-slot="sidebar-content"]')
      const footer = sidebar.locator('[data-sidebar="footer"]')
      const account = footer.getByRole('button', { name: 'Léa Moreau — account' })

      // THEN: the account in the footer is in view on arrival …
      await expect(account).toBeInViewport()

      // … the groups scroll inside the sidebar's content, not behind the footer
      expect(await overflows(content), 'the groups overflow their content region').toBe(true)

      // AND: while more lies below, the content region draws a fade at its edge
      expect(await drawsEdgeFade(content), 'an overflowing sidebar shows no scroll cue').toBe(true)

      // WHEN: the reader scrolls the navigation to its last entry
      const lastEntry = sidebar.getByRole('link', { name: 'Partners file 12' })
      await lastEntry.scrollIntoViewIfNeeded()

      // THEN: the last entry is in view and sits ABOVE the footer, never under it
      await expect(lastEntry).toBeInViewport()
      const entryBox = await lastEntry.boundingBox()
      const footerBox = await footer.boundingBox()
      expect(entryBox && footerBox).toBeTruthy()
      if (!entryBox || !footerBox) return
      expect(entryBox.y + entryBox.height).toBeLessThanOrEqual(footerBox.y + 1)

      // AND: the footer and the header are both still in view
      await expect(account).toBeInViewport()
      await expect(
        sidebar.locator('[data-sidebar="header"]').getByRole('button', {
          name: 'Atelier Dufour workspace',
        })
      ).toBeInViewport()

      // AND — THE CONTROL: the short sidebar of the framed app does not overflow,
      // and draws no fade
      await startServerWithSchema(framedSidebarApp)
      await page.goto('/inbox')
      const shortContent = page.locator('#workspace-sidebar [data-slot="sidebar-content"]')
      expect(await overflows(shortContent)).toBe(false)
      expect(await drawsEdgeFade(shortContent), 'a sidebar with nothing hidden shows a cue').toBe(
        false
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-SECTIONS-010: a sidebar in the layout fills the screen height and stays in view as the page scrolls, its footer pinned to the foot of the screen however few entries it holds',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the short workspace sidebar — two groups, a switcher in its header
      // and the account in its footer — beside an inbox long enough to scroll
      await page.setViewportSize({ width: 1280, height: 720 })
      await startServerWithSchema(sideBySideFramedApp)
      await page.goto('/inbox')
      const sidebar = page.locator('#workspace-sidebar')
      const inner = sidebar.locator('[data-slot="sidebar-inner"]')
      const account = sidebar
        .locator('[data-sidebar="footer"]')
        .getByRole('button', { name: 'Léa Moreau — account' })
      const workspace = sidebar
        .locator('[data-sidebar="header"]')
        .getByRole('button', { name: 'Atelier Dufour workspace' })
      await expect(account).toBeVisible()

      // THEN: the panel is as tall as the screen, not as tall as its groups …
      const panel = await inner.boundingBox()
      expect(panel).toBeTruthy()
      if (!panel) return
      expect(panel.height, 'the sidebar panel stops at its content').toBeGreaterThanOrEqual(718)
      // … and the account sits at the foot of the screen, not under the last group
      expect(await bottomOf(account), 'the footer sits under the last group').toBeGreaterThan(
        720 - 64
      )
      await expect(account).toBeInViewport()

      // WHEN: the reader scrolls far down the inbox
      await page.mouse.move(900, 360)
      await page.mouse.wheel(0, 2400)
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(1000)

      // THEN: the sidebar has not scrolled away — its header and its footer are
      // both still on screen, the account still at the foot
      await expect(workspace).toBeInViewport()
      await expect(account).toBeInViewport()
      expect(await bottomOf(account)).toBeGreaterThan(720 - 64)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-SECTIONS-011: classes name the inner panel as a part, inner, so its look is set without a selector on the markup',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the framed sidebar, its inner panel given a thick right border
      // through classes.parts.inner
      await startServerWithSchema(innerClassedSidebarApp)

      // WHEN: the inbox is opened
      await page.goto('/inbox')
      const sidebar = page.locator('#workspace-sidebar')
      const inner = sidebar.locator('[data-slot="sidebar-inner"]')
      await expect(inner).toBeVisible()

      // THEN: the class lands on the inner panel and is drawn there
      await expect(inner).toHaveClass(/(^|\s)border-r-4(\s|$)/)
      expect(await inner.evaluate((element) => getComputedStyle(element).borderRightWidth)).toBe(
        '4px'
      )
      // AND: on the panel only — the sidebar's own box does not take it
      await expect(sidebar).not.toHaveClass(/(^|\s)border-r-4(\s|$)/)
    }
  )

  test(
    'APP-PAGES-SIDEBAR-SECTIONS-012: on a page whose entry lies below the sidebar fold, the current entry is scrolled into the sidebar view on load, wholly visible above the pinned footer, without scrolling the page — and again when entries fetched after the first draw push it down',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the thirty-six-entry workspace sidebar, served on the page of
      // its thirty-fifth entry, on a laptop screen
      await page.setViewportSize({ width: 1280, height: 800 })
      await startServerWithSchema(deepCurrentSidebarApp)

      // WHEN: the reader opens that page
      await page.goto('/partners/11')
      const sidebar = page.locator('#workspace-sidebar')
      const content = sidebar.locator('[data-slot="sidebar-content"]')
      const current = sidebar.locator('[aria-current="page"]')
      await expect(current).toHaveCount(1)
      await expect(current).toHaveAccessibleName('Partners file 11')

      // POSITIVE CONTROL: the sidebar really is longer than its view, so the
      // entry starts out below the fold rather than happening to fit
      expect(await overflows(content), 'the groups overflow their content region').toBe(true)

      // THEN: the current entry lies inside the visible box of the scrolling
      // sidebar content — the reader sees where they are without hunting for it
      await expect
        .poll(
          async () =>
            current.evaluate((entry) => {
              const region = entry.closest('[data-slot="sidebar-content"]')
              if (region === null) return 'no scrolling region'
              const box = entry.getBoundingClientRect()
              const view = region.getBoundingClientRect()
              return box.top >= view.top - 1 && box.bottom <= view.bottom + 1
                ? 'in view'
                : `below the fold (entry ${String(Math.round(box.top))}–${String(Math.round(box.bottom))}, view ${String(Math.round(view.top))}–${String(Math.round(view.bottom))})`
            }),
          { message: 'the current sidebar entry is inside the sidebar view' }
        )
        .toBe('in view')

      // AND: the entry is not hidden under the pinned footer
      const entryBox = await current.boundingBox()
      const footerBox = await sidebar.locator('[data-sidebar="footer"]').boundingBox()
      expect(entryBox && footerBox).toBeTruthy()
      if (!entryBox || !footerBox) return
      expect(entryBox.y + entryBox.height).toBeLessThanOrEqual(footerBox.y + 1)

      // AND: bringing it into view scrolled the sidebar, never the page itself
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      // GIVEN: a studio's sidebar whose Projects group is filled by a read
      // that answers after the page first draws, above the Settings group
      // holding the page being read, on a laptop screen short enough that the
      // fetched projects push that entry below the fold
      await startServerWithSchema(growingSidebarApp, { freshDatabase: true })
      for (const statement of GROWING_PROJECTS_SEED) await executeQuery(statement)
      await page.setViewportSize({ width: 1280, height: 600 })

      // WHEN: the reader opens the billing settings directly
      await page.goto('/settings/billing')
      const studio = page.locator('#studio-sidebar')
      const billing = studio.locator('[aria-current="page"]')
      await expect(billing).toHaveAccessibleName('Billing')

      // POSITIVE CONTROL: the projects arrive after the first draw and make the
      // list longer than its scrolling region, so the entry is revealed again
      // when the list grows under it, not merely on load
      await expect(
        studio.getByRole('link', { name: 'Studio project 10', exact: true })
      ).toBeAttached()
      expect(
        await overflows(studio.locator('[data-slot="sidebar-content"]')),
        'the grown list overflows its scrolling region'
      ).toBe(true)

      // THEN: the current entry is WHOLLY inside the box its scrolling region
      // shows AND wholly above the pinned footer
      await expect
        .poll(
          async () =>
            billing.evaluate((entry) => {
              const region = entry.closest('[data-slot="sidebar-content"]')
              const sidebar = entry.closest('[data-sidebar="sidebar"]')
              const footer = sidebar?.querySelector('[data-sidebar="footer"]')
              if (region === null || footer === null || footer === undefined)
                return 'no scroller or no footer'
              const box = entry.getBoundingClientRect()
              const view = region.getBoundingClientRect()
              const foot = footer.getBoundingClientRect()
              const bottom = Math.min(view.bottom, foot.top)
              return box.top >= view.top - 1 && box.bottom <= bottom + 1
                ? 'in view'
                : `hidden (row ${String(Math.round(box.top))}–${String(Math.round(box.bottom))}, view ${String(Math.round(view.top))}–${String(Math.round(view.bottom))}, footer from ${String(Math.round(foot.top))})`
            }),
          { message: 'the current entry is visible above the pinned footer once the list grew' }
        )
        .toBe('in view')
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
    }
  )
})

// ── A footer link to the page being read is marked current, like an entry ───
//
// An app keeps its account link in the sidebar's foot so it stays in view under
// a long list, and that link is a destination like any entry: on the account
// page it is the answer to "where am I", for the eye and for a screen reader.

/** An app directory whose sidebar lists the apps and keeps Account and Billing in its footer. */
const footerLinksApp = (() => {
  const sidebar = {
    type: 'sidebar' as const,
    props: { id: 'directory-sidebar' },
    groups: [
      {
        label: 'Apps',
        items: [{ label: 'All apps', href: '/apps', activeMatch: 'exact' as const }],
      },
    ],
    footer: [
      { type: 'link' as const, content: 'Account', props: { href: '/account' } },
      { type: 'link' as const, content: 'Billing', props: { href: '/billing' } },
    ],
  }
  const at = (name: string, path: string, title: string) => ({
    name,
    path,
    meta: { lang: 'en-US', title, description: `${title} of the app directory` },
    components: [sidebar, { type: 'text' as const, element: 'h1' as const, content: title }],
  })
  return {
    name: 'sidebar-footer-links-app',
    pages: [
      at('apps', '/apps', 'All apps'),
      at('account', '/account', 'Your account'),
      at('billing', '/billing', 'Billing'),
    ],
  }
})()

test.describe('US-PAGES-NAVIGATION-SIDEBAR-SECTIONS: footer links take the current mark', () => {
  test(
    'APP-PAGES-SIDEBAR-SECTIONS-013: a sidebar footer link to the page being read is marked current, on a full load and after a client-side swap, and a footer link to another page is not',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the app directory, Account and Billing in the sidebar footer
      await startServerWithSchema(footerLinksApp)
      const footer = page.locator('#directory-sidebar [data-sidebar="footer"]')
      const footerLink = (name: string) => footer.getByRole('link', { name, exact: true })

      // WHEN: the reader opens the account page directly
      await page.goto('/account')

      // THEN: the Account link in the footer is the current page, marked as an
      // entry is marked
      await expect(footerLink('Account')).toHaveAttribute('aria-current', 'page')
      await expect(footerLink('Account')).toHaveAttribute('data-active')
      // AND: the Billing link beside it, to another page, is not
      await expect(footerLink('Billing')).not.toHaveAttribute('aria-current', 'page')
      await expect(footerLink('Billing')).not.toHaveAttribute('data-active')
      // AND: the group entry for another page is not either
      await expect(
        page.locator('#directory-sidebar').getByRole('link', { name: 'All apps', exact: true })
      ).not.toHaveAttribute('aria-current', 'page')

      // WHEN: the reader opens All apps, then reaches Billing through a
      // client-side swap (the document survives, the content changes)
      await page.goto('/apps')
      await expect(footerLink('Billing')).not.toHaveAttribute('aria-current', 'page')
      await page.evaluate(() => {
        ;(window as unknown as { __footerMarker?: number }).__footerMarker = 1
      })
      await footerLink('Billing').click()
      await expect(page.getByRole('heading', { name: 'Billing', level: 1 })).toBeVisible()
      expect(
        await page.evaluate(
          () => (window as unknown as { __footerMarker?: number }).__footerMarker ?? null
        ),
        'the document was reloaded instead of swapped'
      ).toBe(1)

      // THEN: the Billing link is now the current page, and Account is not
      await expect(footerLink('Billing')).toHaveAttribute('aria-current', 'page')
      await expect(footerLink('Account')).not.toHaveAttribute('aria-current', 'page')
      await expect(page.locator('#directory-sidebar [aria-current="page"]')).toHaveCount(1)
    }
  )
})
