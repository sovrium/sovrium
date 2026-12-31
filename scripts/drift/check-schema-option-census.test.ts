/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Tests for the Schema Option Census drift check.
 *
 * The check's subject is a failure that does NOT throw — an option walk written
 * against the wrong Effect AST tags descends nowhere and publishes one flat
 * level — so the load-bearing tests here are the CANARIES: they hand the check
 * a deliberately blinded walker and assert it goes red. A gate whose failure
 * path is never executed is a gate nobody has evidence about, which is exactly
 * the class of bug it exists to catch.
 */

import { describe, expect, test } from 'bun:test'
import {
  createRealCensusAdapter,
  runSchemaOptionCensus,
  type SchemaOptionCensusAdapter,
} from './check-schema-option-census'

/** Swallow the scope narration so the tests read, and can assert on it. */
const capture = (): { lines: string[]; log: (line: string) => void } => {
  const lines: string[] = []
  return { lines, log: (line) => lines.push(line) }
}

const real = createRealCensusAdapter()

/** The real catalogue, with the WALK replaced. */
const withWalk = (
  optionsOf: SchemaOptionCensusAdapter['optionsOf'],
  ownFieldCountOf: SchemaOptionCensusAdapter['ownFieldCountOf'] = real.ownFieldCountOf
): SchemaOptionCensusAdapter => ({ ...real, optionsOf, ownFieldCountOf })

describe('runSchemaOptionCensus — the live catalogue', () => {
  test('passes on today’s schema', () => {
    const { log } = capture()
    const outcome = runSchemaOptionCensus(real, log)

    expect(outcome.ok).toBe(true)
    expect(outcome.report).toBe('')
  })

  test('narrates its own scope, so a silent pass is distinguishable from a no-op', () => {
    // The precedent is `Released Migration Immutability` and `Spec Source
    // Header Drift`: a check that verified nothing and a check that verified
    // everything both print a bare ✓, and only the scope line tells them apart.
    const { lines, log } = capture()
    runSchemaOptionCensus(real, log)

    expect(lines).toHaveLength(1)
    const scope = lines[0] ?? ''
    expect(scope).toContain('Schema Option Census scope')
    // The three populations, and the two figures reported but never floored.
    expect(scope).toMatch(/walked \d+ catalogued type\(s\)/)
    expect(scope).toMatch(/\d+ option\(s\) total/)
    expect(scope).toContain('Reported, never floored')
    expect(scope).toContain('Not covered')
  })

  test('the census it prints matches the walk it measured', () => {
    const { lines, log } = capture()
    runSchemaOptionCensus(real, log)

    const types = real.categories.flatMap((category) => real.typesOf(category))
    const unique = [...new Set(types)]
    const total = unique.reduce((sum, type) => sum + real.optionsOf(type).items.length, 0)

    expect(lines[0]).toContain(`walked ${unique.length} catalogued type(s)`)
    expect(lines[0]).toContain(`${total} option(s) total`)
  })
})

