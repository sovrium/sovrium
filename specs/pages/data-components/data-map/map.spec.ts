/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { expectBoxShadowDrawn, expectTokenBound } from '@/specs/fixtures/token-contract'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the `map` component
 *
 * User Story: US-PAGES-DATA-COMPONENTS-DATA-MAP-MAP
 * Source: src/domain/models/app/pages/components/component-types/data/map/fields.ts
 *
 * A map draws the records of a table at their `geolocation` value. Every spec
 * reads the LIST TWIN as its oracle: it is always rendered, it lists every
 * record in pin order, and it is what a keyboard and a screen reader use — so
 * "the right pins are drawn" is asserted through the twin's buttons, and the
 * canvas itself only through counts on `[data-map-pin]`.
 *
 * Seeds sit at id 100+ so a sequence reset can never collide with them.
 */

const SITES_SEED = [
  "INSERT INTO sites (id, name, location, status) VALUES (100, 'Lyon workshop', POINT(45.764, 4.8357), 'open')",
  "INSERT INTO sites (id, name, location, status) VALUES (101, 'Nantes depot', POINT(47.2184, -1.5536), 'open')",
  "INSERT INTO sites (id, name, location, status) VALUES (102, 'Lille office', POINT(50.6292, 3.0573), 'closed')",
  "INSERT INTO sites (id, name, location, status) VALUES (103, 'Future site', NULL, 'open')",
]

/** A network of sites, a view of the open ones, and a map page with a drawer. */
const sitesApp = (map: Record<string, unknown>) => ({
  name: 'site-network',
  tables: [
    {
      id: 1,
      name: 'sites',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'location', type: 'geolocation' as const },
        {
          id: 3,
          name: 'status',
          type: 'single-select' as const,
          options: [
            { value: 'open', color: '#16A34A' },
            { value: 'closed', color: '#6B7280' },
          ],
        },
      ],
      permissions: { read: 'all' as const },
      views: [
        {
          id: 'open-sites',
          name: 'Open sites',
          filters: { field: 'status', operator: 'equals', value: 'open' },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'sites',
      path: '/sites',
      meta: { lang: 'en-GB', title: 'Sites', description: 'Our sites on a map' },
      components: [
        { type: 'map', locationField: 'location', labelField: 'name', ...map },
        {
          type: 'sheet',
          id: 'site-drawer',
          role: 'region',
          props: { title: 'Site' },
          dataSource: { table: 'sites' },
          recordFields: [{ name: 'name', type: 'single-line-text' as const, label: 'Name' }],
        },
      ],
    },
  ],
})

/** The popover surface, `--color-*` theme variable first and the shadcn variable as fallback. */
const MAP_POPOVER = ['--color-popover', '--popover'] as const

