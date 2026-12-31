/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the sidebar's current-entry mark: keeping `aria-current` true
 * after a SAME-DOCUMENT navigation.
 *
 * Source: src/domain/models/app/pages/components/component-types/layout/sidebar.ts
 * Source: src/presentation/render/resolve/sidebar-current-resolver.ts
 * Source: src/presentation/islands/navigation/spa-nav-request.ts
 *
 * The current-entry mark is resolved server-side, which is correct and
 * sufficient while every navigation is a page load. An app that swaps its
 * content region in place leaves the sidebar mounted and the server's mark
 * frozen on the page the reader has already left, so the one element that
 * answers "where am I" becomes the one element that is wrong, and it stays wrong
 * for the rest of the session. A colour would merely look stale; `aria-current`
 * is what a screen reader is told, so it MISINFORMS.
 *
 * The engine keeps the mark on every sidebar that lists entries, with no key
 * (`APP-PAGES-SIDEBAR-CURRENT-007`).
 *
 * THE CONTRACT, AND WHY THE SPEC PLAYS ONE HALF OF IT
 *
 * Two parties. The SWAPPER updates `window.location` and then announces
 * `sovrium:navigated` on `document` with the new pathname; the SIDEBAR re-runs
 * each entry's `activeMatch` against it. The sidebar also listens for
 * `popstate`, so browser back and forward work with no cooperating swapper at
 * all, which is what `APP-PAGES-SIDEBAR-CURRENT-002` drives, and the reason it
 * is the strongest test in this file: nothing is simulated.
 *
 * The tests that need an announced swap perform the swapper's half themselves,
 * by fulfilling exactly the documented contract and nothing more, so that the
 * sidebar's half is judged alone. The app's own in-page navigation is held by
 * `specs/pages/navigation/spa-navigation.spec.ts`, the console's by
 * `specs/admin/console/dashboard/shell-spa.spec.ts`.
 */

/** The documented event a same-document swapper announces on `document`. */
const NAVIGATED_EVENT = 'sovrium:navigated'

const NAV_GROUPS = [
  {
    label: 'Data',
    items: [
      { label: 'Home', href: '/' },
      {
        label: 'Records',
        href: '/tables',
        activeMatch: 'prefix' as const,
        children: [
          { label: 'Clients', href: '/tables/clients' },
          { label: 'Orders', href: '/tables/orders' },
        ],
      },
      { label: 'Reports', href: '/reports' },
    ],
  },
] as const

const appWith = (name: string) => ({
  name,
  pages: [
    { id: 'home', path: '/', title: 'Home' },
    { id: 'tables', path: '/tables', title: 'Records' },
    { id: 'clients', path: '/tables/clients', title: 'Clients' },
    { id: 'orders', path: '/tables/orders', title: 'Orders' },
    { id: 'reports', path: '/reports', title: 'Reports' },
  ].map((page) => ({
    id: page.id,
    name: page.id,
    path: page.path,
    meta: { lang: 'en-US', title: page.title, description: `${page.title} page` },
    components: [
      {
        type: 'sidebar',
        props: { id: 'app-sidebar' },
        groups: NAV_GROUPS,
      },
    ],
  })),
})

const trackingApp = appWith('sidebar-tracking-app')
/** The same sidebar under another name, for the criterion that boots it a second time. */
const keylessApp = appWith('sidebar-keyless-app')

/**
 * Perform the SWAPPER's half of the contract: move the address bar without a
 * document load, then announce the new path. This is the whole of what a
 * content-swapping island owes the sidebar.
 */
const announceNavigation = (page: Page, path: string): Promise<void> =>
  page.evaluate(
    ([target, eventName]: readonly [string, string]) => {
      window.history.pushState({}, '', target)
      document.dispatchEvent(
        new CustomEvent(eventName, { detail: { path: window.location.pathname } })
      )
    },
    [path, NAVIGATED_EVENT] as const
  )

/**
 * A services desk shaped like a real portal: the sidebar is a drawer inside a
 * flex shell, shown to members only, and one entry
 * (« Request detail ») that is drawn only inside the requests section.
 */
