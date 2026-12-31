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
 * E2E specs for the `marker` component type
 *
 * User Story: US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-MARKER
 * Reference: shadcn/ui Marker
 * Source: src/domain/models/app/pages/components/component-types/display/marker.ts
 *
 * An inline note inside a thread or a list. These specs read it the four ways
 * an author writes one: words with a decorative icon, a labelled break that
 * spans its column, a live status announced to assistive technology, and a
 * link back to where the thread came from. The border variant is measured
 * from the computed style, not read from a class name.
 */

const buildApp = (components: readonly unknown[]) => ({
  name: 'kit-marker-app',
  pages: [
    {
      name: 'Kit',
      path: '/kit',
      meta: { lang: 'en-US', title: 'Kit', description: 'The marker component type' },
      components,
    },
  ],
})

/** The thread column every marker below sits in, so its width is a known quantity. */
const thread = (children: readonly unknown[]) => ({
  type: 'container',
  props: { 'data-testid': 'thread', style: 'width: 640px' },
  children,
})

const dateBreak = {
  type: 'marker',
  content: 'Yesterday',
  variant: 'separator',
  props: { 'data-testid': 'date-break' },
}

const joinNotice = {
  type: 'marker',
  content: 'Léa Moreau joined the thread',
  icon: 'user-plus',
  props: { 'data-testid': 'join-notice' },
}

const liveStatus = {
  type: 'marker',
  content: 'Generating a reply',
  live: true,
  props: { 'data-testid': 'live-status' },
}

const ticketLink = {
  type: 'marker',
  content: 'Opened from ticket 4821',
  href: '/tickets/4821',
  variant: 'border',
  props: { 'data-testid': 'ticket-link' },
}

/** Sum of the four computed border widths of an element, in pixels. */
const borderWidth = (box: Locator) =>
  box.evaluate((el) => {
    const s = getComputedStyle(el)
    return ['Top', 'Right', 'Bottom', 'Left']
      .map((side) => Number.parseFloat(s.getPropertyValue(`border-${side.toLowerCase()}-width`)))
      .reduce((a, b) => a + b, 0)
  })

test.describe('US-DESIGN-SYSTEM-COMPONENT-TYPES-DISPLAY-MARKER: marker', () => {
  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MARKER-001: should print its content with a decorative icon before the text',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A join notice with an icon
      await startServerWithSchema(buildApp([thread([joinNotice])]))

      // WHEN: The page is opened
      await page.goto('/kit')
      const marker = page.getByTestId('join-notice')

      // THEN: The words are the marker
      await expect(marker).toHaveText('Léa Moreau joined the thread')

      // AND: The icon is drawn, hidden from assistive technology, and sits
      // before the text in reading order
      const icon = marker.locator('svg').first()
      await expect(icon).toHaveAttribute('aria-hidden', 'true')
      const iconBox = await icon.boundingBox()
      const textBox = await marker.getByText('Léa Moreau joined the thread').boundingBox()
      expect(iconBox?.x ?? 0).toBeLessThan(textBox?.x ?? 0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MARKER-002: should span its container and centre its text as a separator',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A dated break inside a 640px thread
      await startServerWithSchema(buildApp([thread([dateBreak])]))

      // WHEN: The page is opened
      await page.goto('/kit')
      const threadBox = await page.getByTestId('thread').boundingBox()
      const markerBox = await page.getByTestId('date-break').boundingBox()
      const textBox = await page.getByTestId('date-break').getByText('Yesterday').boundingBox()

      // THEN: The break runs the full width of the thread …
      expect(markerBox?.width).toBeCloseTo(threadBox?.width ?? 0, 0)

      // … and its label sits in the middle of it, with rule on both sides
      const markerCentre = (markerBox?.x ?? 0) + (markerBox?.width ?? 0) / 2
      const textCentre = (textBox?.x ?? 0) + (textBox?.width ?? 0) / 2
      expect(Math.abs(markerCentre - textCentre)).toBeLessThan(2)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MARKER-003: should give a live marker the status role and leave a plain marker without it',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A live generation status beside a plain join notice
      await startServerWithSchema(buildApp([thread([joinNotice, liveStatus])]))

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: Exactly one status region exists in the thread, and it is the
      // live marker — the plain notice beside it is the control. The count is
      // scoped to the thread so a page-level live region (a toast viewport)
      // cannot decide it
      const statuses = page.getByTestId('thread').getByRole('status')
      await expect(statuses).toHaveCount(1)
      await expect(statuses).toHaveText('Generating a reply')
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MARKER-004: should render a marker with href as a link named by its content',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A marker pointing back at the ticket the thread came from
      await startServerWithSchema(buildApp([thread([ticketLink])]))

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: It is a link, named by the marker's words, to the declared address
      await expect(page.getByRole('link', { name: 'Opened from ticket 4821' })).toHaveAttribute(
        'href',
        '/tickets/4821'
      )
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MARKER-005: should draw a border for the border variant and none by default',
    { tag: ['@spec', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: A bordered ticket marker beside a default join notice
      await startServerWithSchema(buildApp([thread([joinNotice, ticketLink])]))

      // WHEN: The page is opened
      await page.goto('/kit')

      // THEN: The bordered marker has a border and the default one has none
      expect(await borderWidth(page.getByTestId('ticket-link'))).toBeGreaterThan(0)
      expect(await borderWidth(page.getByTestId('join-notice'))).toBe(0)
    }
  )

  test(
    'APP-DESIGN-SYSTEM-COMPONENT-MARKER-REGRESSION: a support thread shows a dated break, a join notice, a live status and a link back to its ticket, each read for what it is',
    { tag: ['@regression', '@domain:design-system'] },
    async ({ page, startServerWithSchema }) => {
      await test.step('Setup: a thread holding the four markers', async () => {
        await startServerWithSchema(
          buildApp([thread([dateBreak, joinNotice, liveStatus, ticketLink])])
        )
        await page.goto('/kit')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MARKER-001: content with a decorative icon', async () => {
        const marker = page.getByTestId('join-notice')
        await expect(marker).toHaveText('Léa Moreau joined the thread')
        await expect(marker.locator('svg').first()).toHaveAttribute('aria-hidden', 'true')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MARKER-002: a separator spans the thread and centres its text', async () => {
        const threadBox = await page.getByTestId('thread').boundingBox()
        const markerBox = await page.getByTestId('date-break').boundingBox()
        expect(markerBox?.width).toBeCloseTo(threadBox?.width ?? 0, 0)
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MARKER-003: only the live marker is a status', async () => {
        const statuses = page.getByTestId('thread').getByRole('status')
        await expect(statuses).toHaveCount(1)
        await expect(statuses).toHaveText('Generating a reply')
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MARKER-004: href renders a link named by the content', async () => {
        await expect(page.getByRole('link', { name: 'Opened from ticket 4821' })).toHaveAttribute(
          'href',
          '/tickets/4821'
        )
      })

      await test.step('APP-DESIGN-SYSTEM-COMPONENT-MARKER-005: the border variant draws a border', async () => {
        expect(await borderWidth(page.getByTestId('ticket-link'))).toBeGreaterThan(0)
        expect(await borderWidth(page.getByTestId('join-notice'))).toBe(0)
      })
    }
  )
})