test.describe('US-PAGES-DATA-COMPONENTS-DATA-MAP-MAP: Map', () => {
  test(
    'APP-PAGES-DATA-MAP-001: should draw one pin per located record of the table and list every record in the twin',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: four sites, three of them located
      await startServerWithSchema(sitesApp({ dataSource: { table: 'sites' } }))
      for (const statement of SITES_SEED) await executeQuery(statement)

      // WHEN: the map page loads
      await page.goto('/sites')

      // THEN: the map region is drawn with three pins
      const map = page.locator('[data-component-type="map"]')
      await expect(map).toBeVisible()
      await expect(map.locator('[data-map-pin]')).toHaveCount(3)

      // AND: the twin lists all four records, the unlocated one included
      const twin = map.getByRole('list', { name: 'Locations' })
      await expect(twin.getByRole('button')).toHaveText([
        'Lyon workshop',
        'Nantes depot',
        'Lille office',
        'Future site',
      ])
    }
  )

  test(
    'APP-PAGES-DATA-MAP-002: should draw only the records a view keeps when bound to that view',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the map bound to the view of open sites
      await startServerWithSchema(sitesApp({ dataSource: { table: 'sites', view: 'open-sites' } }))
      for (const statement of SITES_SEED) await executeQuery(statement)

      // WHEN: the page loads
      await page.goto('/sites')

      // THEN: the closed Lille office is neither pinned nor listed
      const map = page.locator('[data-component-type="map"]')
      await expect(map.locator('[data-map-pin]')).toHaveCount(2)
      await expect(map.getByRole('list', { name: 'Locations' }).getByRole('button')).toHaveText([
        'Lyon workshop',
        'Nantes depot',
        'Future site',
      ])
    }
  )

  test(
    'APP-PAGES-DATA-MAP-003: should open the record in the named drawer from the pin card and put the record in the address',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a map whose pins open the site drawer
      await startServerWithSchema(
        sitesApp({
          dataSource: { table: 'sites' },
          onPinClick: { action: 'openSheet', component: 'site-drawer' },
        })
      )
      for (const statement of SITES_SEED) await executeQuery(statement)
      await page.goto('/sites')

      // WHEN: the reader opens the Nantes card from the twin and presses Open
      await page.getByRole('button', { name: 'Nantes depot' }).click()
      await page.getByRole('button', { name: 'Open' }).click()

      // THEN: the drawer shows Nantes and the address names the record. The app declares
      // no `auth`, so the drawer draws the name as an editable field: read its value
      const drawer = page.getByRole('region', { name: 'Site' })
      await expect(drawer.getByRole('textbox', { name: 'Name' })).toHaveValue('Nantes depot')
      await expect(page).toHaveURL(/[?&]record=101(&|$)/)
    }
  )

  test(
    'APP-PAGES-DATA-MAP-004: should request no tile from any server when the operator has set no MAP_TILES_URL',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: a map on a server started with no tile variable
      await startServerWithSchema(sitesApp({ dataSource: { table: 'sites' } }), {
        env: { MAP_TILES_URL: '' },
      })
      for (const statement of SITES_SEED) await executeQuery(statement)
      const external: string[] = []
      page.on('request', (request) => {
        const url = new URL(request.url())
        if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') external.push(url.href)
      })

      // WHEN: the page loads and the map draws its pins
      await page.goto('/sites')
      const map = page.locator('[data-component-type="map"]')
      await expect(map.locator('[data-map-pin]')).toHaveCount(3)

      // THEN: the neutral basemap is drawn and no request left the server
      await expect(map.locator('[data-map-basemap="grid"]')).toBeVisible()
      expect(external).toEqual([])
    }
  )

  test(
    'APP-PAGES-DATA-MAP-005: should let a keyboard reach every pin in list order and open its card with Enter',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the map of four sites
      await startServerWithSchema(sitesApp({ dataSource: { table: 'sites' } }))
      for (const statement of SITES_SEED) await executeQuery(statement)
      await page.goto('/sites')

      // WHEN: the reader focuses the first pin button and moves on with Tab
      const twin = page.getByRole('list', { name: 'Locations' })
      await twin.getByRole('button', { name: 'Lyon workshop' }).focus()
      await page.keyboard.press('Tab')

      // THEN: focus lands on the next site in list order
      await expect(twin.getByRole('button', { name: 'Nantes depot' })).toBeFocused()

      // WHEN: Enter is pressed
      await page.keyboard.press('Enter')

      // THEN: the Nantes card opens as a dialog named by the site
      await expect(page.getByRole('dialog', { name: 'Nantes depot' })).toBeVisible()
    }
  )

  test(
    "APP-PAGES-DATA-MAP-006: should draw the map in shadcn/ui's vocabulary — a ringed shell, a vertical group of outline zoom buttons and a twin of items",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the map of four sites, with no tile server
      await startServerWithSchema(sitesApp({ dataSource: { table: 'sites' } }), {
        env: { MAP_TILES_URL: '' },
      })
      for (const statement of SITES_SEED) await executeQuery(statement)

      // WHEN: the page loads and the pins are drawn
      await page.goto('/sites')
      const map = page.locator('[data-component-type="map"]')
      await expect(map.locator('[data-map-pin]')).toHaveCount(3)

      // THEN: the frame is the map part, edged by a ring and no border
      const frame = map.locator('[data-slot="map"]')
      await expect(frame).toHaveCount(1)
      await expectBoxShadowDrawn(frame, true)
      expect(await frame.evaluate((element) => (element as HTMLElement).clientTop)).toBe(0)

      // AND: the zoom controls are two outline icon buttons in one vertical group
      const zoom = map.locator('[data-slot="button-group"][data-orientation="vertical"]')
      await expect(zoom.locator('[data-slot="button"]')).toHaveCount(2)
      const zoomIn = zoom.getByRole('button', { name: 'Zoom in' })
      await expect(zoomIn).toHaveAttribute('data-variant', 'outline')
      await expect(zoom.getByRole('button', { name: 'Zoom out' })).toHaveAttribute(
        'data-variant',
        'outline'
      )

      // AND: every entry of the twin is an item
      const twin = map.getByRole('list', { name: 'Locations' })
      await expect(twin.locator('[data-slot="item"]')).toHaveCount(4)
    }
  )

  test(
    "APP-PAGES-DATA-MAP-007: should open a pin's card on the popover surface",
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      // GIVEN: the map of four sites
      await startServerWithSchema(sitesApp({ dataSource: { table: 'sites' } }))
      for (const statement of SITES_SEED) await executeQuery(statement)
      await page.goto('/sites')

      // WHEN: the reader opens the Lyon card from the twin
      await page.getByRole('button', { name: 'Lyon workshop' }).click()

      // THEN: the card is a popover named by the site, on the popover surface
      const card = page.getByRole('dialog', { name: 'Lyon workshop' })
      await expect(card).toBeVisible()
      await expect(card).toHaveAttribute('data-slot', 'popover-content')
      await expectTokenBound(card, 'background-color', MAP_POPOVER)
    }
  )

  test(
    'APP-PAGES-DATA-MAP-REGRESSION: a reader finds a site on the map, by pointer or keyboard, and opens it',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, executeQuery, page }) => {
      await test.step('APP-PAGES-DATA-MAP-001: one pin per located record, every record in the twin', async () => {
        await startServerWithSchema(
          sitesApp({
            dataSource: { table: 'sites' },
            onPinClick: { action: 'openSheet', component: 'site-drawer' },
          }),
          { env: { MAP_TILES_URL: '' } }
        )
        for (const statement of SITES_SEED) await executeQuery(statement)
        await page.goto('/sites')
        const map = page.locator('[data-component-type="map"]')
        await expect(map.locator('[data-map-pin]')).toHaveCount(3)
        await expect(map.getByRole('list', { name: 'Locations' }).getByRole('button')).toHaveCount(
          4
        )
      })

      await test.step('APP-PAGES-DATA-MAP-004: no tiles without MAP_TILES_URL', async () => {
        await expect(page.locator('[data-map-basemap="grid"]')).toBeVisible()
      })

      await test.step('APP-PAGES-DATA-MAP-006: a ringed shell, outline zoom buttons, a twin of items', async () => {
        const map = page.locator('[data-component-type="map"]')
        await expectBoxShadowDrawn(map.locator('[data-slot="map"]'), true)
        await expect(
          map.locator(
            '[data-slot="button-group"][data-orientation="vertical"] [data-slot="button"]'
          )
        ).toHaveCount(2)
        await expect(
          map.getByRole('list', { name: 'Locations' }).locator('[data-slot="item"]')
        ).toHaveCount(4)
      })

      await test.step("APP-PAGES-DATA-MAP-007: a pin's card is on the popover surface", async () => {
        await page.getByRole('button', { name: 'Lille office' }).click()
        const card = page.getByRole('dialog', { name: 'Lille office' })
        await expect(card).toHaveAttribute('data-slot', 'popover-content')
        await page.keyboard.press('Escape')
      })

      await test.step('APP-PAGES-DATA-MAP-005: keyboard order follows the twin', async () => {
        const twin = page.getByRole('list', { name: 'Locations' })
        await twin.getByRole('button', { name: 'Lyon workshop' }).focus()
        await page.keyboard.press('Tab')
        await expect(twin.getByRole('button', { name: 'Nantes depot' })).toBeFocused()
      })

      await test.step('APP-PAGES-DATA-MAP-003: the card opens the record in the drawer', async () => {
        await page.keyboard.press('Enter')
        await page.getByRole('button', { name: 'Open' }).click()
        await expect(
          page.getByRole('region', { name: 'Site' }).getByRole('textbox', { name: 'Name' })
        ).toHaveValue('Nantes depot')
        await expect(page).toHaveURL(/[?&]record=101(&|$)/)
      })

      await test.step('APP-PAGES-DATA-MAP-002: a view narrows the pins', async () => {
        await startServerWithSchema(
          sitesApp({ dataSource: { table: 'sites', view: 'open-sites' } })
        )
        // The restarted server keeps the database, so the seed from step 001 is still there
        await page.goto('/sites')
        await expect(page.locator('[data-map-pin]')).toHaveCount(2)
      })
    }
  )
})
