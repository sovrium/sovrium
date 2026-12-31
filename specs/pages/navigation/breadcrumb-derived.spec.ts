/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a PATH-DERIVED breadcrumb trail.
 *
 * Source: src/domain/models/app/pages/components/component-types/navigation/breadcrumb.ts
 * Source: src/presentation/render/registry/navigation-components.tsx
 * Source: src/domain/models/app/pages/page-binding-validation.ts
 *
 * `breadcrumbItems` enumerates a trail, which is correct and unusable at scale:
 * the hierarchy is already stated in the page's `path`, so every page restates
 * it, and a `:param` route cannot state it at all — the last crumb differs per
 * URL. `derive: path` reads the request path instead: one crumb per segment,
 * each linking to its own prefix, the last marked as the current page.
 *
 * `labels` relabels segments, because a URL segment is a slug and `data-tables`
 * reads badly in page chrome. A segment with no entry falls back to itself,
 * which keeps the map optional rather than exhaustive.
 *
 * The enumerated form is untouched and stays covered by
 * `specs/pages/navigation/breadcrumb.spec.ts`; the two are mutually exclusive.
 */

const derivedApp = {
  name: 'derived-breadcrumb-app',
  pages: [
    {
      id: 'table-detail',
      name: 'table-detail',
      path: '/data/tables/:table',
      meta: { lang: 'en-US', title: 'Table', description: 'One table' },
      components: [
        {
          type: 'breadcrumb',
          props: { id: 'page-breadcrumb' },
          derive: 'path',
          labels: { data: 'Data', tables: 'Tables' },
          separator: '/',
        },
      ],
    },
  ],
} as const

/**
 * The same page, plus the root crumb. `$app.label` rather than a literal, so the
 * crumb prints the name of the app SERVING the page — the property that lets one
 * preset page carry the operator's brand instead of a constant baked at config
 * time.
 */
const derivedWithHomeApp = {
  name: 'acme-console',
  pages: [
    {
      id: 'table-detail',
      name: 'table-detail',
      path: '/data/tables/:table',
      meta: { lang: 'en-US', title: 'Table', description: 'One table' },
      components: [
        {
          type: 'breadcrumb',
          props: { id: 'page-breadcrumb' },
          derive: 'path',
          home: { label: '$app.label' },
          labels: { data: 'Data', tables: 'Tables' },
          separator: '/',
        },
      ],
    },
  ],
} as const

/**
 * A run history with one page per run and none for the list of runs itself:
 * `/automations` is the history, `/automations/runs/:id` is one run, and
 * nothing answers at `/automations/runs`. A derived trail would link that
 * middle segment to a 404; `unlinked` keeps it as text.
 */
const runTrailApp = {
  name: 'run-trail-app',
  pages: [
    {
      id: 'history',
      name: 'history',
      path: '/automations',
      meta: { lang: 'en-US', title: 'Automations', description: 'Run history' },
      components: [{ type: 'text', element: 'h1', content: 'Automations' }],
    },
    {
      id: 'run',
      name: 'run',
      path: '/automations/runs/:id',
      meta: { lang: 'en-US', title: 'Run', description: 'One run' },
      components: [
        {
          type: 'breadcrumb',
          props: { id: 'run-breadcrumb' },
          derive: 'path',
          labels: { automations: 'Automations', runs: 'Run' },
          unlinked: ['runs'],
        },
      ],
    },
  ],
} as const

/** APP-PAGES-DERIVED-CRUMB-007 — the named segment is text; the others keep their links. */
const expectUnlinkedSegmentAsText = async (page: Page): Promise<void> => {
  await page.goto('/automations/runs/42')
  const nav = page.getByRole('navigation', { name: /breadcrumb/i })
  const crumbs = await nav.locator('li').filter({ hasNotText: '/' }).allInnerTexts()
  expect(crumbs.map((crumb) => crumb.trim())).toEqual(['Automations', 'Run', '42'])

  // Control: the ancestor that HAS a page keeps its link
  await expect(nav.getByRole('link', { name: 'Automations' })).toHaveAttribute(
    'href',
    '/automations'
  )
  // THEN: the unlinked segment keeps its label and loses only the link
  await expect(nav.getByRole('link', { name: 'Run' })).toHaveCount(0)
  await expect(nav.locator('a[href="/automations/runs"]')).toHaveCount(0)
  // AND: it is not mistaken for the current page, which stays the last crumb
  await expect(nav.locator('[aria-current="page"]')).toHaveText('42')
}