const deskSidebar = {
  type: 'sidebar' as const,
  props: { id: 'app-sidebar' },
  visibility: { roles: ['member'] },
  drawer: { below: 'md' as const, label: 'Menu' },
  groups: [
    {
      label: 'Work',
      items: [
        { label: 'Requests', href: '/requests', activeMatch: 'prefix' as const },
        { label: 'Request detail', href: '/requests/detail', showWhen: { section: '/requests' } },
        { label: 'Clients', href: '/clients', activeMatch: 'prefix' as const },
      ],
    },
  ],
}

const deskShellPage = (id: string, path: string, title: string) => ({
  id,
  name: id,
  path,
  meta: { lang: 'en-US', title, description: `${title} page` },
  components: [
    {
      type: 'flex' as const,
      children: [deskSidebar, { type: 'text' as const, element: 'h1' as const, content: title }],
    },
  ],
})

const servicesDeskApp = {
  name: 'services-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  pages: [
    deskShellPage('clients', '/clients', 'Clients'),
    deskShellPage('requests', '/requests', 'Requests'),
    deskShellPage('request-detail', '/requests/detail', 'Request detail'),
  ],
}

/** A partial request the in-page navigation sent. */
const isPartialRequest = (request: { headers(): Record<string, string> }): boolean =>
  request.headers()['x-sovrium-partial'] === 'content'

/** Follow a sidebar entry by an in-page navigation, never a document load. */
const navigateInPage = async (page: Page, name: string): Promise<void> => {
  const partial = page.waitForRequest(isPartialRequest, { timeout: 5000 })
  await page.locator('#app-sidebar').getByRole('link', { name, exact: true }).click()
  await partial
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
}

