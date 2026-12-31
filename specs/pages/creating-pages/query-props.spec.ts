/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `page.query` — URL query parameters as declared page inputs.
 *
 * Source: src/domain/models/app/pages/query.ts
 * Source: src/domain/models/app/pages/page.ts
 * Source: src/domain/models/app/pages/page-binding-validation.ts
 *
 * A dashboard whose period selector changes what it shows says so with `page.query`: `vars` are
 * fixed at author time, and `page.query` opens one URL parameter per entry as `$query.<name>`.
 *
 * The design decision this file exists to pin is the CLOSED allow-list and its
 * consequence: an unknown value falls back to `default` and the page answers
 * **200**, never 400. A query string is attacker-controlled and a stale bookmark
 * is not an error condition, so refusing one would turn a shared link into a
 * broken page. Bounding the accepted set to `enum` is also what keeps the
 * response space finite — `enum.length` renderings rather than one per
 * arbitrary string — so a rendered page stays cacheable per value.
 */

const dashboardApp = {
  name: 'query-props-app',
  pages: [
    {
      id: 'dashboard',
      name: 'dashboard',
      path: '/dashboard',
      meta: { lang: 'en-US', title: 'Dashboard', description: 'Activity over a period' },
      query: {
        period: { default: '7d', enum: ['24h', '7d', '30d'] },
      },
      components: [
        {
          type: 'text',
          props: { id: 'period-label' },
          content: 'Showing the last $query.period',
        },
      ],
    },
  ],
} as const

/**
 * A FILTER rather than a period selector, because the two want opposite things
 * from an unknown value.
 *
 * A stale `?period=90d` should show the same dashboard a bare `/dashboard`
 * shows. A stale `?category=nonsense` should NOT show the unfiltered grid — that
 * is the page answering a question nobody asked. `unknown` is a declared member
 * so the resolved value stays inside the allow-list, which is what keeps the
 * response space finite and the rendered page cacheable per value.
 */
const filterApp = {
  name: 'query-props-filter-app',
  pages: [
    {
      id: 'kit',
      name: 'kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'Component types' },
      query: {
        category: { default: 'all', enum: ['all', 'interactive', 'unknown'], onUnknown: 'unknown' },
      },
      components: [
        { type: 'text', props: { id: 'category-label' }, content: 'Showing $query.category' },
      ],
    },
  ],
} as const

