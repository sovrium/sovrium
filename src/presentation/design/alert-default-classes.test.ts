/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  computeAlertActionClasses,
  computeAlertClasses,
  computeAlertDescriptionClasses,
  computeAlertTitleClasses,
  type AlertVariant,
} from './alert-default-classes'
import { resolveClasses } from './resolve-classes'

const VARIANTS: readonly AlertVariant[] = ['default', 'destructive', 'info', 'success', 'warning']

/** The utilities Tailwind resolves on the padding axis. */
const paddingUtilities = (classes: string): readonly string[] =>
  classes.split(' ').filter((c) => /^p[xytrblse]?-/.test(c))

describe('alert-default-classes', () => {
  test("the root is base-nova's: a bordered rounded-lg card, its icon in a first column", () => {
    const out = computeAlertClasses()
    expect(out).toContain('group/alert relative grid w-full')
    expect(out).toContain('rounded-lg border px-2.5 py-2')
    expect(out).toContain('has-[>svg]:grid-cols-[auto_1fr]')
    expect(out).toContain('bg-card text-card-foreground')
  })

  test('no recipe reads a Sovrium variable any more', () => {
    for (const variant of VARIANTS) {
      expect(computeAlertClasses({ variant })).not.toContain('--sv-')
    }
  })

  test("destructive is base-nova's: the card surface in destructive ink", () => {
    const out = computeAlertClasses({ variant: 'destructive' })
    expect(out).toContain('bg-card text-destructive')
    expect(out).toContain('*:data-[slot=alert-description]:text-destructive/90')
  })

  test('the status extensions keep the card ink and colour only their icon', () => {
    for (const [variant, tone] of [
      ['info', 'info'],
      ['success', 'success'],
      ['warning', 'warning'],
    ] as const) {
      const out = computeAlertClasses({ variant })
      expect(out).toContain('bg-card text-card-foreground')
      expect(out).toContain(`*:[svg]:text-${tone}-solid`)
    }
  })

  test('every root carries exactly one icon tone, so no two utilities fight over it', () => {
    for (const variant of VARIANTS) {
      const tones = computeAlertClasses({ variant })
        .split(' ')
        .filter((c) => c.startsWith('*:[svg]:text-'))
      expect(tones, variant).toHaveLength(1)
    }
  })

  test('all five variants are distinct', () => {
    expect(new Set(VARIANTS.map((variant) => computeAlertClasses({ variant }))).size).toBe(5)
  })

  test("the parts are base-nova's", () => {
    expect(computeAlertTitleClasses()).toContain('font-medium group-has-[>svg]/alert:col-start-2')
    expect(computeAlertDescriptionClasses()).toContain('text-sm text-balance text-muted-foreground')
    expect(computeAlertActionClasses()).toBe('absolute top-2 right-2')
  })

  test('an author padding replaces the alert padding outright', () => {
    const merged = resolveClasses(computeAlertClasses(), 'p-8')
    expect(paddingUtilities(merged)).toEqual(['p-8'])
  })
})