/**
 * A template library whose preview page captures the asset's WHOLE relative
 * path with a catch-all: `/templates/:path*` answers
 * `/templates/templates/invoice.html` with `path = templates/invoice.html`.
 *
 * Two traps sit in that URL. The asset's own folder is called `templates`, the
 * same word as the page's segment, so a per-segment walk relabels it with the
 * page label. And each captured segment is a folder of a FILE, not a page, so a
 * crumb linking its prefix (`/templates/templates`) lands on a 404. A static
 * nested page sits beside it as the control: its trail is unchanged.
 */
const catchAllTrailApp = {
  name: 'catch-all-trail-app',
  pages: [
    {
      id: 'library',
      name: 'library',
      path: '/templates',
      meta: { lang: 'en-US', title: 'Templates', description: 'Template library' },
      components: [{ type: 'text', element: 'h1', content: 'Templates' }],
    },
    {
      id: 'preview',
      name: 'preview',
      path: '/templates/:path*',
      meta: { lang: 'en-US', title: 'Template', description: 'One template' },
      components: [
        {
          type: 'breadcrumb',
          props: { id: 'preview-breadcrumb' },
          derive: 'path',
          labels: { templates: 'Templates', settings: 'Settings', billing: 'Billing' },
        },
      ],
    },
    {
      id: 'settings',
      name: 'settings',
      path: '/settings',
      meta: { lang: 'en-US', title: 'Settings', description: 'Settings' },
      components: [{ type: 'text', element: 'h1', content: 'Settings' }],
    },
    {
      id: 'billing',
      name: 'billing',
      path: '/settings/billing',
      meta: { lang: 'en-US', title: 'Billing', description: 'Billing settings' },
      components: [
        {
          type: 'breadcrumb',
          props: { id: 'billing-breadcrumb' },
          derive: 'path',
          labels: { templates: 'Templates', settings: 'Settings', billing: 'Billing' },
        },
      ],
    },
  ],
} as const

/** The visible crumb labels of the one breadcrumb on the page, separators dropped. */
const crumbLabels = async (page: Page): Promise<readonly string[]> => {
  const crumbs = await page
    .getByRole('navigation', { name: /breadcrumb/i })
    .locator('li')
    .filter({ hasNotText: '/' })
    .allInnerTexts()
  return crumbs.map((crumb) => crumb.trim()).filter((crumb) => crumb !== '')
}

/**
 * Every href the trail links to answers 200 — no crumb is a way into a 404.
 *
 * In `catchAllTrailApp` a PREFIX of a capture (`/templates/templates`) is itself
 * matched by the catch-all and answers, so this sweep alone cannot catch a
 * folder crumb there; the explicit "no link to a prefix" assertions do. What it
 * guards is every ancestor the trail keeps, on any page that carries it.
 */
const expectEveryCrumbLinkAnswers = async (page: Page): Promise<void> => {
  const hrefs = await page
    .getByRole('navigation', { name: /breadcrumb/i })
    .getByRole('link')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href') ?? ''))
  for (const href of hrefs) {
    const response = await page.request.get(href)
    expect(response.status(), `crumb link ${href}`).toBe(200)
  }
}

