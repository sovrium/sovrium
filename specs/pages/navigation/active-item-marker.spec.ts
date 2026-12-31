/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for marking WHICH item of a set is the current one.
 *
 * Source: src/domain/models/app/pages/components/component-types/modules/active.ts — `activeWhen`, `activeProps`
 * Source: src/domain/models/app/pages/components/component-types/interactive/link.ts — `linkFields`
 *
 * Every conditional the page schema ships decides whether an element EXISTS:
 * `visibility.condition` and `visibility.capability` SSR-exclude it, `when` and
 * `roles` CSS-hide it. A period selector needs none of those — all three presets
 * are always present, because they ARE the choice. What varies is one ATTRIBUTE
 * on one of them: `aria-current="page"`, plus the class that makes it look
 * selected.
 *
 * WHY A VALUE COMPARISON AND NOT URL MATCHING. The framework primitive (mark a
 * link current when its href matches the request URL) needs a match MODE —
 * exact / path-only / prefix — because a period rail differs only in its query
 * string while a sidebar must stay current across a whole subtree, and every
 * mode is wrong for some nav. A value comparison needs none: by the time it is
 * evaluated the substitution passes have run, so `$window.id` is a literal, and
 * the same key expresses "the selected period", "the open tab" and "the current
 * section" without knowing anything about URLs.
 *
 * WHICH ASSERTIONS DISCRIMINATE. `-001` asserts BOTH halves — the marker on the
 * active preset and its absence on the other two — because with the feature
 * inert the marker is absent everywhere, so the absence half passes for the
 * wrong reason. `-002` is the one that cannot pass by accident: the marker must
 * MOVE when the window changes, which no static markup can fake.
 */

/**
 * A three-preset period rail. The class swap and the `aria-current` are
 * declared once per preset, on the SAME link that carries the href — which is
 * the whole economy: spelling this with a visibility gate needs six links to
 * render three, each pair free to drift apart.
 */
const railPage = {
  id: 'analytics',
  name: 'analytics',
  path: '/analytics',
  meta: { lang: 'en-US', title: 'Analytics', description: 'Traffic over a window' },
  window: {
    param: 'period',
    default: '7d',
    presets: [{ id: '24h', granularity: 'hour' }, { id: '7d' }, { id: '30d' }],
  },
  components: [
    {
      type: 'container',
      element: 'nav',
      props: { id: 'period-rail', 'aria-label': 'Period' },
      children: [
        {
          type: 'link',
          content: '24h',
          props: { id: 'preset-24h', href: '/analytics?period=24h', className: 'text-neutral-500' },
          activeWhen: { value: '$window.id', equals: '24h' },
          activeProps: { 'aria-current': 'page', className: 'font-medium text-neutral-900' },
        },
        {
          type: 'link',
          content: '7d',
          props: { id: 'preset-7d', href: '/analytics?period=7d', className: 'text-neutral-500' },
          activeWhen: { value: '$window.id', equals: '7d' },
          activeProps: { 'aria-current': 'page', className: 'font-medium text-neutral-900' },
        },
        {
          type: 'link',
          content: '30d',
          props: { id: 'preset-30d', href: '/analytics?period=30d', className: 'text-neutral-500' },
          activeWhen: { value: '$window.id', equals: '30d' },
          activeProps: { 'aria-current': 'page', className: 'font-medium text-neutral-900' },
        },
      ],
    },
  ],
} as const

/** One link carrying whatever marker keys the refusal case is about. */
const linkOnly = (extra: Record<string, unknown>) => ({
  name: 'active-marker-refusal-app',
  pages: [
    {
      id: 'nav',
      name: 'nav',
      path: '/nav',
      meta: { lang: 'en-US', title: 'Nav', description: 'Nav' },
      components: [{ type: 'link', content: 'One', props: { href: '/nav?tab=one' }, ...extra }],
    },
  ],
})

const railApp = {
  name: 'active-item-marker-app',
  analytics: true,
  pages: [railPage],
} as const

