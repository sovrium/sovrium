/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForAnswer } from '@/specs/helpers/first-answers'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for `page.window` — a relative look-back window selected from the
 * URL and resolved to absolute instants at render.
 *
 * Source: src/domain/models/app/pages/window.ts
 * Source: src/domain/models/app/pages/window-props.ts
 * Source: src/domain/models/app/pages/page-binding-validation.ts
 *
 * The analytics readers require absolute ISO `from` / `to`. A `dataSource.system.query` value is a
 * static literal, and `$query.period` substitutes the preset id `7d`, which is not a timestamp. So
 * `page.query` alone gives an analytics surface a period SELECTOR and no period: `page.window` is
 * what computes one.
 *
 * The five references this locks — `$window.start`, `$window.end`,
 * `$window.granularity`, `$window.label`, `$window.id` — resolve ONCE per
 * render. A page whose panels each read the clock for themselves would drift
 * its windows apart by however long the render took, and a surface reporting
 * two periods at once invites the operator to compare them.
 *
 * A figure is indistinguishable at any window: 412 over seven days and 412
 * over all time are the same three digits. `$window.label` is why the surface
 * can say which one it is showing, and `-004` pins that it says it out loud.
 *
 * The chart's read reaches the page by whichever door the engine chose: the
 * page's data block (read by the server, as the reader, while drawing the
 * page) or a read the chart sends after load. The criteria read the window's
 * instants off that read's query, never off one door.
 */

const ADMIN = { email: 'admin@example.com', password: 'AdminPass123!', name: 'Analytics Admin' }

/**
 * An analytics surface shaped like the Links console: three presets, a chart
 * reading the window, and one line of copy naming it.
 *
 * `7d` and `30d` declare neither `granularity` nor `label`, so `-003` also
 * proves the derivations fire rather than leaving the keys absent.
 */
const windowApp = {
  name: 'relative-window-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  analytics: true,
  pages: [
    {
      id: 'analytics',
      name: 'analytics',
      path: '/analytics',
      meta: { lang: 'en-US', title: 'Analytics', description: 'Traffic over a window' },
      window: {
        param: 'period',
        default: '7d',
        presets: [
          { id: '24h', granularity: 'hour', label: 'last 24 hours' },
          { id: '7d' },
          { id: '30d' },
        ],
      },
      components: [
        {
          type: 'chart',
          props: { id: 'traffic-chart' },
          dataSource: {
            system: {
              endpoint: '/api/analytics/overview',
              query: {
                from: '$window.start',
                to: '$window.end',
                granularity: '$window.granularity',
              },
            },
          },
        },
        {
          type: 'text',
          element: 'p',
          props: { id: 'window-copy' },
          content: 'Measured over the $window.label.',
        },
        {
          type: 'link',
          props: { id: 'preset-30d', href: '/analytics?period=30d' },
          content: '30d',
        },
        {
          type: 'text',
          props: { id: 'active-preset' },
          content: '$window.id',
        },
      ],
    },
  ],
} as const

/**
 * The query of the first answer of the chart's read of `/api/analytics/overview`
 * after `path` is opened, whichever door brought it: the page's data block (the
 * server read it as the reader while drawing the page), or a read the chart
 * sent after load. The window's instants are the query the read was made with.
 */
const windowQueryAt = async (
  page: Page,
  path: string
): Promise<Readonly<Record<string, string>>> => {
  const answered = waitForAnswer(page, '/api/analytics/overview')
  await page.goto(path)
  const { query } = await answered
  return query
}

/** The span of a window query, in milliseconds. */
const spanOf = (query: Readonly<Record<string, string>>): number =>
  Date.parse(query.to ?? '') - Date.parse(query.from ?? '')

