/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import {
  computeBlockquoteClasses,
  computeBlockquoteEmphasisClasses,
  computeBodyClasses,
  computeCodeBlockClasses,
  computeHeadingClasses,
  computeInlineCodeClasses,
  computeListClasses,
  computeListItemClasses,
} from './typography-default-classes'

/** The utilities Tailwind resolves on the padding axis. */
const paddingUtilities = (classes: string): readonly string[] =>
  classes.split(' ').filter((c) => /^p[xytrblse]?-/.test(c))

describe('typography-default-classes', () => {
  test('h1 heading paints the display-scale bold tracking-tight chrome on the focal fg tone', () => {
    const out = computeHeadingClasses({ level: 1 })
    expect(out).toContain('text-4xl')
    expect(out).toContain('font-bold')
    expect(out).toContain('tracking-tight')
    expect(out).toContain('text-foreground')
  })

  test('h2 heading steps down to text-3xl semibold (section-title scale)', () => {
    const out = computeHeadingClasses({ level: 2 })
    expect(out).toContain('text-3xl')
    expect(out).toContain('font-semibold')
    expect(out).toContain('text-foreground')
    // h1 and h2 one rung apart would read as the same weight of announcement,
    // so h2 must not reach h1's step.
    expect(out).not.toContain('text-4xl')
  })

  test('h3 heading lands at text-2xl semibold (subsection scale)', () => {
    const out = computeHeadingClasses({ level: 3 })
    expect(out).toContain('text-2xl')
    expect(out).toContain('font-semibold')
  })

  test('default body paragraph paints text-sm on the focal fg tone, carrying no leading of its own', () => {
    const out = computeBodyClasses()
    expect(out).toContain('text-sm')
    expect(out).toContain('text-foreground')
    expect(out).not.toContain('text-muted-foreground')
    // The rung emits its own `--text-sm--line-height`, snapped to the 4px grid
    // at that size, so the leading arrives with the size and cannot drift from
    // it. A `leading-*` class here would WIN the tailwind-merge conflict and
    // replace it.
    expect(out).not.toContain('leading-')
  })

  test('lead body paragraph paints text-xl on the muted fg tone (subtitle role)', () => {
    const out = computeBodyClasses({ variant: 'lead' })
    expect(out).toContain('text-xl')
    expect(out).toContain('text-muted-foreground')
  })

  test('muted body paragraph paints text-sm on the muted fg tone (caption role)', () => {
    const out = computeBodyClasses({ variant: 'muted' })
    expect(out).toContain('text-sm')
    expect(out).toContain('text-muted-foreground')
  })

  test('inline code paints the chip recipe: mono + bg-subtle + sm radius + tight padding', () => {
    const out = computeInlineCodeClasses()
    expect(out).toContain('font-mono')
    expect(out).toContain('bg-muted')
    expect(out).toContain('rounded-[var(--radius-sm,')
    expect(paddingUtilities(out).length).toBeGreaterThan(0)
  })

  test('code block paints the framed recipe: mono + bg-subtle + border + md radius + overflow-x-auto', () => {
    const out = computeCodeBlockClasses()
    expect(out).toContain('font-mono')
    expect(out).toContain('bg-muted')
    expect(out).toContain('border-border')
    expect(out).toContain('rounded-[var(--radius-md,')
    expect(out).toContain('overflow-x-auto')
    expect(paddingUtilities(out).length).toBeGreaterThan(0)
  })

  test('blockquote wrapper paints the left-border accent + italic + fg-muted callout', () => {
    const out = computeBlockquoteClasses()
    expect(out).toContain('border-l-4')
    expect(out).toContain('border-border')
    expect(out).toContain('italic')
    expect(out).toContain('text-muted-foreground')
    // Indented off its rule; the exact inset belongs to the visual baselines.
    expect(paddingUtilities(out).some((c) => c.startsWith('pl-'))).toBe(true)
  })

  test('blockquote emphasis is italic in the sans face on the plain foreground tone', () => {
    // Emphasis is carried by the italic axis of the sans face alone (ADR-024
    // A2) — warmth lives in typography and rhythm, not in a second family or a
    // hue.
    const out = computeBlockquoteEmphasisClasses()
    expect(out).toContain('italic')
    expect(out).not.toContain('font-serif')
    expect(out).toContain('text-foreground')
    expect(out).not.toContain('fg-humane')
  })

  test('list container is pure structural rhythm (flex-col + gap) with no surface chrome', () => {
    const out = computeListClasses()
    expect(out).toContain('flex flex-col')
    expect(out).toContain('gap-')
    expect(out).not.toContain('bg-[')
    expect(out).not.toContain('border-[')
  })

  test('list item tracks body text on the focal fg tone (content, not chrome)', () => {
    const out = computeListItemClasses()
    expect(out).toContain('text-sm')
    expect(out).toContain('text-foreground')
  })

  test('inline code and code block share the bg-subtle tone (inline+block read consistently)', () => {
    const inline = computeInlineCodeClasses()
    const block = computeCodeBlockClasses()
    expect(inline).toContain('bg-muted')
    expect(block).toContain('bg-muted')
  })

  /**
   * The named type steps above are the LADDER — a vocabulary claim, kept. What
   * they do not say is that an author can leave it: a heading is the element
   * most often re-sized per instance, and the merge must resolve to exactly
   * one font-size rather than two competing ones.
   */
  test('an author font size replaces the heading step outright', () => {
    const merged = resolveClasses(computeHeadingClasses({ level: 1 }), 'text-md')
    expect(merged).toContain('text-md')
    expect(merged).not.toContain('text-4xl')
  })

  test('an author padding replaces the code-block padding outright', () => {
    const merged = resolveClasses(computeCodeBlockClasses(), 'p-8')
    expect(paddingUtilities(merged)).toEqual(['p-8'])
  })

  /**
   * The ladder has to be a ladder: three heading levels that produced the same
   * string would be a vocabulary with no effect.
   */
  test('each heading level and body variant produces a distinct, non-empty class list', () => {
    const levels = ([1, 2, 3, 4, 5, 6] as const).map((level) => computeHeadingClasses({ level }))
    expect(new Set(levels.slice(0, 3)).size).toBe(3)

    const variants = (['default', 'lead', 'muted'] as const).map((variant) =>
      computeBodyClasses({ variant })
    )
    expect(new Set(variants).size).toBe(variants.length)
    for (const classes of [...levels, ...variants]) expect(classes.trim().length).toBeGreaterThan(0)
  })
})