test.describe('US-PAGES-CREATING-PAGES-QUERY-PROPS: Query Props', () => {
  test(
    'APP-PAGES-QUERY-PROPS-001: a page with no query string renders its declared default',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: period defaults to 7d
      await startServerWithSchema(dashboardApp)

      // WHEN: the page is loaded with no query string
      await page.goto('/dashboard')

      // THEN: the default is what $query.period resolved to
      await expect(page.locator('#period-label')).toHaveText('Showing the last 7d')
    }
  )

  test(
    'APP-PAGES-QUERY-PROPS-002: a permitted value in the URL changes what the page renders',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: 30d is one of the declared enum values
      await startServerWithSchema(dashboardApp)

      // WHEN: the page is loaded with ?period=30d
      await page.goto('/dashboard?period=30d')

      // THEN: the URL value, not the default, reaches the render
      await expect(page.locator('#period-label')).toHaveText('Showing the last 30d')
    }
  )

  test(
    'APP-PAGES-QUERY-PROPS-003: a value outside the allow-list falls back to the default and still answers 200',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: "bogus" is not in the enum
      await startServerWithSchema(dashboardApp)

      // WHEN: the page is requested with the unknown value
      const response = await page.request.get('/dashboard?period=bogus')

      // THEN: the page renders — a query string never turns a link into an error
      expect(response.status()).toBe(200)

      // AND: it renders exactly as though the parameter had been absent
      await page.goto('/dashboard?period=bogus')
      await expect(page.locator('#period-label')).toHaveText('Showing the last 7d')
    }
  )

  test(
    'APP-PAGES-QUERY-PROPS-004: two permitted values render differently within one session',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: one page definition and two permitted values
      await startServerWithSchema(dashboardApp)

      // WHEN: both are visited in turn
      await page.goto('/dashboard?period=24h')
      await expect(page.locator('#period-label')).toHaveText('Showing the last 24h')
      await page.goto('/dashboard?period=30d')

      // THEN: the second is NOT served the first's rendering — a page cache keyed
      // on path alone would fail exactly here.
      await expect(page.locator('#period-label')).toHaveText('Showing the last 30d')
    }
  )

  test(
    'APP-PAGES-QUERY-PROPS-005: a default outside its own enum is refused at boot, naming the property',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a default the allow-list does not permit
      const boot = startServerWithSchema({
        name: 'unreachable-default-app',
        pages: [
          {
            id: 'dashboard',
            name: 'dashboard',
            path: '/dashboard',
            meta: { lang: 'en-US', title: 'Dashboard', description: 'Activity' },
            query: { period: { default: '90d', enum: ['24h', '7d'] } },
            components: [{ type: 'text', props: { id: 'period-label' }, content: '$query.period' }],
          },
        ],
      })

      // THEN: the app refuses to start and names the property and the value
      await expect(boot).rejects.toThrow(/period/)
      await expect(boot).rejects.toThrow(/90d/)
    }
  )

  test(
    'APP-PAGES-QUERY-PROPS-006: an unknown value resolves to onUnknown while an omitted one still resolves to the default',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // `default` answers two questions at once — "the URL omitted it" and "the
      // URL said something we do not accept" — and for a FILTER that is wrong in
      // a way the page cannot repair: `?category=nonsense` renders the
      // unfiltered grid, so the page confidently answers a question nobody
      // asked. A config page has no `if`, so the only way it can say "no such
      // category" is for the two cases to arrive as two different values.
      //
      // GIVEN: A filter declaring a member for the unknown case
      await startServerWithSchema(filterApp)

      // WHEN: The page is loaded with no query string
      await page.goto('/kit')

      // THEN: The default — omission is not an error, and did not change
      await expect(page.locator('#category-label')).toHaveText('Showing all')

      // WHEN: A permitted value is supplied
      await page.goto('/kit?category=interactive')

      // THEN: That value reaches the render — the positive control, without
      // which the two answers below could both be a page that ignores the URL
      await expect(page.locator('#category-label')).toHaveText('Showing interactive')

      // WHEN: A value the allow-list does not permit is supplied
      const response = await page.goto('/kit?category=nonsense')

      // THEN: Still 200. A query string is attacker-controlled and a stale
      // bookmark is not an error condition; refusing it would turn a shared link
      // into a broken page.
      expect(response?.status()).toBe(200)

      // AND: it resolves to `onUnknown`, NOT to the default — which is the whole
      // delta, and the thing a page needs in order to say the value was wrong
      await expect(page.locator('#category-label')).toHaveText('Showing unknown')

      // AND: the key present with an EMPTY value counts as unknown too. The
      // empty string can never be an enum member, so "supplied, and not
      // accepted" is the only true reading of it — and a page that distinguishes
      // the two cases at all should not have a silent third one.
      await page.goto('/kit?category=')
      await expect(page.locator('#category-label')).toHaveText('Showing unknown')
    }
  )

  test(
    'APP-PAGES-QUERY-PROPS-007: an onUnknown outside its own enum is refused at boot, naming the key it came from',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // A fallback the page can never reach is exactly the config-time typo the
      // allow-list exists to catch — and it is worse than an unreachable
      // `default`, because `visibility.query` values are checked against this
      // same enum, so no gate could ever name the state it would resolve to.
      //
      // GIVEN/WHEN: An onUnknown the allow-list does not permit
      const boot = startServerWithSchema({
        name: 'unreachable-on-unknown-app',
        pages: [
          {
            id: 'kit',
            name: 'kit',
            path: '/kit',
            meta: { lang: 'en-US', title: 'Kit', description: 'Types' },
            query: { category: { default: 'all', enum: ['all'], onUnknown: 'nope' } },
            components: [
              { type: 'text', props: { id: 'category-label' }, content: '$query.category' },
            ],
          },
        ],
      })

      // THEN: The app refuses to start, naming the property, the KEY and the
      // value — the key because an author with an unreachable `default` and an
      // unreachable `onUnknown` needs to be told which of the two is wrong
      await expect(boot).rejects.toThrow(/category/)
      await expect(boot).rejects.toThrow(/onUnknown/)
      await expect(boot).rejects.toThrow(/nope/)
    }
  )

  test(
    'APP-PAGES-QUERY-PROPS-REGRESSION: a declared query property drives the render, falls back on an unknown value, and rejects an unreachable default',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      await startServerWithSchema(dashboardApp)

      await test.step('APP-PAGES-QUERY-PROPS-001: no query string renders the default', async () => {
        await page.goto('/dashboard')
        await expect(page.locator('#period-label')).toHaveText('Showing the last 7d')
      })

      await test.step('APP-PAGES-QUERY-PROPS-002: a permitted value changes the render', async () => {
        await page.goto('/dashboard?period=30d')
        await expect(page.locator('#period-label')).toHaveText('Showing the last 30d')
      })

      await test.step('APP-PAGES-QUERY-PROPS-003: an unknown value falls back and still answers 200', async () => {
        const response = await page.request.get('/dashboard?period=bogus')
        expect(response.status()).toBe(200)
        await page.goto('/dashboard?period=bogus')
        await expect(page.locator('#period-label')).toHaveText('Showing the last 7d')
      })

      await test.step('APP-PAGES-QUERY-PROPS-004: two permitted values render differently in one session', async () => {
        await page.goto('/dashboard?period=24h')
        await expect(page.locator('#period-label')).toHaveText('Showing the last 24h')
        await page.goto('/dashboard?period=30d')
        await expect(page.locator('#period-label')).toHaveText('Showing the last 30d')
      })

      // Reboots onto the FILTER app, because the delta this step exists for is
      // only visible where `onUnknown` is declared: without it, "omitted" and
      // "not accepted" both resolve to the default and the two are
      // indistinguishable. Ordered before `-005`, which drops this server.
      await test.step('APP-PAGES-QUERY-PROPS-006: an unknown value resolves to onUnknown while an omitted one still resolves to the default', async () => {
        await startServerWithSchema(filterApp)

        await page.goto('/kit')
        await expect(page.locator('#category-label')).toHaveText('Showing all')

        // The positive control: without it both answers below could be a page
        // that ignores the URL entirely.
        await page.goto('/kit?category=interactive')
        await expect(page.locator('#category-label')).toHaveText('Showing interactive')

        const response = await page.goto('/kit?category=nonsense')
        expect(response?.status()).toBe(200)
        await expect(page.locator('#category-label')).toHaveText('Showing unknown')

        // Present-and-empty counts as unknown too — the empty string can never
        // be an enum member, so there is no silent third case.
        await page.goto('/kit?category=')
        await expect(page.locator('#category-label')).toHaveText('Showing unknown')
      })

      await test.step('APP-PAGES-QUERY-PROPS-005: an unreachable default is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'unreachable-default-regression-app',
          pages: [
            {
              id: 'dashboard',
              name: 'dashboard',
              path: '/dashboard',
              meta: { lang: 'en-US', title: 'Dashboard', description: 'Activity' },
              query: { period: { default: '90d', enum: ['24h', '7d'] } },
              components: [
                { type: 'text', props: { id: 'period-label' }, content: '$query.period' },
              ],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/90d/)
      })

      await test.step('APP-PAGES-QUERY-PROPS-007: an onUnknown outside its own enum is refused at boot, naming the key', async () => {
        const boot = startServerWithSchema({
          name: 'unreachable-on-unknown-regression-app',
          pages: [
            {
              id: 'kit',
              name: 'kit',
              path: '/kit',
              meta: { lang: 'en-US', title: 'Kit', description: 'Types' },
              query: { category: { default: 'all', enum: ['all'], onUnknown: 'nope' } },
              components: [
                { type: 'text', props: { id: 'category-label' }, content: '$query.category' },
              ],
            },
          ],
        })
        // The KEY as well as the value: an author with an unreachable `default`
        // AND an unreachable `onUnknown` has to be told which of the two is wrong.
        await expect(boot).rejects.toThrow(/onUnknown/)
        await expect(boot).rejects.toThrow(/nope/)
      })
    }
  )
})