/** APP-PAGES-DERIVED-CRUMB-009 — what a catch-all captures is ONE crumb, never a link. */
const expectCatchAllCapturedAsOneCrumb = async (page: Page): Promise<void> => {
  const nav = page.getByRole('navigation', { name: /breadcrumb/i })

  // WHEN: an asset whose folder shares the page's segment name is previewed
  await page.goto('/templates/templates/invoice.html')
  // THEN: the captured path is one crumb, labelled with its last segment —
  //       the folder neither gets a crumb of its own nor borrows "Templates"
  expect(await crumbLabels(page)).toEqual(['Templates', 'invoice.html'])
  await expect(nav.locator('[aria-current="page"]')).toHaveText('invoice.html')
  await expect(nav.locator('a[href="/templates/templates"]')).toHaveCount(0)
  // AND: the one ancestor left links the library, which answers
  await expect(nav.getByRole('link', { name: 'Templates' })).toHaveAttribute('href', '/templates')
  await expectEveryCrumbLinkAnswers(page)

  // WHEN: a deeper capture is previewed
  await page.goto('/templates/emails/welcome/body.html')
  // THEN: still one crumb for the whole capture, none for its folders
  expect(await crumbLabels(page)).toEqual(['Templates', 'body.html'])
  await expect(nav.locator('a[href^="/templates/emails"]')).toHaveCount(0)
  await expectEveryCrumbLinkAnswers(page)

  // Control: a static nested page keeps one crumb per segment and its ancestor link
  await page.goto('/settings/billing')
  expect(await crumbLabels(page)).toEqual(['Settings', 'Billing'])
  await expect(nav.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings')
  await expectEveryCrumbLinkAnswers(page)
}

/** APP-PAGES-DERIVED-CRUMB-008 — `unlinked` has nothing to act on without `derive`. */
const bootEnumeratedTrailWithUnlinked = (
  startServerWithSchema: ServerFixtures['startServerWithSchema']
): Promise<unknown> =>
  startServerWithSchema({
    name: 'enumerated-unlinked-app',
    pages: [
      {
        id: 'settings',
        name: 'settings',
        path: '/settings',
        meta: { lang: 'en-US', title: 'Settings', description: 'Enumerated trail' },
        components: [
          {
            type: 'breadcrumb',
            breadcrumbItems: [{ label: 'Home', href: '/' }, { label: 'Settings' }],
            unlinked: ['settings'],
          },
        ],
      },
    ],
  })

test.describe('US-PAGES-NAVIGATION-BREADCRUMB-DERIVED: Path-Derived Breadcrumb', () => {
  test(
    'APP-PAGES-DERIVED-CRUMB-001: derive: path builds one crumb per path segment, the last marked as the current page',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a page reached three segments deep
      await startServerWithSchema(derivedApp)

      // WHEN: it is loaded at /data/tables/customers
      await page.goto('/data/tables/customers')

      // THEN: the trail has one crumb per segment, in path order
      const nav = page.getByRole('navigation', { name: /breadcrumb/i })
      await expect(nav).toBeVisible()
      const crumbs = await nav.locator('li').filter({ hasNotText: '/' }).allInnerTexts()
      expect(crumbs.map((crumb) => crumb.trim())).toEqual(['Data', 'Tables', 'customers'])

      // AND: the last crumb is the current page, not a link
      await expect(nav.locator('[aria-current="page"]')).toHaveText('customers')
      await expect(nav.getByRole('link', { name: 'customers' })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-DERIVED-CRUMB-002: each ancestor crumb links to its own path prefix',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same three-segment page
      await startServerWithSchema(derivedApp)

      // WHEN: it is loaded
      await page.goto('/data/tables/customers')

      // THEN: the ancestors point at their prefixes — the trail is navigable, not decorative
      const nav = page.getByRole('navigation', { name: /breadcrumb/i })
      await expect(nav.getByRole('link', { name: 'Data' })).toHaveAttribute('href', '/data')
      await expect(nav.getByRole('link', { name: 'Tables' })).toHaveAttribute(
        'href',
        '/data/tables'
      )
    }
  )

  test(
    'APP-PAGES-DERIVED-CRUMB-003: the trail follows the URL, so a dynamic segment changes the last crumb',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: one page definition serving many :table values
      await startServerWithSchema(derivedApp)

      // WHEN: two different tables are opened in turn
      await page.goto('/data/tables/customers')
      const nav = page.getByRole('navigation', { name: /breadcrumb/i })
      await expect(nav.locator('[aria-current="page"]')).toHaveText('customers')
      await page.goto('/data/tables/invoices')

      // THEN: the last crumb followed the URL — no author restated it
      await expect(nav.locator('[aria-current="page"]')).toHaveText('invoices')
      await expect(nav.getByRole('link', { name: 'Tables' })).toHaveAttribute(
        'href',
        '/data/tables'
      )
    }
  )

  test(
    'APP-PAGES-DERIVED-CRUMB-004: declaring both an enumerated and a derived trail is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a breadcrumb carrying breadcrumbItems AND derive
      const boot = startServerWithSchema({
        name: 'ambiguous-breadcrumb-app',
        pages: [
          {
            id: 'page',
            name: 'page',
            path: '/data/tables',
            meta: { lang: 'en-US', title: 'Tables', description: 'Tables' },
            components: [
              {
                type: 'breadcrumb',
                props: { id: 'page-breadcrumb' },
                derive: 'path',
                breadcrumbItems: [{ label: 'Home', href: '/' }],
              },
            ],
          },
        ],
      })

      // THEN: the app refuses to start rather than picking a precedence silently
      await expect(boot).rejects.toThrow(/breadcrumbItems/)
    }
  )

  test(
    'APP-PAGES-DERIVED-CRUMB-005: a home crumb leads the derived trail and links the app root',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the derived trail declares a root crumb
      await startServerWithSchema(derivedWithHomeApp)

      // WHEN: the page is reached three segments deep
      await page.goto('/data/tables/customers')

      // THEN: the trail opens with the root crumb, which links the app root —
      // a derived trail starts at the first segment, so without this there is
      // no way back to the root from any page that uses one
      const crumb = page.locator('#page-breadcrumb')
      const links = crumb.getByRole('link')
      await expect(links.first()).toHaveAttribute('href', '/')

      // AND: its label is resolved from the serving app, not from a literal
      await expect(links.first()).toHaveText('Acme Console')

      // AND: the derived segments still follow, in order and unchanged
      await expect(links.nth(1)).toHaveText('Data')
      await expect(links.nth(1)).toHaveAttribute('href', '/data')
      await expect(links.nth(2)).toHaveAttribute('href', '/data/tables')
      await expect(crumb).toContainText('customers')
    }
  )

  test(
    'APP-PAGES-DERIVED-CRUMB-006: a home crumb on an enumerated trail is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an enumerated trail that also declares a root crumb
      const boot = startServerWithSchema({
        name: 'enumerated-home-crumb-app',
        pages: [
          {
            id: 'home',
            name: 'home',
            path: '/settings',
            meta: { lang: 'en-US', title: 'Settings', description: 'Enumerated trail' },
            components: [
              {
                type: 'breadcrumb',
                breadcrumbItems: [{ label: 'Home', href: '/' }, { label: 'Settings' }],
                home: { label: 'Home' },
              },
            ],
          },
        ],
      })

      // WHEN/THEN: boot refuses. An enumerated trail already states its own
      // first item, so a root crumb could only duplicate it — and a duplicated
      // first crumb is a defect nobody notices in review.
      await expect(boot).rejects.toThrow(/home crumb/)
    }
  )

  test(
    'APP-PAGES-DERIVED-CRUMB-007: a segment named in unlinked renders as plain text while the other ancestors keep their links',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a run page under a segment that has no page of its own, named in unlinked
      await startServerWithSchema(runTrailApp)

      // WHEN: one run is opened
      // THEN: the trail reads Automations / Run / 42, Automations links the
      //       history, Run is text with no link, and 42 is the current page
      await expectUnlinkedSegmentAsText(page)
    }
  )

  test(
    'APP-PAGES-DERIVED-CRUMB-008: unlinked on an enumerated trail is refused at boot',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an enumerated trail that also names an unlinked segment
      // WHEN: the app boots
      // THEN: boot refuses, naming the key — an enumerated trail omits href on
      //       the item instead, so the list would be silently ignored
      await expect(bootEnumeratedTrailWithUnlinked(startServerWithSchema)).rejects.toThrow(
        /unlinked/
      )
    }
  )

  test(
    'APP-PAGES-DERIVED-CRUMB-009: everything a catch-all segment captures is one crumb, and no crumb links to a page that does not exist',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a preview page at /templates/:path* beside the library page it
      //        belongs to, and a static nested page as the control
      await startServerWithSchema(catchAllTrailApp)

      // WHEN: multi-segment captures and the static page are opened
      // THEN: the capture is one current crumb labelled with its last segment,
      //       every crumb link answers 200, and the static trail is unchanged
      await expectCatchAllCapturedAsOneCrumb(page)
    }
  )

  test(
    'APP-PAGES-DERIVED-CRUMB-REGRESSION: a derived trail follows the URL, links its ancestors, and refuses to coexist with an enumerated one',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      await startServerWithSchema(derivedApp)
      await page.goto('/data/tables/customers')
      const nav = page.getByRole('navigation', { name: /breadcrumb/i })

      await test.step('APP-PAGES-DERIVED-CRUMB-001: one crumb per segment, the last marked current', async () => {
        const crumbs = await nav.locator('li').filter({ hasNotText: '/' }).allInnerTexts()
        expect(crumbs.map((crumb) => crumb.trim())).toEqual(['Data', 'Tables', 'customers'])
        await expect(nav.locator('[aria-current="page"]')).toHaveText('customers')
      })

      await test.step('APP-PAGES-DERIVED-CRUMB-002: ancestors link to their prefixes', async () => {
        await expect(nav.getByRole('link', { name: 'Data' })).toHaveAttribute('href', '/data')
        await expect(nav.getByRole('link', { name: 'Tables' })).toHaveAttribute(
          'href',
          '/data/tables'
        )
      })

      await test.step('APP-PAGES-DERIVED-CRUMB-003: the trail follows the URL', async () => {
        await page.goto('/data/tables/invoices')
        await expect(nav.locator('[aria-current="page"]')).toHaveText('invoices')
      })

      await test.step('APP-PAGES-DERIVED-CRUMB-004: items and derive together are refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'ambiguous-breadcrumb-regression-app',
          pages: [
            {
              id: 'page',
              name: 'page',
              path: '/data/tables',
              meta: { lang: 'en-US', title: 'Tables', description: 'Tables' },
              components: [
                {
                  type: 'breadcrumb',
                  props: { id: 'page-breadcrumb' },
                  derive: 'path',
                  breadcrumbItems: [{ label: 'Home', href: '/' }],
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/breadcrumbItems/)
      })

      await test.step('APP-PAGES-DERIVED-CRUMB-005: a home crumb leads the trail and links the app root', async () => {
        await startServerWithSchema(derivedWithHomeApp)
        await page.goto('/data/tables/customers')
        const links = page.locator('#page-breadcrumb').getByRole('link')
        await expect(links.first()).toHaveAttribute('href', '/')
        await expect(links.first()).toHaveText('Acme Console')
      })

      await test.step('APP-PAGES-DERIVED-CRUMB-006: a home crumb on an enumerated trail is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'enumerated-home-crumb-regression-app',
          pages: [
            {
              id: 'home',
              name: 'home',
              path: '/settings',
              meta: { lang: 'en-US', title: 'Settings', description: 'Enumerated trail' },
              components: [
                {
                  type: 'breadcrumb',
                  breadcrumbItems: [{ label: 'Home', href: '/' }, { label: 'Settings' }],
                  home: { label: 'Home' },
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/home crumb/)
      })

      {
        await test.step('APP-PAGES-DERIVED-CRUMB-REGRESSION-2: a derived trail keeps a segment with no page as text, and refuses unlinked without derive', async () => {
          await startServerWithSchema(runTrailApp, { freshDatabase: true })
        })

        await test.step('APP-PAGES-DERIVED-CRUMB-007: the segment with no page is text, the others links', async () => {
          await expectUnlinkedSegmentAsText(page)
        })

        await test.step('APP-PAGES-DERIVED-CRUMB-008: unlinked without derive is refused at boot', async () => {
          await expect(bootEnumeratedTrailWithUnlinked(startServerWithSchema)).rejects.toThrow(
            /unlinked/
          )
        })
      }

      await test.step('APP-PAGES-DERIVED-CRUMB-009: a catch-all capture is one crumb and no crumb links to a 404', async () => {
        await startServerWithSchema(catchAllTrailApp, { freshDatabase: true })
        await expectCatchAllCapturedAsOneCrumb(page)
      })
    }
  )
})
