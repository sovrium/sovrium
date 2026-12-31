/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables } from '@/specs/fixtures'
import type { Locator, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for a component's own `classes` — classes keyed by the PART of the
 * component they land on, with the `current` state for the entry that points at
 * the page being read.
 *
 * Source story: docs/user-stories/as-developer/design/component-classes.md
 *   → US-DESIGN-COMPONENT-CLASSES
 *
 * Every assertion compares a COMPUTED style against a reference element that
 * carries the same utility as a plain `className`. Comparing computed values
 * rather than class names is deliberate: a class that reaches the element but
 * never reaches the stylesheet (the CSS candidate harvest reads `className`
 * keys only) paints nothing, and a class-name assertion would call that green.
 */

/** The computed value of one CSS property on the first element a locator matches. */
const computed = (locator: Locator, property: string): Promise<string> =>
  locator.evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property)

/** A reference swatch: one `text` carrying the utility under test as a plain class. */
const reference = (testId: string, className: string) => ({
  type: 'text' as const,
  element: 'span' as const,
  content: testId,
  props: { 'data-testid': testId, className },
})

const refValue = (page: Page, testId: string, property: string): Promise<string> =>
  computed(page.getByTestId(testId), property)

/** A two-entry sidebar, the first entry being the page served at `/`. */
const sidebar = (extra: Readonly<Record<string, unknown>> = {}) => ({
  type: 'sidebar' as const,
  groups: [
    {
      label: 'Workspace',
      items: [
        { label: 'Pipeline', href: '/', badge: '12' },
        { label: 'Contacts', href: '/contacts' },
      ],
    },
  ],
  ...extra,
})

const shellPage = (components: readonly unknown[]) => ({
  name: 'home',
  path: '/',
  meta: { lang: 'en-US', title: 'Pipeline', description: 'Component classes' },
  components,
})

