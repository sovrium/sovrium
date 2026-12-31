/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, test } from '@/specs/fixtures/hermetic'
import {
  ROSA,
  THEO,
  apiAs,
  dataGrid,
  kpiCard,
  recordBy,
  recordRows,
  signIn,
  useSeededTemplate,
} from './alder-pine'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the order-management template: lists, charts and detail panels (area VEW)
 *
 * Source: docs/user-stories/template-apps/order-management/stories.md (US-TEMPLATE-ORDER-MANAGEMENT-003)
 * Rows: docs/user-stories/template-apps/order-management/stories.md, VEW-01 to VEW-08
 *
 * Every criterion asserts what the template does, and the regression replays them all, one step
 * each.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-ORDER-MANAGEMENT-016 — VEW-01 */
async function expectCustomersListSearched(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/customers`)
  const grid = dataGrid(page)
  await expect(recordRows(grid)).toHaveCount(6)
  // Searching keeps the customers that match
  await page.getByRole('searchbox', { name: 'Search customers' }).fill('Birchline')
  await expect(recordRows(grid)).toHaveCount(1)
  await expect(recordRows(grid).first()).toContainText('Birchline Interiors')
  // The list opens sorted by name, the first of the alphabet on top
  await page.goto(`${url}/customers`)
  await expect(recordRows(grid).first()).toContainText('Alder & Pine Studio')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-017 — VEW-02 */
async function expectCharts(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/`)
  const byDay = page.getByRole('region', { name: 'Revenue by day' })
  await expect(byDay.locator('[data-component-type="chart"]')).toBeVisible()
  await expect(byDay.locator('svg').first()).toBeVisible()
  const studio = await recordBy(await apiAs(url, ROSA), 'customers', [
    'name',
    'Alder & Pine Studio',
  ])
  await page.goto(`${url}/customers/${studio.id}`)
  const byMonth = page.getByRole('region', { name: 'Spend by month' })
  await expect(byMonth.locator('[data-component-type="chart"]')).toBeVisible()
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-018 — VEW-03 */
async function expectDetailBesideTheList(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/customers`)
  await recordRows(dataGrid(page)).getByRole('link', { name: 'Alder & Pine Studio' }).click()
  const aside = page.getByRole('complementary', { name: 'Alder & Pine Studio' })
  // The selected customer's plan, country and billing email, as key facts
  await expect(aside).toContainText('Studio plan · France · billing@alderstudio.example')
  await expect(aside.locator('[data-component-type="kpi"]')).toHaveCount(2)
  // The list stays on the left
  await expect(recordRows(dataGrid(page))).toHaveCount(6)
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-019 — VEW-04 */
async function expectFigures(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/?period=90d`)
  for (const label of ['Revenue', 'Orders', 'Refunds requested', 'Waiting for a decision']) {
    await expect(kpiCard(page, label).first()).toBeVisible()
  }
  await expect(kpiCard(page, 'Orders').first()).toHaveText(/Orders\s*7$/)
  await expect(kpiCard(page, 'Waiting for a decision').first()).toContainText('0')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-021 — VEW-05 */
