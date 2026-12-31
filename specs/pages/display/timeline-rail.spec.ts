/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  expectBoxShadowDrawn,
  expectTokenBound,
  isTokenBound,
} from '@/specs/fixtures/token-contract'
import type { Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E specs for the structural `timeline` — `children` and no `dataSource`
 *
 * User Story: US-PAGES-DISPLAY-TIMELINE-RAIL
 * Source: src/domain/models/app/pages/components/component-types/display/timeline/schema.ts
 *
 * The manual promises "a marker per authored child, arranged top to bottom".
 * A marker shows where one event ends and the next begins.
 *
 * WHAT COUNTS AS A MARKER. Every decoration of the rail is `aria-hidden` — the line is, and a
 * marker says nothing a reader of the text does not already have. So the rail's decorations are
 * read off the timeline as the `aria-hidden` elements with a box: the TALLEST is the line, and the
 * rest are the markers. A marker is placed by geometry — on the line, level with its own event —
 * and painted, so a zero-size or transparent element cannot pass for one, and neither can three
 * markers stacked at the top.
 */

const launchApp = {
  name: 'timeline-repro',
  pages: [
    {
      name: 'home',
      path: '/',
      meta: { lang: 'en-US', title: 'Launch plan', description: 'The three steps of the launch' },
      components: [
        {
          type: 'timeline' as const,
          props: { 'aria-label': 'Launch plan' },
          children: [
            {
              type: 'text' as const,
              element: 'h3' as const,
              content: 'Kickoff',
              props: { 'data-testid': 'child-0' },
            },
            {
              type: 'text' as const,
              element: 'h3' as const,
              content: 'Beta',
              props: { 'data-testid': 'child-1' },
            },
            {
              type: 'text' as const,
              element: 'h3' as const,
              content: 'Launch',
              props: { 'data-testid': 'child-2' },
            },
          ],
        },
      ],
    },
  ],
}

interface Box {
  readonly top: number
  readonly bottom: number
  readonly centerX: number
  readonly centerY: number
  readonly width: number
  readonly height: number
}

/**
 * The rail's decorations: the line and the markers, top to bottom.
 *
 * A marker is the roughly square decoration (a dot, or a turned square); the
 * line is the tallest of the rest. Reading it that way holds whether the rail
 * is one line the full height of the timeline or one connector per event, as
 * the connectors of one rail share the line's x.
 */
const readRail = async (
  page: Page
): Promise<{ readonly line: Box; readonly markers: readonly Box[] }> =>
  page.locator('[data-component-type="timeline"]').evaluate((timeline) => {
    const boxes = Array.from(timeline.querySelectorAll('[aria-hidden="true"]'))
      .map((element) => {
        const rect = element.getBoundingClientRect()
        return {
          top: rect.top,
          bottom: rect.bottom,
          centerX: rect.left + rect.width / 2,
          centerY: rect.top + rect.height / 2,
          width: rect.width,
          height: rect.height,
        }
      })
      .filter((box) => box.width > 0 && box.height > 0)
    const marker = boxes.map((box) => box.width >= 4 && Math.abs(box.width - box.height) <= 2)
    const line = boxes
      .filter((_, index) => !marker[index])
      .reduce((tallest, box) => (box.height > tallest.height ? box : tallest))
    const markers = boxes
      .filter((_, index) => marker[index])
      .toSorted((a, b) => a.centerY - b.centerY)
    return { line, markers }
  })

/** Colour roles: the `--color-*` theme variable first, the shadcn variable as fallback. */
const PRIMARY = ['--color-primary', '--primary'] as const
const BORDER = ['--color-border', '--border'] as const

/** How many of the rail's decorative parts paint the primary role as a fill. */
const paintedMarkers = async (page: Page): Promise<number> => {
  let painted = 0
  for (const part of await page
    .locator('[data-component-type="timeline"] [aria-hidden="true"]')
    .all()) {
    if (await isTokenBound(part, 'background-color', PRIMARY)) painted += 1
  }
  return painted
}

test.describe('US-PAGES-DISPLAY-TIMELINE-RAIL: Structural timeline rail', () => {
  test(
    'APP-PAGES-TIMELINE-RAIL-001: should draw one painted marker on the rail level with each authored child',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a launch plan written as a structural timeline of three events
      await startServerWithSchema(launchApp)

      // WHEN: the page loads
      await page.goto('/')
      const timeline = page.locator('[data-component-type="timeline"]')
      await expect(timeline).toBeVisible()

      // THEN: the rail holds its line and one marker per child
      const events = ['Kickoff', 'Beta', 'Launch']
      const { line, markers } = await readRail(page)
      expect(markers).toHaveLength(events.length)

      // AND: each marker sits on the line, level with its own event, and is painted
      for (const [index, marker] of markers.entries()) {
        const child = await timeline.getByTestId(`child-${index}`).boundingBox()
        expect(child, `child-${index}`).not.toBeNull()
        expect(marker.centerY, `marker ${index} level with its event`).toBeGreaterThanOrEqual(
          child!.y
        )
        expect(marker.centerY, `marker ${index} level with its event`).toBeLessThanOrEqual(
          child!.y + child!.height
        )
        expect(
          Math.abs(marker.centerX - line.centerX),
          `marker ${index} on the line`
        ).toBeLessThanOrEqual(2)
      }
      await expect
        .poll(() => paintedMarkers(page), { message: 'one painted marker per event' })
        .toBe(events.length)
    }
  )

  test(
    'APP-PAGES-TIMELINE-RAIL-002: should keep each authored child as written, its element, words and test id, in order',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a launch plan written as a structural timeline of three h3 events
      await startServerWithSchema(launchApp)

      // WHEN: the page loads and the rail draws its markers beside the events
      await page.goto('/')
      const timeline = page.locator('[data-component-type="timeline"]')
      await expect(timeline).toBeVisible()

      // THEN: each child keeps its own element, test id and words, in the
      // order the author wrote them, whatever wrapper places its marker
      const events = ['Kickoff', 'Beta', 'Launch']
      for (const [index, title] of events.entries()) {
        const child = timeline.getByTestId(`child-${index}`)
        await expect(child).toHaveText(title)
        await expect(child).toHaveJSProperty('tagName', 'H3')
      }
      await expect(timeline.getByRole('heading', { level: 3 })).toHaveText(events)
    }
  )

  test(
    'APP-PAGES-TIMELINE-RAIL-003: should name the rail parts as the shadcn/ui anatomy does, the timeline a list of events each with its marker and the connector to the next',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a launch plan written as a structural timeline of three events,
      // named "Launch plan"
      await startServerWithSchema(launchApp)

      // WHEN: the page loads
      await page.goto('/')

      // THEN: the timeline is a list named by its label, naming itself as the
      // shadcn part, and holding one item per authored event
      const timeline = page.getByRole('list', { name: 'Launch plan' })
      await expect(timeline).toHaveAttribute('data-slot', 'timeline')
      const items = timeline.getByRole('listitem')
      await expect(items).toHaveCount(3)

      // AND: each item is a timeline item holding its authored child, in order
      for (const [index, title] of ['Kickoff', 'Beta', 'Launch'].entries()) {
        await expect(items.nth(index)).toHaveAttribute('data-slot', 'timeline-item')
        await expect(items.nth(index).getByTestId(`child-${index}`)).toHaveText(title)
      }

      // AND: each item carries its marker, a decoration hidden from assistive
      // technology
      const markers = timeline.locator('[data-slot="timeline-marker"]')
      await expect(markers).toHaveCount(3)
      for (const index of [0, 1, 2]) {
        await expect(items.nth(index).locator('[data-slot="timeline-marker"]')).toHaveAttribute(
          'aria-hidden',
          'true'
        )
      }

      // AND: a connector runs from each event to the next — one fewer than the
      // events, each hidden from assistive technology
      const connectors = timeline.locator('[data-slot="timeline-connector"]')
      await expect(connectors).toHaveCount(2)
      for (const index of [0, 1]) {
        await expect(connectors.nth(index)).toHaveAttribute('aria-hidden', 'true')
      }
    }
  )

  test(
    'APP-PAGES-TIMELINE-RAIL-004: should draw each marker as a primary dot ringed by the page background and each connector in the border colour',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      // GIVEN: a launch plan written as a structural timeline of three events
      await startServerWithSchema(launchApp)

      // WHEN: the page loads
      await page.goto('/')
      const timeline = page.locator('[data-slot="timeline"]')
      const markers = timeline.locator('[data-slot="timeline-marker"]')
      const connectors = timeline.locator('[data-slot="timeline-connector"]')
      await expect(markers).toHaveCount(3)

      // THEN: each marker is a round dot — as wide as it is tall, no turned
      // square — painted in the primary colour and set off by a ring
      for (const index of [0, 1, 2]) {
        const marker = markers.nth(index)
        const box = await marker.boundingBox()
        expect(box, `marker ${index} has a box`).not.toBeNull()
        expect(Math.abs(box!.width - box!.height), `marker ${index} is round`).toBeLessThanOrEqual(
          0.5
        )
        expect(box!.width, `marker ${index} is a dot, not a disc`).toBeLessThanOrEqual(10)
        await expectTokenBound(marker, 'background-color', PRIMARY)
        await expectBoxShadowDrawn(marker, true)
      }

      // AND: each connector is a hairline painted in the border colour
      for (const index of [0, 1]) {
        await expectTokenBound(connectors.nth(index), 'background-color', BORDER)
      }
    }
  )

  test(
    'APP-PAGES-TIMELINE-RAIL-REGRESSION: a reader follows a launch plan event by event along the rail',
    { tag: ['@regression', '@domain:pages'] },
    async ({ startServerWithSchema, page }) => {
      await test.step('Setup: a structural timeline of three events', async () => {
        await startServerWithSchema(launchApp)
        await page.goto('/')
      })

      await test.step('APP-PAGES-TIMELINE-RAIL-001: one marker per child, on the rail, level with it', async () => {
        const timeline = page.locator('[data-component-type="timeline"]')
        await expect(timeline.getByTestId('child-2')).toHaveText('Launch')
        const { line, markers } = await readRail(page)
        expect(markers).toHaveLength(3)
        for (const [index, marker] of markers.entries()) {
          const child = await timeline.getByTestId(`child-${index}`).boundingBox()
          expect(marker.centerY).toBeGreaterThanOrEqual(child!.y)
          expect(marker.centerY).toBeLessThanOrEqual(child!.y + child!.height)
          expect(Math.abs(marker.centerX - line.centerX)).toBeLessThanOrEqual(2)
        }
      })

      await test.step('APP-PAGES-TIMELINE-RAIL-002: each child stays as authored, in order', async () => {
        const timeline = page.locator('[data-component-type="timeline"]')
        await expect(timeline.getByRole('heading', { level: 3 })).toHaveText([
          'Kickoff',
          'Beta',
          'Launch',
        ])
        await expect(timeline.getByTestId('child-0')).toHaveJSProperty('tagName', 'H3')
      })

      await test.step('APP-PAGES-TIMELINE-RAIL-003: the timeline is a list of events, each with its marker', async () => {
        const timeline = page.getByRole('list', { name: 'Launch plan' })
        await expect(timeline).toHaveAttribute('data-slot', 'timeline')
        await expect(timeline.locator('[data-slot="timeline-item"]')).toHaveCount(3)
        await expect(timeline.locator('[data-slot="timeline-marker"]')).toHaveCount(3)
        await expect(timeline.locator('[data-slot="timeline-connector"]')).toHaveCount(2)
      })

      await test.step('APP-PAGES-TIMELINE-RAIL-004: primary dots on border-coloured connectors', async () => {
        const timeline = page.locator('[data-slot="timeline"]')
        await expectTokenBound(
          timeline.locator('[data-slot="timeline-marker"]').first(),
          'background-color',
          PRIMARY
        )
        await expectTokenBound(
          timeline.locator('[data-slot="timeline-connector"]').first(),
          'background-color',
          BORDER
        )
      })
    }
  )
})