test.describe('US-DESIGN-COMPONENT-CLASSES: classes by part on one component', () => {
  test(
    'APP-COMPONENT-CLASSES-001: a sidebar link part takes its classes, and only the current link takes the current state',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a sidebar whose `link` part sets a height and a muted ink, and
      // whose `current` state paints the current link on the accent's ground
      await startServerWithSchema({
        name: 'classes-sidebar-current',
        pages: [
          shellPage([
            sidebar({
              classes: {
                parts: { link: 'h-8 rounded-md px-2.5 text-muted-foreground' },
                states: {
                  current: { link: 'bg-primary-subtle font-medium text-primary-subtle-fg' },
                },
              },
            }),
            reference('ref-current-ground', 'bg-primary-subtle'),
            reference('ref-current-ink', 'text-primary-subtle-fg'),
            reference('ref-muted-ink', 'text-muted-foreground'),
          ]),
        ],
      })

      // WHEN: the reader opens the page the first entry points at
      await page.goto('/')
      const current = page.getByRole('link', { name: 'Pipeline' })
      const other = page.getByRole('link', { name: 'Contacts' })
      await expect(current).toHaveAttribute('aria-current', 'page')

      // THEN: both links take the part's height (h-8 = 2rem = 32px)
      await expect(current).toHaveCSS('height', '32px')
      await expect(other).toHaveCSS('height', '32px')

      // AND: the current link paints on the accent ground, in the accent ink
      await expect(current).toHaveCSS(
        'background-color',
        await refValue(page, 'ref-current-ground', 'background-color')
      )
      await expect(current).toHaveCSS('color', await refValue(page, 'ref-current-ink', 'color'))

      // AND: the other link keeps the muted ink and no accent ground
      await expect(other).toHaveCSS('color', await refValue(page, 'ref-muted-ink', 'color'))
      await expect(other).not.toHaveCSS(
        'background-color',
        await refValue(page, 'ref-current-ground', 'background-color')
      )
    }
  )

  test(
    'APP-COMPONENT-CLASSES-002: the groupLabel and badge parts of a sidebar take their classes',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a sidebar whose group heading is set in the mono face, uppercase,
      // and whose entry count drops its pill for a bare mono figure
      await startServerWithSchema({
        name: 'classes-sidebar-parts',
        pages: [
          shellPage([
            sidebar({
              classes: {
                parts: {
                  groupLabel: 'font-mono uppercase tracking-wider',
                  badge: 'bg-transparent px-0 font-mono',
                },
              },
            }),
            reference('ref-mono', 'font-mono'),
          ]),
        ],
      })

      // WHEN: the page loads
      await page.goto('/')

      // THEN: the group heading reads "Workspace" in uppercase, in the mono face
      const heading = page.getByText('Workspace', { exact: true })
      await expect(heading).toHaveCSS('text-transform', 'uppercase')
      await expect(heading).toHaveCSS(
        'font-family',
        await refValue(page, 'ref-mono', 'font-family')
      )

      // AND: the "12" count beside Pipeline has a transparent ground and no side padding
      const badge = page.getByRole('link', { name: /Pipeline/ }).getByText('12', { exact: true })
      await expect(badge).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(badge).toHaveCSS('padding-left', '0px')
      await expect(badge).toHaveCSS('font-family', await refValue(page, 'ref-mono', 'font-family'))
    }
  )

  test(
    'APP-COMPONENT-CLASSES-003: an instance’s classes win over design.components for that type, and other instances keep the app-wide look',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: every sidebar link is 32px tall app-wide; one sidebar asks for 40px
      await startServerWithSchema({
        name: 'classes-layering',
        design: { components: { sidebar: { parts: { link: 'h-8' } } } },
        pages: [
          shellPage([
            { ...sidebar(), props: { 'data-testid': 'app-wide' } },
            {
              type: 'sidebar' as const,
              props: { 'data-testid': 'this-one' },
              classes: { parts: { link: 'h-10' } },
              groups: [{ label: 'Reports', items: [{ label: 'Revenue', href: '/revenue' }] }],
            },
          ]),
        ],
      })

      // WHEN: the page loads
      await page.goto('/')

      // THEN: the sidebar with no classes takes the app-wide 32px
      await expect(page.getByTestId('app-wide').getByRole('link', { name: 'Contacts' })).toHaveCSS(
        'height',
        '32px'
      )

      // AND: the sidebar that declares its own link classes is 40px (h-10)
      await expect(page.getByTestId('this-one').getByRole('link', { name: 'Revenue' })).toHaveCSS(
        'height',
        '40px'
      )
    }
  )

  test(
    'APP-COMPONENT-CLASSES-004: the item, title, subtitle and meta parts of a list take their classes',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a list of open tickets whose rows are padded, whose title is
      // semibold, whose subtitle is muted, and whose trailing metadata reads in error
      await startServerWithSchema({
        name: 'classes-list-parts',
        design: { colors: { error: 'oklch(0.53 0.17 25)' } },
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            name: 'tickets',
            fields: [
              { name: 'subject', type: 'single-line-text' as const },
              { name: 'requester', type: 'single-line-text' as const },
              { name: 'due', type: 'single-line-text' as const },
            ],
          },
        ],
        pages: [
          shellPage([
            {
              type: 'list' as const,
              dataSource: { table: 'tickets' },
              listDisplay: {
                itemTemplate: {
                  title: '$record.subject',
                  subtitle: '$record.requester',
                  metadata: [{ field: 'due' }],
                },
              },
              classes: {
                parts: {
                  item: 'px-3',
                  title: 'font-semibold',
                  subtitle: 'text-muted-foreground',
                  meta: 'text-error',
                },
              },
            },
            reference('ref-muted', 'text-muted-foreground'),
            reference('ref-error', 'text-error'),
          ]),
        ],
      } as const)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO tickets (subject, requester, due) VALUES ('Invoice PDF is blank', 'Nadia Benali', 'Overdue')",
      ])

      // WHEN: the list loads
      await page.goto('/')
      const row = page.getByRole('listitem').filter({ hasText: 'Invoice PDF is blank' })
      await expect(row).toBeVisible()

      // THEN: each named part carries its own classes
      await expect(row).toHaveCSS('padding-left', '12px')
      await expect(row.getByText('Invoice PDF is blank')).toHaveCSS('font-weight', '600')
      await expect(row.getByText('Nadia Benali')).toHaveCSS(
        'color',
        await refValue(page, 'ref-muted', 'color')
      )
      await expect(row.getByText('Overdue')).toHaveCSS(
        'color',
        await refValue(page, 'ref-error', 'color')
      )
    }
  )

  test(
    'APP-COMPONENT-CLASSES-005: the caption and chip parts of a table, and the value part of a KPI, take their classes',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: a static pricing table whose caption is for screen readers only,
      // a records table whose option chips are fully rounded, and a KPI whose
      // value is drawn in the mono face
      await startServerWithSchema({
        name: 'classes-table-kpi-parts',
        auth: { strategies: [{ type: 'emailAndPassword' as const }] },
        tables: [
          {
            name: 'orders',
            fields: [
              { name: 'reference', type: 'single-line-text' as const },
              {
                name: 'state',
                type: 'single-select' as const,
                options: [{ value: 'Shipped', color: '#10B981' }, 'Pending'],
              },
            ],
          },
        ],
        pages: [
          shellPage([
            {
              type: 'table' as const,
              caption: 'Plans and prices',
              tableHeaders: ['Plan', 'Price'],
              tableRows: [
                ['Starter', '19 EUR'],
                ['Pro', '119 EUR'],
              ],
              classes: { parts: { caption: 'sr-only' } },
            },
            {
              type: 'table' as const,
              dataSource: { table: 'orders' },
              columns: [{ field: 'reference' }, { field: 'state' }],
              classes: { parts: { chip: 'rounded-full' } },
            },
            {
              type: 'kpi' as const,
              label: 'Orders',
              dataSource: { table: 'orders' },
              kpiAggregate: { function: 'count' },
              classes: { parts: { value: 'font-mono' } },
            },
            reference('ref-mono', 'font-mono'),
          ]),
        ],
      } as const)
      await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
      await executeQuery([
        "INSERT INTO orders (reference, state) VALUES ('ORD-1042', 'Shipped')",
        "INSERT INTO orders (reference, state) VALUES ('ORD-1043', 'Pending')",
      ])

      // WHEN: the page loads
      await page.goto('/')

      // THEN: the caption is still in the accessibility tree but takes no room
      const caption = page.locator('caption', { hasText: 'Plans and prices' })
      await expect(caption).toHaveCSS('position', 'absolute')
      await expect(caption).toHaveCSS('width', '1px')
      await expect(page.getByRole('table', { name: 'Plans and prices' })).toBeVisible()

      // AND: the Shipped chip is fully rounded (rounded-full = calc(infinity * 1px))
      const chip = page.locator('td[data-field="state"] [data-component-type="badge"]', {
        hasText: 'Shipped',
      })
      await expect(chip).toBeVisible()
      const radius = await computed(chip, 'border-top-left-radius')
      expect(Number.parseFloat(radius)).toBeGreaterThan(1000)

      // AND: the KPI value "2" is drawn in the mono face
      const value = page.locator('[data-role="kpi-value"]')
      await expect(value).toHaveText('2')
      await expect(value).toHaveCSS('font-family', await refValue(page, 'ref-mono', 'font-family'))
    }
  )

  test(
    'APP-COMPONENT-CLASSES-006: the prose parts of a markdown text take their classes',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: one markdown sentence with an inline code span and a link, whose
      // paragraph is muted, whose code is set in the mono face, and whose link
      // carries the accent
      await startServerWithSchema({
        name: 'classes-prose-parts',
        pages: [
          shellPage([
            {
              type: 'text' as const,
              element: 'p' as const,
              content: 'Run `sovrium start`, then read the [quick start](/docs).',
              props: { format: 'markdown', 'data-testid': 'intro' },
              classes: {
                parts: {
                  paragraph: 'text-muted-foreground',
                  inlineCode: 'font-mono',
                  link: 'text-primary underline',
                },
              },
            },
            reference('ref-muted', 'text-muted-foreground'),
            reference('ref-mono', 'font-mono'),
            reference('ref-primary', 'text-primary'),
          ]),
        ],
      })

      // WHEN: the page loads
      await page.goto('/')
      const intro = page.getByTestId('intro')

      // THEN: the paragraph is muted, the code is mono, the link is the accent
      // The paragraph part is the rendered paragraph — the root itself when it is the `p`.
      const paragraph = (await intro.locator('p').count()) > 0 ? intro.locator('p').first() : intro
      await expect(paragraph).toHaveCSS('color', await refValue(page, 'ref-muted', 'color'))
      await expect(intro.locator('code', { hasText: 'sovrium start' })).toHaveCSS(
        'font-family',
        await refValue(page, 'ref-mono', 'font-family')
      )
      const link = intro.getByRole('link', { name: 'quick start' })
      await expect(link).toHaveCSS('color', await refValue(page, 'ref-primary', 'color'))
      await expect(link).toHaveCSS('text-decoration-line', 'underline')
    }
  )

  test(
    'APP-COMPONENT-CLASSES-007: a state class list that repeats its own prefix is refused at boot, naming the class',
    { tag: ['@spec', '@domain:design'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a sidebar whose `current` state writes the prefix the engine adds
      const config = {
        name: 'classes-doubled-prefix',
        pages: [
          shellPage([
            sidebar({
              classes: {
                states: { current: { link: 'aria-[current=page]:bg-primary-subtle' } },
              },
            }),
          ]),
        ],
      }

      // WHEN: the app boots
      // THEN: it is refused, and the message names the offending class
      await expect(startServerWithSchema(config)).rejects.toThrow(
        /aria-\[current=page\]:bg-primary-subtle/
      )
    }
  )

  test(
    'APP-COMPONENT-CLASSES-REGRESSION: an author restyles the parts of one sidebar, list, table, KPI and markdown text by name, and a doubled state prefix is refused',
    { tag: ['@regression', '@domain:design'] },
    async ({ startServerWithSchema, page, signIn, createAuthenticatedAdmin, executeQuery }) => {
      // Each step re-boots the configuration its @spec test declares.
      await test.step('APP-COMPONENT-CLASSES-001: a sidebar link part takes its classes, and only the current link takes the current state', async () => {
        // GIVEN: a sidebar whose `link` part sets a height and a muted ink, and
        // whose `current` state paints the current link on the accent's ground
        await startServerWithSchema({
          name: 'classes-sidebar-current',
          pages: [
            shellPage([
              sidebar({
                classes: {
                  parts: { link: 'h-8 rounded-md px-2.5 text-muted-foreground' },
                  states: {
                    current: {
                      link: 'bg-primary-subtle font-medium text-primary-subtle-fg',
                    },
                  },
                },
              }),
              reference('ref-current-ground', 'bg-primary-subtle'),
              reference('ref-current-ink', 'text-primary-subtle-fg'),
              reference('ref-muted-ink', 'text-muted-foreground'),
            ]),
          ],
        })

        // WHEN: the reader opens the page the first entry points at
        await page.goto('/')
        const current = page.getByRole('link', { name: 'Pipeline' })
        const other = page.getByRole('link', { name: 'Contacts' })
        await expect(current).toHaveAttribute('aria-current', 'page')

        // THEN: both links take the part's height (h-8 = 2rem = 32px)
        await expect(current).toHaveCSS('height', '32px')
        await expect(other).toHaveCSS('height', '32px')

        // AND: the current link paints on the accent ground, in the accent ink
        await expect(current).toHaveCSS(
          'background-color',
          await refValue(page, 'ref-current-ground', 'background-color')
        )
        await expect(current).toHaveCSS('color', await refValue(page, 'ref-current-ink', 'color'))

        // AND: the other link keeps the muted ink and no accent ground
        await expect(other).toHaveCSS('color', await refValue(page, 'ref-muted-ink', 'color'))
        await expect(other).not.toHaveCSS(
          'background-color',
          await refValue(page, 'ref-current-ground', 'background-color')
        )
      })

      await test.step('APP-COMPONENT-CLASSES-002: the groupLabel and badge parts of a sidebar take their classes', async () => {
        // GIVEN: a sidebar whose group heading is set in the mono face, uppercase,
        // and whose entry count drops its pill for a bare mono figure
        await startServerWithSchema({
          name: 'classes-sidebar-parts',
          pages: [
            shellPage([
              sidebar({
                classes: {
                  parts: {
                    groupLabel: 'font-mono uppercase tracking-wider',
                    badge: 'bg-transparent px-0 font-mono',
                  },
                },
              }),
              reference('ref-mono', 'font-mono'),
            ]),
          ],
        })

        // WHEN: the page loads
        await page.goto('/')

        // THEN: the group heading reads "Workspace" in uppercase, in the mono face
        const heading = page.getByText('Workspace', { exact: true })
        await expect(heading).toHaveCSS('text-transform', 'uppercase')
        await expect(heading).toHaveCSS(
          'font-family',
          await refValue(page, 'ref-mono', 'font-family')
        )

        // AND: the "12" count beside Pipeline has a transparent ground and no side padding
        const badge = page.getByRole('link', { name: /Pipeline/ }).getByText('12', { exact: true })
        await expect(badge).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
        await expect(badge).toHaveCSS('padding-left', '0px')
        await expect(badge).toHaveCSS(
          'font-family',
          await refValue(page, 'ref-mono', 'font-family')
        )
      })

      await test.step('APP-COMPONENT-CLASSES-003: an instance’s classes win over design.components for that type, and other instances keep the app-wide look', async () => {
        // GIVEN: every sidebar link is 32px tall app-wide; one sidebar asks for 40px
        await startServerWithSchema({
          name: 'classes-layering',
          design: { components: { sidebar: { parts: { link: 'h-8' } } } },
          pages: [
            shellPage([
              { ...sidebar(), props: { 'data-testid': 'app-wide' } },
              {
                type: 'sidebar' as const,
                props: { 'data-testid': 'this-one' },
                classes: { parts: { link: 'h-10' } },
                groups: [{ label: 'Reports', items: [{ label: 'Revenue', href: '/revenue' }] }],
              },
            ]),
          ],
        })

        // WHEN: the page loads
        await page.goto('/')

        // THEN: the sidebar with no classes takes the app-wide 32px
        await expect(
          page.getByTestId('app-wide').getByRole('link', { name: 'Contacts' })
        ).toHaveCSS('height', '32px')

        // AND: the sidebar that declares its own link classes is 40px (h-10)
        await expect(page.getByTestId('this-one').getByRole('link', { name: 'Revenue' })).toHaveCSS(
          'height',
          '40px'
        )
      })

      await test.step('APP-COMPONENT-CLASSES-004: the item, title, subtitle and meta parts of a list take their classes', async () => {
        // GIVEN: a list of open tickets whose rows are padded, whose title is
        // semibold, whose subtitle is muted, and whose trailing metadata reads in error
        await startServerWithSchema({
          name: 'classes-list-parts',
          design: { colors: { error: 'oklch(0.53 0.17 25)' } },
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [
            {
              name: 'tickets',
              fields: [
                { name: 'subject', type: 'single-line-text' as const },
                { name: 'requester', type: 'single-line-text' as const },
                { name: 'due', type: 'single-line-text' as const },
              ],
            },
          ],
          pages: [
            shellPage([
              {
                type: 'list' as const,
                dataSource: { table: 'tickets' },
                listDisplay: {
                  itemTemplate: {
                    title: '$record.subject',
                    subtitle: '$record.requester',
                    metadata: [{ field: 'due' }],
                  },
                },
                classes: {
                  parts: {
                    item: 'px-3',
                    title: 'font-semibold',
                    subtitle: 'text-muted-foreground',
                    meta: 'text-error',
                  },
                },
              },
              reference('ref-muted', 'text-muted-foreground'),
              reference('ref-error', 'text-error'),
            ]),
          ],
        } as const)
        await createAuthenticatedAdmin({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery([
          "INSERT INTO tickets (subject, requester, due) VALUES ('Invoice PDF is blank', 'Nadia Benali', 'Overdue')",
        ])

        // WHEN: the list loads
        await page.goto('/')
        const row = page.getByRole('listitem').filter({ hasText: 'Invoice PDF is blank' })
        await expect(row).toBeVisible()

        // THEN: each named part carries its own classes
        await expect(row).toHaveCSS('padding-left', '12px')
        await expect(row.getByText('Invoice PDF is blank')).toHaveCSS('font-weight', '600')
        await expect(row.getByText('Nadia Benali')).toHaveCSS(
          'color',
          await refValue(page, 'ref-muted', 'color')
        )
        await expect(row.getByText('Overdue')).toHaveCSS(
          'color',
          await refValue(page, 'ref-error', 'color')
        )
      })

      await test.step('APP-COMPONENT-CLASSES-005: the caption and chip parts of a table, and the value part of a KPI, take their classes', async () => {
        // GIVEN: a static pricing table whose caption is for screen readers only,
        // a records table whose option chips are fully rounded, and a KPI whose
        // value is drawn in the mono face
        // A different app boots on this test's database: clear the earlier rows first.
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'classes-table-kpi-parts',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [
            {
              name: 'orders',
              fields: [
                { name: 'reference', type: 'single-line-text' as const },
                {
                  name: 'state',
                  type: 'single-select' as const,
                  options: [{ value: 'Shipped', color: '#10B981' }, 'Pending'],
                },
              ],
            },
          ],
          pages: [
            shellPage([
              {
                type: 'table' as const,
                caption: 'Plans and prices',
                tableHeaders: ['Plan', 'Price'],
                tableRows: [
                  ['Starter', '19 EUR'],
                  ['Pro', '119 EUR'],
                ],
                classes: { parts: { caption: 'sr-only' } },
              },
              {
                type: 'table' as const,
                dataSource: { table: 'orders' },
                columns: [{ field: 'reference' }, { field: 'state' }],
                classes: { parts: { chip: 'rounded-full' } },
              },
              {
                type: 'kpi' as const,
                label: 'Orders',
                dataSource: { table: 'orders' },
                kpiAggregate: { function: 'count' },
                classes: { parts: { value: 'font-mono' } },
              },
              reference('ref-mono', 'font-mono'),
            ]),
          ],
        } as const)
        // The admin step 004 created survives the row clear (accounts live apart).
        await signIn({ email: 'admin@example.com', password: 'AdminPass123!' })
        await executeQuery([
          "INSERT INTO orders (reference, state) VALUES ('ORD-1042', 'Shipped')",
          "INSERT INTO orders (reference, state) VALUES ('ORD-1043', 'Pending')",
        ])

        // WHEN: the page loads
        await page.goto('/')

        // THEN: the caption is still in the accessibility tree but takes no room
        const caption = page.locator('caption', { hasText: 'Plans and prices' })
        await expect(caption).toHaveCSS('position', 'absolute')
        await expect(caption).toHaveCSS('width', '1px')
        await expect(page.getByRole('table', { name: 'Plans and prices' })).toBeVisible()

        // AND: the Shipped chip is fully rounded (rounded-full = calc(infinity * 1px))
        const chip = page.locator('td[data-field="state"] [data-component-type="badge"]', {
          hasText: 'Shipped',
        })
        await expect(chip).toBeVisible()
        const radius = await computed(chip, 'border-top-left-radius')
        expect(Number.parseFloat(radius)).toBeGreaterThan(1000)

        // AND: the KPI value "2" is drawn in the mono face
        const value = page.locator('[data-role="kpi-value"]')
        await expect(value).toHaveText('2')
        await expect(value).toHaveCSS(
          'font-family',
          await refValue(page, 'ref-mono', 'font-family')
        )
      })

      await test.step('APP-COMPONENT-CLASSES-006: the prose parts of a markdown text take their classes', async () => {
        // GIVEN: one markdown sentence with an inline code span and a link, whose
        // paragraph is muted, whose code is set in the mono face, and whose link
        // carries the accent
        // A different app boots on this test's database: clear the earlier rows first.
        await emptyAppTables(executeQuery)
        await startServerWithSchema({
          name: 'classes-prose-parts',
          pages: [
            shellPage([
              {
                type: 'text' as const,
                element: 'p' as const,
                content: 'Run `sovrium start`, then read the [quick start](/docs).',
                props: { format: 'markdown', 'data-testid': 'intro' },
                classes: {
                  parts: {
                    paragraph: 'text-muted-foreground',
                    inlineCode: 'font-mono',
                    link: 'text-primary underline',
                  },
                },
              },
              reference('ref-muted', 'text-muted-foreground'),
              reference('ref-mono', 'font-mono'),
              reference('ref-primary', 'text-primary'),
            ]),
          ],
        })

        // WHEN: the page loads
        await page.goto('/')
        const intro = page.getByTestId('intro')

        // THEN: the paragraph is muted, the code is mono, the link is the accent
        // The paragraph part is the rendered paragraph — the root itself when it is the `p`.
        const paragraph =
          (await intro.locator('p').count()) > 0 ? intro.locator('p').first() : intro
        await expect(paragraph).toHaveCSS('color', await refValue(page, 'ref-muted', 'color'))
        await expect(intro.locator('code', { hasText: 'sovrium start' })).toHaveCSS(
          'font-family',
          await refValue(page, 'ref-mono', 'font-family')
        )
        const link = intro.getByRole('link', { name: 'quick start' })
        await expect(link).toHaveCSS('color', await refValue(page, 'ref-primary', 'color'))
        await expect(link).toHaveCSS('text-decoration-line', 'underline')
      })

      await test.step('APP-COMPONENT-CLASSES-007: a state class list that repeats its own prefix is refused at boot, naming the class', async () => {
        // GIVEN: a sidebar whose `current` state writes the prefix the engine adds
        const config = {
          name: 'classes-doubled-prefix',
          pages: [
            shellPage([
              sidebar({
                classes: {
                  states: { current: { link: 'aria-[current=page]:bg-primary-subtle' } },
                },
              }),
            ]),
          ],
        }

        // WHEN: the app boots
        // THEN: it is refused, and the message names the offending class
        // A different app boots on this test's database: clear the earlier rows first.
        await emptyAppTables(executeQuery)
        await expect(startServerWithSchema(config)).rejects.toThrow(
          /aria-\[current=page\]:bg-primary-subtle/
        )
      })
    }
  )
})