async function expectDeliveriesCalendarAndTimeline(page: Page, url: string): Promise<void> {
  const response = await page.goto(`${url}/deliveries`)
  expect(response?.status()).toBe(200)
  // The orders on a calendar by their delivery date (the component is `event-calendar`)
  const calendar = page.locator('[data-component-type="event-calendar"]')
  await expect(calendar).toBeVisible()
  await expect(calendar).toContainText('AP-1049')
  // and on a timeline from dispatch to delivery (a bound timeline is drawn as `data-timeline`)
  const timeline = page.locator('[data-component-type="data-timeline"]')
  await expect(timeline).toBeVisible()
  await expect(timeline).toContainText('AP-1049')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-022 — VEW-06 */
async function expectCustomerMap(page: Page, url: string): Promise<void> {
  const studio = await recordBy(await apiAs(url, ROSA), 'customers', [
    'name',
    'Alder & Pine Studio',
  ])
  // A customer's location is a point a pin can stand on: an object or the '(lat,lng)' text
  const location = studio.fields['location']
  const point =
    typeof location === 'string'
      ? /^\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\)$/.exec(location)?.slice(1).map(Number)
      : [(location as { lat?: unknown } | null)?.lat, (location as { lng?: unknown } | null)?.lng]
  expect(point?.every((part) => typeof part === 'number' && !Number.isNaN(part))).toBe(true)
  const response = await page.goto(`${url}/customers/map`)
  expect(response?.status()).toBe(200)
  const map = page.locator('[data-component-type="map"]')
  await expect(map).toBeVisible()
  // Every pin is also an entry of the list a keyboard and a screen reader use
  const twin = map.getByRole('list', { name: 'Locations' })
  await expect(twin.getByRole('button')).toHaveCount(6)
  // each pin named after its customer
  for (const name of ['Alder & Pine Studio', 'Birchline Interiors', 'Fjord Hotel Group']) {
    await expect(twin.getByRole('button', { name }), name).toBeVisible()
  }
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-023 — VEW-07 */
async function expectCustomerCardsAndList(page: Page, url: string): Promise<void> {
  const response = await page.goto(`${url}/customers/cards`)
  expect(response?.status()).toBe(200)
  const gallery = page.locator('[data-component-type="gallery"]')
  // A gallery draws each record as a card, never as an article
  await expect(gallery.locator('[data-role="gallery-card"]')).toHaveCount(6)
  await expect(gallery).toContainText('Birchline Interiors')
  // and the same customers as a compact list
  const list = page.locator('[data-component-type="list"]')
  await expect(list).toBeVisible()
  await expect(list.getByRole('listitem')).toHaveCount(6)
  await expect(list).toContainText('Birchline Interiors')
}

/** APP-TEMPLATE-ORDER-MANAGEMENT-020 — VEW-08 */
async function expectMarkInTheSidebar(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/orders`)
  const sidebar = page.locator('aside').first()
  await expect(sidebar).toContainText('Alder & Pine Supply')
  // The business mark, an armchair, sits beside the name in the sidebar's header
  await expect(sidebar.getByTestId('icon-armchair').first()).toBeVisible()
  // Each entry of the sidebar carries its icon
  const nav = page.getByRole('navigation', { name: 'Back office' }).first()
  await expect(nav.getByRole('link', { name: 'Orders' }).locator('svg')).toHaveCount(1)
}

test.describe('US-TEMPLATE-ORDER-MANAGEMENT-003: Lists, charts and detail panels', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), THEO)
  })

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-016: VEW-01 · the customers list opens sorted by name, and searching it keeps the customers that match',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Theo on Customers, six rows
      // WHEN: he searches for Birchline
      // THEN: one row is left, Birchline Interiors; unfiltered, Alder & Pine Studio leads the list
      await expectCustomersListSearched(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-017: VEW-02 · the overview charts revenue by day and a customer its spend by month',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the overview and the page of Alder & Pine Studio
      // WHEN: Theo opens each
      // THEN: a chart is drawn under Revenue by day and under Spend by month
      await expectCharts(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-018: VEW-03 · a customer chosen in the list shows its plan, country, billing email and two figures beside it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Theo on Customers
      // WHEN: he chooses Alder & Pine Studio
      // THEN: the panel beside the list names its plan, country and email, with its lifetime value and order count
      await expectDetailBesideTheList(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-019: VEW-04 · the overview shows revenue, orders, refunds requested and the requests waiting as four figures',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the overview over 90 days
      // WHEN: Theo opens it
      // THEN: four figures, 7 orders and none waiting for a decision
      await expectFigures(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-020: VEW-08 · every page shows the business mark and name above a sidebar whose entries carry their icons',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Theo on Orders
      // WHEN: the sidebar is read
      // THEN: it carries the armchair mark, Alder & Pine Supply, and an icon per entry
      await expectMarkInTheSidebar(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-021: VEW-05 · Deliveries places each order on a calendar by its delivery date and on a timeline from dispatch to delivery',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template's Deliveries page
      // WHEN: Theo opens it
      // THEN: the calendar and the timeline both show AP-1049
      await expectDeliveriesCalendarAndTimeline(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-022: VEW-06 · the customer map draws a pin per customer at its location, each named in the list beside it',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: customers that keep a location
      // WHEN: Theo opens the customer map
      // THEN: Alder & Pine Studio has a point, and the map's list names six pins
      await expectCustomerMap(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-023: VEW-07 · Customer cards shows a card per customer, and the same customers as a compact list',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template's Customer cards page
      // WHEN: Theo opens it
      // THEN: six cards and a list of six, Birchline Interiors in both
      await expectCustomerCardsAndList(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-ORDER-MANAGEMENT-VEW-REGRESSION: the lists, charts and detail panels the template ships',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-016: the customers list', async () => {
        await expectCustomersListSearched(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-017: the charts', async () => {
        await expectCharts(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-018: the detail beside the list', async () => {
        await expectDetailBesideTheList(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-019: the four figures', async () => {
        await expectFigures(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-020: the mark and the icons', async () => {
        await expectMarkInTheSidebar(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-021: Deliveries places each order on a calendar by its delivery date and on a timeline from dispatch to delivery', async () => {
        await expectDeliveriesCalendarAndTimeline(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-022: the customer map draws a pin per customer at its location, each named in the list beside it', async () => {
        await expectCustomerMap(page, app.url())
      })

      await test.step('APP-TEMPLATE-ORDER-MANAGEMENT-023: Customer cards shows a card per customer, and the same customers as a compact list', async () => {
        await expectCustomerCardsAndList(page, app.url())
      })
    }
  )
})