describe('CANARY: the check actually fires', () => {
  test('a walk that returns NOTHING fails', () => {
    // Total blindness — `fieldBagOf` breaking, or the walk raising internally
    // and being swallowed. This is the easy half.
    const { log } = capture()
    const outcome = runSchemaOptionCensus(
      withWalk(() => ({ items: [], capped: false })),
      log
    )

    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('floor')
  })

  test('a walk BLINDED to nesting — one flat level — fails', () => {
    // THE failure this file exists for, and the one a naive floor misses: wrong
    // AST tags publish one row per declared own field rather than zero, which
    // is a fifth of the catalogue rather than none of it. Simulated exactly:
    // every type answers its own-field count, no descent.
    const { log } = capture()
    const outcome = runSchemaOptionCensus(
      withWalk((type) => ({
        items: Array.from({ length: real.ownFieldCountOf(type) }, () => ({})),
        capped: false,
      })),
      log
    )

    expect(outcome.ok).toBe(false)
    // It must fail on the TOTAL, not merely on some incidental assertion —
    // that is the floor whose siting the blinded figure justifies.
    expect(outcome.report).toContain('option(s) across the catalogue, floor')
    // …and it must name the walk, because that is where the reader has to go.
    expect(outcome.report).toContain('schema-option-tree.ts')
  })

  test('ONE large type collapsing fails, even though the total still clears', () => {
    // The assertion an aggregate floor structurally cannot make. Losing
    // `event-calendar` entirely still leaves the total over its 1,200 floor. Only the per-type floor sees this.
    const { log } = capture()
    const outcome = runSchemaOptionCensus(
      withWalk((type) =>
        type === 'event-calendar' ? { items: [], capped: false } : real.optionsOf(type)
      ),
      log
    )

    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('event-calendar')
    expect(outcome.report).toContain('An aggregate floor cannot see this')
  })

  test('a type emptied while still DECLARING fields fails, by name', () => {
    // Several types legitimately publish zero, so "every type has an option" is
    // the wrong rule. The rule is the REASON: an empty answer is honest only
    // from a type that declares nothing of its own.
    const { log } = capture()
    const outcome = runSchemaOptionCensus(
      withWalk((type) => (type === 'chart' ? { items: [], capped: false } : real.optionsOf(type))),
      log
    )

    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('chart')
    expect(outcome.report).toContain('ZERO options while declaring fields of their own')
  })

  test('the legitimately-empty types do NOT trip that rule', () => {
    // The other direction of the same assertion — without this, the rule above
    // could be "any empty type fails", which would be red today.
    const { log } = capture()
    const outcome = runSchemaOptionCensus(real, log)

    const empty = real.categories
      .flatMap((category) => real.typesOf(category))
      .filter((type) => real.optionsOf(type).items.length === 0)

    expect(empty.length).toBeGreaterThan(0)
    for (const type of empty) expect(real.ownFieldCountOf(type)).toBe(0)
    expect(outcome.ok).toBe(true)
  })

  test('a category barrel going dark fails, even with the other 11 intact', () => {
    // `catalogedTypesOf` reads a barrel by the `*TypeLiteral` export-name
    // convention. If that convention changes the barrel answers `[]` silently.
    const { log } = capture()
    const outcome = runSchemaOptionCensus(
      { ...real, typesOf: (category) => (category === 'feedback' ? [] : real.typesOf(category)) },
      log
    )

    expect(outcome.ok).toBe(false)
    expect(outcome.report).toContain('feedback')
    expect(outcome.report).toContain('yielded no types at all')
  })
})

describe('HARD failures — never a vacuous pass', () => {
  test('an empty catalogue THROWS rather than scoring green', () => {
    expect(() => runSchemaOptionCensus({ ...real, categories: [] }, () => undefined)).toThrow(
      /counted 0 component-type categor\(y\|ies\)/
    )
  })

  test('categories that yield zero types THROW', () => {
    expect(() => runSchemaOptionCensus({ ...real, typesOf: () => [] }, () => undefined)).toThrow(
      /counted 0 catalogued type\(s\)/
    )
  })

  test('a walk that RAISES is a hard failure naming the type, not a skip', () => {
    // The walk's documented quiet path is `{ items: [], capped: false }` for an
    // unknown type. A throw means the AST shape moved under it — precisely the
    // event this check exists to surface — so it must not be swallowed.
    expect(() =>
      runSchemaOptionCensus(
        withWalk((type) => {
          if (type === 'chart') throw new Error('Cannot read properties of undefined')
          return real.optionsOf(type)
        }),
        () => undefined
      )
    ).toThrow(/schemaOptionTree\('chart'\) threw/)
  })
})

describe('floor siting', () => {
  test('every floor sits BELOW today’s measurement, with headroom', () => {
    // A floor at or above the live value fails on the next legitimate addition;
    // a floor at the blinded value never fires. This pins the gap on the side
    // the check is not otherwise tested for.
    const types = [...new Set(real.categories.flatMap((c) => real.typesOf(c)))]
    const total = types.reduce((sum, type) => sum + real.optionsOf(type).items.length, 0)

    // Total floor (1200) vs live (1865) vs blinded (314).
    const blinded = types.reduce((sum, type) => sum + real.ownFieldCountOf(type), 0)
    expect(blinded).toBeLessThan(total / 2)
    expect(total).toBeGreaterThan(1200)
    expect(blinded).toBeLessThan(1200)

    // Corpus floor (70) vs live.
    expect(types.length).toBeGreaterThan(70)
  })
})
