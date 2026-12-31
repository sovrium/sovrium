/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What this file asserts: the KPI is one of shadcn/ui's dashboard-01 section
 * cards, drawn from the card recipe on role utilities, with the decisions the
 * board pins (sans tabular figures, the second chart colour, the card ring).
 * It does not restate every class.
 */

import { describe, expect, test } from 'bun:test'
import { computeBadgeClasses } from './badge-default-classes'
import { CARD_PART_CLASSES, CARD_SURFACE } from './card-default-classes'
import {
  KPI_ACTION_CLASSES,
  KPI_CONTENT_CLASSES,
  KPI_FOOTER_CLASSES,
  KPI_HEADER_CLASSES,
  KPI_SKELETON_CLASSES,
  KPI_SPARKLINE_STROKE,
  KPI_SPARKLINE_STROKE_WIDTH,
  KPI_SPARKLINE_SVG_CLASSES,
  KPI_STACK_CLASSES,
  computeKpiCardClasses,
  computeKpiFigureSkeletonClasses,
  computeKpiIconClasses,
  computeKpiLabelClasses,
  computeKpiValueClasses,
} from './kpi-default-classes'

describe('computeKpiCardClasses', () => {
  test('is the card surface — the card ground and its ring, no border', () => {
    const out = computeKpiCardClasses()
    expect(out).toContain(CARD_SURFACE.replace(' overflow-hidden ', ' '))
    expect(out).toContain('bg-card')
    expect(out).toContain('ring-1 ring-foreground/10')
    expect(out.split(' ')).not.toContain('border')
  })

  test('does not clip, so a label set flush with the card edge keeps its first glyph', () => {
    expect(computeKpiCardClasses().split(' ')).not.toContain('overflow-hidden')
  })

  test('is a container, so the figure can grow on a wide card', () => {
    expect(computeKpiCardClasses()).toContain('@container/card')
  })

  test('steps out of the box around a semantic alert', () => {
    expect(computeKpiCardClasses()).toContain('has-[>[role=alert]]:contents')
  })

  test('reads no legacy token', () => {
    const all = [
      computeKpiCardClasses(),
      computeKpiLabelClasses(),
      computeKpiValueClasses(),
      KPI_FOOTER_CLASSES,
    ].join(' ')
    expect(all).not.toContain('--sv-')
    expect(all).not.toContain('var(')
  })
})

describe('the island mounts as the card parts', () => {
  test('what the island mounts is display: contents, so its parts are the card children', () => {
    expect(KPI_STACK_CLASSES).toBe('contents')
  })

  test('header, action and content are the card recipe parts', () => {
    expect(KPI_HEADER_CLASSES).toBe(CARD_PART_CLASSES.header)
    expect(KPI_ACTION_CLASSES).toBe(CARD_PART_CLASSES.action)
    expect(KPI_CONTENT_CLASSES).toBe(CARD_PART_CLASSES.content)
  })

  test('the footer is the card footer as the section cards stack it', () => {
    expect(KPI_FOOTER_CLASSES).toContain(CARD_PART_CLASSES.footer)
    expect(KPI_FOOTER_CLASSES).toContain('flex-col items-start gap-1.5')
  })
})

describe('computeKpiLabelClasses', () => {
  test('is the card description, in the muted foreground', () => {
    expect(computeKpiLabelClasses()).toContain(CARD_PART_CLASSES.description)
    expect(computeKpiLabelClasses()).toContain('text-muted-foreground')
  })

  test('the icon box sets no size: the 16px geometry belongs to the svg', () => {
    expect(computeKpiIconClasses()).toContain('shrink-0')
    expect(computeKpiIconClasses()).not.toMatch(/\b(?:size|h|w)-/)
  })
})

describe('computeKpiValueClasses', () => {
  test('is the section cards figure: semibold tabular sans, growing on a wide card', () => {
    const out = computeKpiValueClasses()
    expect(out).toContain('font-semibold')
    expect(out).toContain('tabular-nums')
    expect(out).toContain('text-2xl')
    expect(out).toContain('@[250px]/card:text-3xl')
    expect(out).not.toContain('font-mono')
  })

  test('a declared size alone sets the type size', () => {
    const out = computeKpiValueClasses({ sized: true })
    expect(out).not.toMatch(/text-\dxl/)
    expect(out).toContain('tabular-nums')
  })

  test('truncates and carries no colour', () => {
    expect(computeKpiValueClasses()).toContain('truncate')
    expect(computeKpiValueClasses()).not.toContain('text-foreground')
  })
})

describe('sparkline and skeleton', () => {
  test('the sparkline strokes the second chart colour at 1.5', () => {
    expect(KPI_SPARKLINE_STROKE).toBe('var(--chart-2)')
    expect(KPI_SPARKLINE_STROKE_WIDTH).toBe(1.5)
  })

  test('the sparkline box is 28px, matching its viewBox', () => {
    expect(KPI_SPARKLINE_SVG_CLASSES).toContain('h-7')
  })

  test('the skeleton is base-nova`s', () => {
    expect(KPI_SKELETON_CLASSES).toBe('animate-pulse rounded-md bg-muted')
  })
})

describe('computeKpiFigureSkeletonClasses', () => {
  // A stand-in of a fixed height would be shorter than the figure on a wide
  // card (32px against 36px): the card would grow when the figure came, and
  // move the page under a reader who had scrolled past it.
  test('takes the figure’s own type, so it stands one figure line tall', () => {
    const out = computeKpiFigureSkeletonClasses().split(' ')
    computeKpiValueClasses()
      .split(' ')
      .forEach((name) => expect(out).toContain(name))
  })

  test('takes a sized or restyled figure’s classes when the server resolved them', () => {
    const out = computeKpiFigureSkeletonClasses('truncate font-semibold text-4xl').split(' ')
    expect(out).toContain('text-4xl')
    expect(out).not.toContain('text-2xl')
  })

  test('sets no height of its own: the line it holds does', () => {
    const heights = computeKpiFigureSkeletonClasses()
      .split(' ')
      .filter((name) => name.startsWith('h-'))
    expect(heights).toEqual([])
  })

  test('is drawn as a skeleton', () => {
    expect(computeKpiFigureSkeletonClasses()).toContain(KPI_SKELETON_CLASSES)
  })
})

describe('the trend badge', () => {
  test('the outline badge carries one border colour, so it paints without a class merger', () => {
    const out = computeBadgeClasses({ variant: 'outline' }).split(' ')
    expect(out).toContain('border-border')
    expect(out).not.toContain('border-transparent')
  })
})