test.describe('US-PAGES-NAVIGATION-SIDEBAR-CLIENT-CURRENT: Sidebar Client Current Marker', () => {
  test(
    'APP-PAGES-SIDEBAR-CURRENT-001: the mark moves to the entry matching an announced same-document navigation',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a sidebar opting into navigation tracking, on the home page
      await startServerWithSchema(trackingApp)
      await page.goto('/')
      const nav = page.locator('#app-sidebar')
      await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')

      // WHEN: the page's content region is swapped and the swap is announced
      await announceNavigation(page, '/reports')

      // THEN: the mark moves with the reader, without a document load
      await expect(nav.getByRole('link', { name: 'Reports' })).toHaveAttribute(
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
    'APP-PAGES-SIDEBAR-CURRENT-002: the mark follows browser back and forward, with no cooperating swapper',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a tracked sidebar that has moved once within the document
      await startServerWithSchema(trackingApp)
      await page.goto('/')
      await announceNavigation(page, '/reports')
      const nav = page.locator('#app-sidebar')
      await expect(nav.getByRole('link', { name: 'Reports' })).toHaveAttribute(
        'aria-current',
        'page'
      )

      // WHEN: the reader presses BACK — a real same-document history move that
      // no island asked for and nothing announces
      await page.goBack()

      // THEN: the mark returns with them. A sidebar that only listens for an
      // announcement is wrong for the entire time a reader uses the back button.
      await expect(page).toHaveURL('/')
      await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')

      // WHEN: the reader presses FORWARD
      await page.goForward()

      // THEN: it moves again
      await expect(page).toHaveURL('/reports')
      await expect(nav.getByRole('link', { name: 'Reports' })).toHaveAttribute(
        'aria-current',
        'page'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-CURRENT-003: activeMatch is re-evaluated by the same rule on the client as on the server',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a Records entry matching by prefix, and a Home entry matching exactly
      await startServerWithSchema(trackingApp)
      await page.goto('/')
      const nav = page.locator('#app-sidebar')

      // WHEN: the reader moves inside the Records section, to an address no
      // more specific entry names (on /tables/clients the Clients sub-entry,
      // whose href is longer, is the current one: APP-PAGES-SIDEBAR-GROUPS-027)
      await announceNavigation(page, '/tables/archive')

      // THEN: the section entry claims the mark — a client re-derivation that
      // only compared for equality would leave the reader's own section unmarked
      // the moment they opened an object, which is the failure `prefix` exists
      // to prevent
      await expect(nav.getByRole('link', { name: 'Records' })).toHaveAttribute(
        'aria-current',
        'page'
      )

      // AND: the root entry does NOT also claim it, which an unguarded prefix
      // match on `/` would have done for every path in the app
      await expect(nav.getByRole('link', { name: 'Home' })).not.toHaveAttribute(
        'aria-current',
        'page'
      )
    }
  )

  // The engine keeps the mark with no key (DEC-1674 amendment A1).
  test(
    'APP-PAGES-SIDEBAR-CURRENT-007: a sidebar moves its mark on an announced navigation and on browser back',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same sidebar, on the home page
      await startServerWithSchema(keylessApp)
      await page.goto('/')
      const nav = page.locator('#app-sidebar')
      await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')

      // WHEN: a same-document navigation is announced
      await announceNavigation(page, '/reports')

      // THEN: the mark moves to the entry of the new address
      await expect(nav.getByRole('link', { name: 'Reports' })).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(nav.getByRole('link', { name: 'Home' })).not.toHaveAttribute(
        'aria-current',
        'page'
      )

      // WHEN: the reader goes back
      await page.goBack()

      // THEN: the mark follows her home
      await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page')
      await expect(nav.getByRole('link', { name: 'Reports' })).not.toHaveAttribute(
        'aria-current',
        'page'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-CURRENT-005: a disclosure opens with its section and is never re-opened after a manual collapse',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a tracked sidebar whose Records disclosure is shut on the home page
      await startServerWithSchema(trackingApp)
      await page.goto('/')
      await expect(page.getByRole('button', { name: 'Expand Records' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )

      // WHEN: the reader moves into that section
      await announceNavigation(page, '/tables/clients')

      // THEN: it opens, and the child they are on is marked
      await expect(page.getByRole('button', { name: 'Collapse Records' })).toHaveAttribute(
        'aria-expanded',
        'true'
      )
      await expect(page.getByRole('link', { name: 'Clients' })).toHaveAttribute(
        'aria-current',
        'page'
      )

      // WHEN: the reader shuts it deliberately and then moves to a sibling
      // object, staying inside the same section
      await page.getByRole('button', { name: 'Collapse Records' }).click()
      await announceNavigation(page, '/tables/orders')

      // THEN: it stays shut. Re-opening it would undo a choice the reader just
      // made, on every move they make inside their own section — the auto-open
      // is one-directional for exactly that reason.
      await expect(page.getByRole('button', { name: 'Expand Records' })).toHaveAttribute(
        'aria-expanded',
        'false'
      )

      // AND: the mark still moved, so the collapse cost the reader nothing but
      // the list
      await expect(page.getByRole('link', { name: 'Records' })).toHaveAttribute(
        'aria-current',
        'page'
      )

      // WHEN: the reader leaves the section and comes back
      await announceNavigation(page, '/reports')
      await announceNavigation(page, '/tables/clients')

      // THEN: it opens again — leaving and returning is a new arrival
      await expect(page.getByRole('button', { name: 'Collapse Records' })).toHaveAttribute(
        'aria-expanded',
        'true'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-CURRENT-006: a drawer sidebar in a shell shows a section-only entry and moves its mark after an in-page navigation into the section, and drops the entry on leaving it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: the services desk, and Maëlle, a member, on the clients page
      await startServerWithSchema(servicesDeskApp)
      await createAuthenticatedMember({
        name: 'Maëlle Roux',
        email: 'maelle.roux@services-desk.example',
      })
      await page.goto('/clients')
      const nav = page.locator('#app-sidebar')
      await expect(nav.getByRole('link', { name: 'Request detail' })).toHaveCount(0)

      // WHEN: she follows « Requests » in the page
      await navigateInPage(page, 'Requests')

      // THEN: the section-only entry is there and the mark is on « Requests » alone
      await expect(nav.getByRole('link', { name: 'Request detail' })).toBeVisible()
      await expect(nav.getByRole('link', { name: 'Requests', exact: true })).toHaveAttribute(
        'aria-current',
        'page'
      )
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1)

      // WHEN: she leaves the section for « Clients »
      await navigateInPage(page, 'Clients')

      // THEN: the entry is gone and the mark moved
      await expect(nav.getByRole('link', { name: 'Request detail' })).toHaveCount(0)
      await expect(nav.getByRole('link', { name: 'Clients', exact: true })).toHaveAttribute(
        'aria-current',
        'page'
      )
    }
  )

  test(
    'APP-PAGES-SIDEBAR-CURRENT-REGRESSION: a sidebar that outlives its content region keeps telling the reader where they are',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      await startServerWithSchema(trackingApp)
      await page.goto('/')
      const nav = page.locator('#app-sidebar')

      await test.step('APP-PAGES-SIDEBAR-CURRENT-001: the mark moves on an announced navigation', async () => {
        await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        await announceNavigation(page, '/reports')
        await expect(nav.getByRole('link', { name: 'Reports' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        await expect(nav.getByRole('link', { name: 'Home' })).not.toHaveAttribute(
          'aria-current',
          'page'
        )
      })

      await test.step('APP-PAGES-SIDEBAR-CURRENT-002: the mark follows back and forward', async () => {
        await page.goBack()
        await expect(page).toHaveURL('/')
        await expect(nav.getByRole('link', { name: 'Home' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        await page.goForward()
        await expect(nav.getByRole('link', { name: 'Reports' })).toHaveAttribute(
          'aria-current',
          'page'
        )
      })

      await test.step('APP-PAGES-SIDEBAR-CURRENT-003: a prefix entry claims the mark on a drill-in', async () => {
        await announceNavigation(page, '/tables/archive')
        await expect(nav.getByRole('link', { name: 'Records' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        await expect(nav.getByRole('link', { name: 'Home' })).not.toHaveAttribute(
          'aria-current',
          'page'
        )
      })

      await test.step('APP-PAGES-SIDEBAR-CURRENT-005: a manually collapsed disclosure is not re-opened inside its own section', async () => {
        await expect(page.getByRole('button', { name: 'Collapse Records' })).toHaveAttribute(
          'aria-expanded',
          'true'
        )
        await page.getByRole('button', { name: 'Collapse Records' }).click()
        await announceNavigation(page, '/tables/orders')
        await expect(page.getByRole('button', { name: 'Expand Records' })).toHaveAttribute(
          'aria-expanded',
          'false'
        )
      })

      await test.step('APP-PAGES-SIDEBAR-CURRENT-007: a sidebar follows the page', async () => {
        await startServerWithSchema(keylessApp)
        await page.goto('/')
        const keyless = page.locator('#app-sidebar')
        await announceNavigation(page, '/reports')
        await expect(keyless.getByRole('link', { name: 'Reports' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        await page.goBack()
        await expect(keyless.getByRole('link', { name: 'Home' })).toHaveAttribute(
          'aria-current',
          'page'
        )
        await expect(keyless.getByRole('link', { name: 'Reports' })).not.toHaveAttribute(
          'aria-current',
          'page'
        )
      })

      await test.step('APP-PAGES-SIDEBAR-CURRENT-006: a drawer sidebar in a shell stays correct across in-page navigations', async () => {
        await startServerWithSchema(servicesDeskApp)
        await createAuthenticatedMember({
          name: 'Maëlle Roux',
          email: 'maelle.roux@services-desk.example',
        })
        await page.goto('/clients')
        const desk = page.locator('#app-sidebar')
        await navigateInPage(page, 'Requests')
        await expect(desk.getByRole('link', { name: 'Request detail' })).toBeVisible()
        await expect(desk.locator('[aria-current="page"]')).toHaveCount(1)
        await navigateInPage(page, 'Clients')
        await expect(desk.getByRole('link', { name: 'Request detail' })).toHaveCount(0)
      })
    }
  )
})
