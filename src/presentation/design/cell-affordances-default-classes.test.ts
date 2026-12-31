/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { computeBadgeClasses } from '@/presentation/design/badge-default-classes'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { ON_FILL_INK } from '@/presentation/design/table-body-default-classes'
import {
  computeArrayChipClasses,
  computeArrayChipsWrapClasses,
  computeChipLineClasses,
  computeCodeInlineClasses,
  computeFormulaReadonlyClasses,
  computeGeolocationClasses,
  computeGeolocationCoordClasses,
  computeGeolocationPinClasses,
  computeJsonPreviewClasses,
  computeLinkedRecordPillClasses,
  computeStatusPillClasses,
  computeUserAvatarClasses,
  computeUserNameClasses,
  computeUserPillClasses,
} from './cell-affordances-default-classes'

describe('cell-affordances-default-classes', () => {
  test('user pill is a rounded-full chip RAISED on the row, not pressed into it', () => {
    const out = computeUserPillClasses()
    expect(out).toContain('inline-flex')
    expect(out).toContain('rounded-[var(--radius-full,')
    expect(out).toContain('bg-card')
    expect(out).toContain('border-input')
  })

  // The avatar is a QUIET disc, not the primary fill, which belongs to
  // controls — an app overriding `primary` to a brand hue would get a column of
  // coloured dots down a table whose loudest element should be the data.
  test('user avatar is a neutral disc, never the primary fill', () => {
    const out = computeUserAvatarClasses()
    expect(out).toContain('bg-muted')
    expect(out).toContain('text-muted-foreground')
    expect(out).toContain('rounded-[var(--radius-full,')
    expect(out).not.toMatch(/(^|\s)bg-primary(\s|$)/)
  })

  test('user name truncates so long names collapse to ellipsis', () => {
    expect(computeUserNameClasses()).toContain('truncate')
    expect(computeUserNameClasses()).toContain('min-w-0')
  })

  // NEUTRAL, and the negative half is the point: the semantic tones are reserved
  // for a condition a reader has to act on, and "this value lives in another
  // table" is a fact about the schema. A column of blue pills would also collide
  // with the author's own option colours two columns over, which ARE meaningful.
  test('linked-record pill is neutral and shares the person pill surface', () => {
    const out = computeLinkedRecordPillClasses()
    expect(out).toContain('bg-card')
    expect(out).toContain('border-input')
    expect(out).toContain('truncate')
    expect(out).not.toContain('--sv-info')
    expect(out).toContain(computeUserPillClasses())
  })

  test('a chip line keeps several values on one line', () => {
    expect(computeChipLineClasses()).toContain('flex-nowrap')
    expect(computeChipLineClasses()).toContain('overflow-hidden')
    expect(computeChipLineClasses()).toContain('gap-1 ')
    expect(computeChipLineClasses('gap-1.5')).toContain('gap-1.5')
  })

  // The chip IS base-nova's Badge: filled with the secondary surface at rest,
  // because an option with no declared colour is still a value, and the quiet
  // outline stays for a column whose author asked for it.
  test('status pill is the secondary badge at rest, the outline badge on request', () => {
    expect(computeStatusPillClasses()).toBe(
      [computeBadgeClasses({ variant: 'secondary' }), 'max-w-full'].join(' ')
    )
    expect(computeStatusPillClasses()).toContain('bg-secondary')
    for (const form of ['outline', 'outline-dot'] as const) {
      expect(computeStatusPillClasses({ form })).toBe(
        [computeBadgeClasses({ variant: 'outline' }), 'max-w-full', ON_FILL_INK].join(' ')
      )
    }
    expect(computeStatusPillClasses({ form: 'filled' })).toBe(computeStatusPillClasses())
  })

  // ADR-024 A7 uses a declared hex plus a derived fill/foreground pair rather
  // than tone-GUESSING, so a status pill has exactly one chrome: the quiet one
  // it wears when its option declares no colour. This asserts no semantic ramp
  // (`info` / `success` / `warning` / `error`) is reachable from the recipe.
  test('status pill paints no semantic ramp of its own', () => {
    const out = computeStatusPillClasses()
    for (const retiredTone of ['info', 'success', 'warning', 'error']) {
      expect(out).not.toContain(`--sv-${retiredTone}-bg`)
    }
  })

  test('formula readonly number kind locks digit widths with tabular-nums', () => {
    expect(computeFormulaReadonlyClasses({ kind: 'number' })).toContain('tabular-nums')
  })

  test('formula readonly error kind is italic + error-fg', () => {
    const out = computeFormulaReadonlyClasses({ kind: 'error' })
    expect(out).toContain('italic')
    expect(out).toContain('text-destructive')
  })

  test('formula readonly text + date kinds tone-shift between strong and muted fg', () => {
    expect(computeFormulaReadonlyClasses({ kind: 'text' })).toContain('text-foreground')
    expect(computeFormulaReadonlyClasses({ kind: 'date' })).toContain('text-muted-foreground')
  })

  // A latitude is a NUMBER, not a token in a vocabulary, so it wears no chip.
  // Boxing it would make a geolocation column the loudest one on the screen for
  // no reason a reader could name.
  test('geolocation is a bare mono readout with no chip chrome', () => {
    const out = computeGeolocationClasses()
    expect(out).toContain('inline-flex')
    expect(out).not.toContain('rounded-')
    expect(out).not.toContain('border')
    expect(out).not.toContain('bg-')
  })

  test('geolocation coords lock to mono + tabular-nums (scannable lat/lng pair)', () => {
    const out = computeGeolocationCoordClasses()
    expect(out).toContain('font-mono')
    expect(out).toContain('tabular-nums')
  })

  test('geolocation pin glyph is muted so coords lead the readout', () => {
    expect(computeGeolocationPinClasses()).toContain('text-muted-foreground')
  })

  // Bare: the mono face already carries the whole claim that the cell holds
  // structured data, and a fill would be the same well the grid paints a
  // SELECTED row with, so a JSON column would read as permanently selected.
  test('json preview is mono + truncated with no fill of its own', () => {
    const out = computeJsonPreviewClasses()
    expect(out).toContain('font-mono')
    expect(out).toContain('truncate')
    expect(out).not.toContain('bg-')
    expect(out).not.toContain('rounded-')
  })

  test('array chips wrap allows multi-value flex-wrap layout', () => {
    expect(computeArrayChipsWrapClasses()).toContain('flex-wrap')
    expect(computeArrayChipsWrapClasses()).toContain('max-w-full')
  })

  // A `multi-select` entry and a `single-select` value are the same object seen
  // several times and once, so they are deliberately the SAME string. Two
  // shapes would make a single-select column and a multi-select column beside
  // it disagree about what an option looks like.
  test('array chip is the same shared badge as the status chip', () => {
    const out = computeArrayChipClasses()
    expect(out).toBe(computeStatusPillClasses())
  })

  test('code inline cell is bare mono, like the JSON preview beside it', () => {
    const out = computeCodeInlineClasses()
    expect(out).toContain('font-mono')
    expect(out).toContain('truncate')
    expect(out).not.toContain('bg-')
    expect(out).not.toContain('rounded-')
  })

  /**
   * (c) The dense secondary type of a data cell is a DENSITY DECISION. The
   * affordances read one token rather than each hard-coding `11px`, so an
   * authored `design.density` moves them together.
   */
  test('every dense cell readout takes its type step from the density token', () => {
    // The two CHIP recipes are not in this list: they sit on the shared badge,
    // which carries the platform's own 11px step and reads `--sv-density-gap`
    // for its padding. A chip is chrome with a step of its own; the readouts
    // below are the dense secondary text of a data row, which is what the
    // density token is for.
    for (const recipe of [
      computeGeolocationCoordClasses,
      computeJsonPreviewClasses,
      computeCodeInlineClasses,
    ]) {
      expect(recipe()).toContain('text-(length:--sv-density-text)')
    }
  })

  /**
   * (a) …and the token still loses to an explicit author size. A token that
   * could not be overridden per instance would be a new kind of hard-coding.
   */
  test('an author font size replaces the density type step outright', () => {
    const merged = resolveClasses(computeCodeInlineClasses(), 'text-md')
    expect(merged).toContain('text-md')
    expect(merged).not.toContain('--sv-density-text')
  })

  /**
   * The density token is a font SIZE and the role token beside it is a
   * COLOUR. They must both survive the merge — if tailwind-merge read them as
   * one group the recipe would silently lose its foreground.
   */
  test('the density type step and the foreground role survive together', () => {
    const merged = resolveClasses(computeGeolocationCoordClasses())
    expect(merged).toContain('text-(length:--sv-density-text)')
    expect(merged).toContain('text-foreground')
  })

  // Distinct where the affordances are distinct, and NOT where they are not:
  // the status chip and the array chip are one shape on purpose, and the person
  // pill and the linked-record pill differ only by `truncate`. Asserting all
  // eight apart would forbid exactly the convergence this recipe exists to make.
  test('each cell affordance returns a distinct, non-empty class list', () => {
    const recipes = [
      computeUserPillClasses(),
      computeStatusPillClasses(),
      computeGeolocationClasses(),
      computeJsonPreviewClasses(),
    ]
    expect(new Set(recipes).size).toBe(recipes.length)
    for (const classes of recipes) expect(classes.trim().length).toBeGreaterThan(0)
    expect(computeArrayChipClasses()).toBe(computeStatusPillClasses())
    expect(computeCodeInlineClasses()).toBe(computeJsonPreviewClasses())
  })
})