test.describe('US-PAGES-DATA-COMPONENTS-DATA-BINDING-RELATIVE-WINDOW: relative window', () => {
  test(
    'APP-PAGES-RELATIVE-WINDOW-001: $window.start and $window.end reach the query as ISO instants, never as the literal reference',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a chart whose query is written in terms of the window
      await startServerWithSchema(windowApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the surface is loaded at its default window
      const query = await windowQueryAt(page, '/analytics')

      // THEN: the reader was asked for a real interval
      expect(query.from).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      expect(query.to).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      expect(Object.values(query).filter((value) => value.includes('$window'))).toHaveLength(0)
    }
  )

  test(
    'APP-PAGES-RELATIVE-WINDOW-002: selecting a wider preset widens the interval against the same end',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the same surface and its three presets
      await startServerWithSchema(windowApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the 24-hour window is read
      const shortSpan = spanOf(await windowQueryAt(page, '/analytics?period=24h'))

      // WHEN: the 30-day window is read from the SAME page definition
      const longSpan = spanOf(await windowQueryAt(page, '/analytics?period=30d'))

      // THEN: the span, not the page, changed — roughly a day against a month
      expect(Math.round(shortSpan / 3_600_000)).toBe(24)
      expect(Math.round(longSpan / 86_400_000)).toBe(30)
    }
  )

  test(
    'APP-PAGES-RELATIVE-WINDOW-003: granularity resolves per preset, declared or derived',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: 24h declares `hour`; 7d declares nothing and must derive `day`
      await startServerWithSchema(windowApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the hourly preset is read
      const hourly = await windowQueryAt(page, '/analytics?period=24h')

      // THEN: the declared bucket width is sent
      expect(hourly.granularity).toBe('hour')

      // WHEN: the preset declaring none is read
      const weekly = await windowQueryAt(page, '/analytics?period=7d')

      // THEN: it derives `day` — an hourly bucket over a week plots 168 points
      expect(weekly.granularity).toBe('day')
    }
  )

  test(
    'APP-PAGES-RELATIVE-WINDOW-004: the surface says which window it is showing, and marks the active preset',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: a line of copy written in terms of `$window.label`
      await startServerWithSchema(windowApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: the declared-label preset is read
      await page.goto('/analytics?period=24h')

      // THEN: the declared phrase is printed, and the active id is available to
      // mark a selector with
      await expect(page.locator('#window-copy')).toHaveText('Measured over the last 24 hours.')
      await expect(page.locator('#active-preset')).toHaveText('24h')

      // WHEN: a preset declaring no label is read
      await page.goto('/analytics?period=30d')

      // THEN: the phrase derives from the span rather than going blank
      await expect(page.locator('#window-copy')).toHaveText('Measured over the last 30 days.')
    }
  )

  test(
    'APP-PAGES-RELATIVE-WINDOW-005: an undeclared preset falls back to the default and answers 200',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      // GIVEN: the surface, and a stale bookmark naming a window it never had
      await startServerWithSchema(windowApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      // WHEN: that URL is opened
      const response = await page.goto('/analytics?period=forever')

      // THEN: 200 with the default window — refusing would turn a shared link
      // into a broken page over a parameter the visitor never typed.
      expect(response?.status()).toBe(200)
      await expect(page.locator('#active-preset')).toHaveText('7d')
    }
  )

  test(
    'APP-PAGES-RELATIVE-WINDOW-006: a default naming no declared preset is refused at boot, listing the ids',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: a window whose fallback is unselectable
      const boot = startServerWithSchema({
        name: 'unselectable-default-window-app',
        pages: [
          {
            id: 'analytics',
            name: 'analytics',
            path: '/analytics',
            meta: { lang: 'en-US', title: 'Analytics', description: 'Traffic' },
            window: { default: '90d', presets: [{ id: '24h' }, { id: '7d' }] },
            components: [{ type: 'text', content: 'Showing $window.label' }],
          },
        ],
      })

      // THEN: refused offline, naming the default AND what is on offer
      await expect(boot).rejects.toThrow(/90d/)
      await expect(boot).rejects.toThrow(/24h, 7d/)
    }
  )

  test(
    'APP-PAGES-RELATIVE-WINDOW-007: a preset id that is not a span is refused at boot, naming the grammar',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN/WHEN: `all` names no interval, so no `from` could be computed for
      // it — and the failure would be a reader 400 with nothing pointing here.
      const boot = startServerWithSchema({
        name: 'unparseable-window-preset-app',
        pages: [
          {
            id: 'analytics',
            name: 'analytics',
            path: '/analytics',
            meta: { lang: 'en-US', title: 'Analytics', description: 'Traffic' },
            window: { default: '7d', presets: [{ id: '7d' }, { id: 'all' }] },
            components: [{ type: 'text', content: 'Showing $window.label' }],
          },
        ],
      })

      // THEN: refused offline, naming the offender and what would be accepted
      await expect(boot).rejects.toThrow(/all/)
      await expect(boot).rejects.toThrow(/h, d or w/)
    }
  )

  test(
    'APP-PAGES-RELATIVE-WINDOW-REGRESSION: an analytics surface reads a real interval per preset, names its window, and refuses an unselectable default',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, signIn }) => {
      await startServerWithSchema(windowApp, { adminBootstrap: ADMIN })
      await signIn({ email: ADMIN.email, password: ADMIN.password })

      await test.step('APP-PAGES-RELATIVE-WINDOW-001: the query carries ISO instants, not the reference', async () => {
        const query = await windowQueryAt(page, '/analytics')
        expect(query.from).toMatch(/^\d{4}-\d{2}-\d{2}T/)
      })

      await test.step('APP-PAGES-RELATIVE-WINDOW-002: a wider preset widens the interval', async () => {
        const span = spanOf(await windowQueryAt(page, '/analytics?period=30d'))
        expect(Math.round(span / 86_400_000)).toBe(30)
      })

      await test.step('APP-PAGES-RELATIVE-WINDOW-003: granularity derives when the preset declares none', async () => {
        const query = await windowQueryAt(page, '/analytics?period=7d')
        expect(query.granularity).toBe('day')
      })

      await test.step('APP-PAGES-RELATIVE-WINDOW-004: the surface names the window it is showing', async () => {
        await page.goto('/analytics?period=24h')
        await expect(page.locator('#window-copy')).toHaveText('Measured over the last 24 hours.')
      })

      await test.step('APP-PAGES-RELATIVE-WINDOW-005: a stale bookmark falls back rather than breaking', async () => {
        const response = await page.goto('/analytics?period=forever')
        expect(response?.status()).toBe(200)
        await expect(page.locator('#active-preset')).toHaveText('7d')
      })

      await test.step('APP-PAGES-RELATIVE-WINDOW-006: an unselectable default is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'unselectable-default-window-regression-app',
          pages: [
            {
              id: 'analytics',
              name: 'analytics',
              path: '/analytics',
              meta: { lang: 'en-US', title: 'Analytics', description: 'Traffic' },
              window: { default: '90d', presets: [{ id: '24h' }, { id: '7d' }] },
              components: [{ type: 'text', content: 'Showing $window.label' }],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/90d/)
      })

      await test.step('APP-PAGES-RELATIVE-WINDOW-007: a preset id that is not a span is refused at boot', async () => {
        const boot = startServerWithSchema({
          name: 'unparseable-window-preset-regression-app',
          pages: [
            {
              id: 'analytics',
              name: 'analytics',
              path: '/analytics',
              meta: { lang: 'en-US', title: 'Analytics', description: 'Traffic' },
              window: { default: '7d', presets: [{ id: '7d' }, { id: 'all' }] },
              components: [{ type: 'text', content: 'Showing $window.label' }],
            },
          ],
        })
        await expect(boot).rejects.toThrow(/h, d or w/)
      })
    }
  )
})