test.describe('US-PAGES-NAVIGATION-ACTIVE-ITEM-MARKER: active item marker', () => {
  test(
    'APP-PAGES-ACTIVE-MARKER-001: exactly the current preset carries the marker',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a rail whose window defaults to 7d
      await startServerWithSchema(railApp)

      // WHEN: the surface is opened at its default window
      await page.goto('/analytics')

      // THEN: all three presets are present — they are the choice, so none may
      // be hidden — and exactly one is marked. Asserting BOTH halves is what
      // makes this discriminate: with the feature inert the marker is absent
      // everywhere, so the absence half alone would pass for the wrong reason.
      await expect(page.locator('#preset-24h')).toBeVisible()
      await expect(page.locator('#preset-7d')).toBeVisible()
      await expect(page.locator('#preset-30d')).toBeVisible()
      await expect(page.locator('#preset-7d')).toHaveAttribute('aria-current', 'page')
      await expect(page.locator('#preset-24h')).not.toHaveAttribute('aria-current', 'page')
      await expect(page.locator('#preset-30d')).not.toHaveAttribute('aria-current', 'page')
      await expect(page.locator('[aria-current="page"]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-ACTIVE-MARKER-002: the marker MOVES when the window changes',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the same rail
      await startServerWithSchema(railApp)

      // WHEN: a different preset is asked for
      await page.goto('/analytics?period=30d')

      // THEN: the marker is on 30d and off 7d. No static markup can fake this,
      // which is why it is the assertion that cannot pass by accident.
      await expect(page.locator('#preset-30d')).toHaveAttribute('aria-current', 'page')
      await expect(page.locator('#preset-7d')).not.toHaveAttribute('aria-current', 'page')
      await expect(page.locator('[aria-current="page"]')).toHaveCount(1)
    }
  )

  test(
    'APP-PAGES-ACTIVE-MARKER-003: activeProps MERGE over props, swapping a declared className',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: presets whose base class and active class differ
      await startServerWithSchema(railApp)

      // WHEN: the default window is served
      await page.goto('/analytics')

      // THEN: the current preset takes the active class INSTEAD of the base one
      // (key by key, last wins), and its neighbours keep the base. A merge that
      // concatenated would leave both, which is what a selected style usually
      // does not want.
      await expect(page.locator('#preset-7d')).toHaveClass(/font-medium/)
      await expect(page.locator('#preset-7d')).not.toHaveClass(/text-neutral-500/)
      await expect(page.locator('#preset-24h')).toHaveClass(/text-neutral-500/)
      await expect(page.locator('#preset-24h')).not.toHaveClass(/font-medium/)
    }
  )

  test(
    'APP-PAGES-ACTIVE-MARKER-004: the two keys are refused apart, and a two-literal comparison is refused',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: props with nothing to trigger them — a merge that never
      // happens, which at runtime looks exactly like a rail nobody styled
      await expect(
        startServerWithSchema(linkOnly({ activeProps: { 'aria-current': 'page' } }))
      ).rejects.toThrow(/activeProps without activeWhen/)

      // ...and a comparison with nothing to apply
      await expect(
        startServerWithSchema(linkOnly({ activeWhen: { value: '$query.tab', equals: 'one' } }))
      ).rejects.toThrow(/activeWhen without activeProps/)

      // ...and a comparison between two literals, which answers the same on
      // every render: every item of the set is current, or none is
      await expect(
        startServerWithSchema(
          linkOnly({
            activeWhen: { value: 'one', equals: 'one' },
            activeProps: { 'aria-current': 'page' },
          })
        )
      ).rejects.toThrow(/comparing two literals/)
    }
  )

  // ── A shared navigation installed with `vars` ───────────────
  //
  // A component template is placed with `component:` + `vars`, and the vars reach every key of the
  // template, those of its nested children included. So `activeWhen: { value: '$current' }`
  // compares the value the placement gives with `home`, and an item of a shared nav can be the
  // current one. Both halves are asserted: the marker on the item the placement names, and its
  // absence on the others — with the feature inert the absence half alone would pass.

  /** One shared site nav, placed on two pages that each say which they are. */
  const sharedNavApp = {
    name: 'shared-nav-app',
    components: [
      {
        name: 'site-nav',
        type: 'container',
        element: 'nav',
        props: { 'aria-label': 'Site' },
        children: [
          {
            type: 'link',
            content: 'Home',
            props: { id: 'nav-home', href: '/', className: 'text-neutral-500' },
            activeWhen: { value: '$current', equals: 'home' },
            activeProps: { 'aria-current': 'page', className: 'font-medium text-neutral-900' },
          },
          {
            type: 'link',
            content: 'Pricing',
            props: { id: 'nav-pricing', href: '/pricing', className: 'text-neutral-500' },
            activeWhen: { value: '$current', equals: 'pricing' },
            activeProps: {
              'aria-current': 'page',
              className: 'font-medium text-neutral-900',
              'data-section': '$current',
            },
          },
        ],
      },
      {
        name: 'back-home',
        type: 'link',
        content: 'Back to the start',
        props: { id: 'back-home', href: '/' },
        activeWhen: { value: '$current', equals: 'home' },
        activeProps: { 'aria-current': 'page' },
      },
    ],
    pages: [
      {
        id: 'home',
        name: 'home',
        path: '/',
        meta: { lang: 'en-US', title: 'Home', description: 'Home' },
        components: [
          { component: 'site-nav', vars: { current: 'home' } },
          { component: 'back-home', vars: { current: 'home' } },
        ],
      },
      {
        id: 'pricing',
        name: 'pricing',
        path: '/pricing',
        meta: { lang: 'en-US', title: 'Pricing', description: 'Pricing' },
        components: [
          { component: 'site-nav', vars: { current: 'pricing' } },
          { component: 'back-home', vars: { current: 'pricing' } },
        ],
      },
    ],
  } as const

  test(
    'APP-PAGES-ACTIVE-MARKER-005: a template placed with vars marks its root as current when its activeWhen reads a template variable',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a link template whose own activeWhen compares `$current`, placed
      // on the home page with `current: home` and on pricing with `current: pricing`
      await startServerWithSchema(sharedNavApp)

      // WHEN: the home page is served
      await page.goto('/')

      // THEN: the placed link is the current one
      await expect(page.locator('#back-home')).toHaveAttribute('aria-current', 'page')

      // WHEN: the pricing page is served
      await page.goto('/pricing')

      // THEN: the same template, placed with another value, is not current —
      // the marker follows the placement's vars, not a constant
      await expect(page.locator('#back-home')).toBeVisible()
      await expect(page.locator('#back-home')).not.toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'APP-PAGES-ACTIVE-MARKER-006: a shared nav placed with vars marks exactly the nested item its placement names, and swaps its class',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: a site nav template whose links compare `$current`, placed on
      // two pages with two different values
      await startServerWithSchema(sharedNavApp)

      // WHEN: the pricing page is served
      await page.goto('/pricing')

      // THEN: Pricing is the current item, Home is not, and exactly one item of
      // the nav is marked
      // (located by element, not by role: whether a `nav` container keeps its
      // landmark role is a separate contract)
      const nav = page.locator('nav[aria-label="Site"]')
      await expect(nav.locator('#nav-pricing')).toHaveAttribute('aria-current', 'page')
      await expect(nav.locator('#nav-home')).not.toHaveAttribute('aria-current', 'page')
      await expect(nav.locator('[aria-current="page"]')).toHaveCount(1)

      // AND: the activeProps were merged — the class is swapped — and took the
      // vars too: the value they carry is the placement's, not the token
      await expect(nav.locator('#nav-pricing')).toHaveClass(/font-medium/)
      await expect(nav.locator('#nav-pricing')).not.toHaveClass(/text-neutral-500/)
      await expect(nav.locator('#nav-pricing')).toHaveAttribute('data-section', 'pricing')

      // WHEN: the home page is served
      await page.goto('/')

      // THEN: the marker has moved to Home
      await expect(nav.locator('#nav-home')).toHaveAttribute('aria-current', 'page')
      await expect(nav.locator('#nav-pricing')).not.toHaveAttribute('aria-current', 'page')
    }
  )

  test(
    'APP-PAGES-ACTIVE-MARKER-REGRESSION: a period rail marks exactly its current preset, moves the marker with the window, swaps the class, and refuses a marker that can never fire',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      await startServerWithSchema(railApp)

      await test.step('APP-PAGES-ACTIVE-MARKER-001: exactly one preset is current at the default window', async () => {
        await page.goto('/analytics')
        await expect(page.locator('#preset-7d')).toHaveAttribute('aria-current', 'page')
        await expect(page.locator('[aria-current="page"]')).toHaveCount(1)
      })

      await test.step('APP-PAGES-ACTIVE-MARKER-003: the current preset swaps its class', async () => {
        await expect(page.locator('#preset-7d')).toHaveClass(/font-medium/)
        await expect(page.locator('#preset-24h')).toHaveClass(/text-neutral-500/)
      })

      await test.step('APP-PAGES-ACTIVE-MARKER-002: the marker moves with the window', async () => {
        await page.goto('/analytics?period=30d')
        await expect(page.locator('#preset-30d')).toHaveAttribute('aria-current', 'page')
        await expect(page.locator('#preset-7d')).not.toHaveAttribute('aria-current', 'page')
      })

      await test.step('APP-PAGES-ACTIVE-MARKER-004: a two-literal comparison is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'active-marker-refusal-regression-app',
          pages: [
            {
              id: 'nav',
              name: 'nav',
              path: '/nav',
              meta: { lang: 'en-US', title: 'Nav', description: 'Nav' },
              components: [
                {
                  type: 'link',
                  content: 'One',
                  props: { href: '/nav?tab=one' },
                  activeWhen: { value: 'one', equals: 'one' },
                  activeProps: { 'aria-current': 'page' },
                },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/comparing two literals/)
      })

      await test.step('APP-PAGES-ACTIVE-MARKER-006: a shared nav placed with vars marks the item its placement names', async () => {
        await startServerWithSchema(sharedNavApp, { freshDatabase: true })
        await page.goto('/pricing')
        const nav = page.locator('nav[aria-label="Site"]')
        await expect(nav.locator('#nav-pricing')).toHaveAttribute('aria-current', 'page')
        await expect(nav.locator('[aria-current="page"]')).toHaveCount(1)
        await expect(nav.locator('#nav-pricing')).toHaveAttribute('data-section', 'pricing')
      })

      await test.step('APP-PAGES-ACTIVE-MARKER-005: a template root placed with vars is current only where its vars say so', async () => {
        await expect(page.locator('#back-home')).not.toHaveAttribute('aria-current', 'page')
        await page.goto('/')
        await expect(page.locator('#back-home')).toHaveAttribute('aria-current', 'page')
      })
    }
  )
})
