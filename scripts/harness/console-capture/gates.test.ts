/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for `gates.ts` — the verdict half of the comparer.
 *
 * Every row here is synthetic and carries only the eight fields a gate reads,
 * which is the point of `GatedRow` being structural: a test that had to build a
 * whole `PageScore` would be asserting things about the metric, and the metric
 * has its own file.
 */

import { describe, expect, test } from 'bun:test'
import {
  exemptionFor,
  floorBarOf,
  G4_CLOSING_BAR,
  gateFailures,
  parseExemptions,
  readFloors,
  withExemptions,
  type Exempted,
  type GatedRow,
  type GateFailure,
} from './gates'
import { G4_BAR } from './parity-console-plan'

/** A scored row with only the fields the gates actually read. */
const row = (
  fields: Partial<Exempted<GatedRow>> & Pick<Exempted<GatedRow>, 'slug' | 'scheme'>
): Exempted<GatedRow> =>
  ({
    alignment: 'ok',
    score: 1,
    heightDelta: 0,
    currentHeight: 0,
    targetHeight: 0,
    exempt: null,
    ...fields,
  }) as Exempted<GatedRow>

/** Gate options with everything off, so each test turns on only its own gate. */
const gatesOff = {
  threshold: undefined,
  requireEqualHeight: false,
  requireAlign: false,
  floors: {},
  floorEpsilon: 0.05,
} as const

/** One light row `p` scored `score` against a floor of `floor`, every other gate off. */
const floored = (floor: number, score: number): readonly GateFailure[] =>
  gateFailures([row({ slug: 'p', scheme: 'light', score })], {
    ...gatesOff,
    floors: { 'p::light': floor },
  })

describe('parseExemptions', () => {
  test('reads the bare object and the enveloped one identically', () => {
    const bare = { 'design-system--foundations': { dark: 'D6-6' } }
    expect(parseExemptions(bare)).toEqual(bare)
    expect(parseExemptions({ exemptions: bare })).toEqual(bare)
  })

  test('REFUSES an exemption with no citation', () => {
    // The citation is the whole point of the file: an uncited exemption hides
    // the same row a lowered threshold would, and leaves nobody able to say
    // who decided that or when it stops applying.
    expect(() => parseExemptions({ badge: { dark: '' } })).toThrow(/cite a ruling/)
    expect(() => parseExemptions({ badge: { dark: true } })).toThrow(/cite a ruling/)
  })

  test('names the slug and the scheme of a malformed row', () => {
    expect(() => parseExemptions({ badge: 'D6-6' })).toThrow(/exemptions\[badge\]/)
    expect(() => parseExemptions([])).toThrow(/keyed by slug/)
  })
})

describe('exemptionFor', () => {
  const opts = { exemptMissingDark: true, exemptions: { badge: { dark: 'D6-6' } } }

  test('a cited exemption wins, and carries its citation through', () => {
    expect(exemptionFor({ slug: 'badge', scheme: 'dark', alignment: 'ok' }, opts)).toBe('D6-6')
  })

  test('--exempt-missing-dark excuses a dark pair with no board', () => {
    expect(exemptionFor({ slug: 'button', scheme: 'dark', alignment: 'missing-side' }, opts)).toBe(
      '--exempt-missing-dark'
    )
  })

  test('it is NARROW: a dark pair that scored badly is still a finding', () => {
    // The flag exists for the 89 slugs the canvas has no dark board for. A dark
    // pair that aligned and scored is a measurement, and excusing it would turn
    // a named follow-on into a blanket amnesty for half the corpus.
    expect(exemptionFor({ slug: 'button', scheme: 'dark', alignment: 'ok' }, opts)).toBeUndefined()
    expect(
      exemptionFor({ slug: 'button', scheme: 'light', alignment: 'missing-side' }, opts)
    ).toBeUndefined()
  })

  test('nothing is exempt by default', () => {
    expect(
      exemptionFor(
        { slug: 'button', scheme: 'dark', alignment: 'missing-side' },
        { exemptMissingDark: false, exemptions: {} }
      )
    ).toBeUndefined()
  })
})

describe('gateFailures', () => {
  test('G2: any non-zero heightDelta fails --require-equal-height', () => {
    // The gate the whole review turns on. The pixel score is computed over the
    // common intersection, so a page 4,324px short still scores 98.28% — a
    // score is not evidence of equal height, and nothing else looks.
    const pages = [
      row({ slug: 'comments', scheme: 'light', score: 0.9828, heightDelta: -4324 }),
      row({ slug: 'button', scheme: 'light', score: 0.9 }),
    ]
    const failures = gateFailures(pages, { ...gatesOff, requireEqualHeight: true })
    expect(failures).toHaveLength(1)
    expect(failures[0]?.gate).toBe('height')
    expect(failures[0]?.slug).toBe('comments')
    expect(failures[0]?.detail).toContain('-4324px')
  })

  test('G1: a non-ok alignment fails --require-align', () => {
    const pages = [row({ slug: 'table', scheme: 'light', alignment: 'part-count-mismatch' })]
    expect(gateFailures(pages, { ...gatesOff, requireAlign: true })[0]?.gate).toBe('align')
    expect(gateFailures(pages, gatesOff)).toHaveLength(0)
  })

  test('an invalid capture fails G1 under EVERY flag setting', () => {
    // A 429 or a skeleton on either side: not a pair at all, so no flag excuses it.
    const pages = [
      row({ slug: 'assets', scheme: 'light', alignment: 'invalid-capture', score: null }),
    ]
    expect(gateFailures(pages, gatesOff).map((f) => [f.gate, f.detail])).toEqual([
      ['align', 'invalid-capture'],
    ])
  })

  test('one row can fail several gates, and each is its own line', () => {
    const pages = [
      row({ slug: 'x', scheme: 'light', score: null, alignment: 'missing-side', heightDelta: 12 }),
    ]
    expect(
      gateFailures(pages, {
        ...gatesOff,
        threshold: 95,
        requireEqualHeight: true,
        requireAlign: true,
      }).map((f) => f.gate)
    ).toEqual(['threshold', 'height', 'align'])
  })

  test('THE REVIEW-2 COMPLAINT: 89 missing dark pairs can now pass --threshold 95', () => {
    // `--threshold 95` alone exits non-zero on every unscored dark pair, so the
    // exit code could not be the verdict for the light corpus. With the pairs
    // exempt it can be.
    const pages = [
      row({ slug: 'a', scheme: 'dark', score: null, alignment: 'missing-side' }),
      row({ slug: 'b', scheme: 'dark', score: null, alignment: 'missing-side' }),
      row({ slug: 'a', scheme: 'light', score: 0.99 }),
    ]
    expect(gateFailures(pages, { ...gatesOff, threshold: 95 })).toHaveLength(2)
    expect(
      gateFailures(withExemptions(pages, { exemptMissingDark: true, exemptions: {} }), {
        ...gatesOff,
        threshold: 95,
      })
    ).toHaveLength(0)
  })

  test('an exempt row fails NO gate, not merely the one it was exempted for', () => {
    const pages = withExemptions(
      [row({ slug: 'badge', scheme: 'dark', score: 0.2, heightDelta: 900, alignment: 'ok' })],
      { exemptMissingDark: false, exemptions: { badge: { dark: 'D6-6' } } }
    )
    expect(
      gateFailures(pages, {
        ...gatesOff,
        threshold: 95,
        requireEqualHeight: true,
        requireAlign: true,
      })
    ).toHaveLength(0)
  })
})

describe('readFloors', () => {
  test('keys a floor by slug AND scheme, because a floor is per render', () => {
    expect(
      readFloors({
        pages: [
          { slug: 'button', scheme: 'light', score: 0.9891 },
          { slug: 'button', scheme: 'dark', score: 0.9705 },
        ],
      })
    ).toEqual({ 'button::light': 0.9891, 'button::dark': 0.9705 })
  })

  test('a row with no score contributes no floor', () => {
    // A pair that could not be compared says nothing about what identical costs.
    expect(
      readFloors({
        pages: [
          { slug: 'a', scheme: 'dark', score: null },
          { slug: 'a', scheme: 'light', score: 0.99 },
        ],
      })
    ).toEqual({ 'a::light': 0.99 })
  })

  test('REFUSES a floor file that floors nothing', () => {
    // The vacuous-gate failure mode: a `--floor-from` naming a file with no
    // scored row would gate zero pages and exit green.
    expect(() => readFloors({ pages: [] })).toThrow(/floors nothing/)
    expect(() => readFloors({ pages: [{ slug: 'a', scheme: 'light', score: null }] })).toThrow(
      /floors nothing/
    )
    expect(() => readFloors({})).toThrow(/`pages` array/)
  })
})

describe('gateFailures — G4, the per-page floor', () => {
  const floors = { 'tall::light': 0.9705, 'short::light': 0.9891 }

  test('a page passes against ITS OWN floor, not a corpus-wide number', () => {
    // 97.10% is a pass on the dense page and a fail on the sparse one. One
    // threshold cannot express that, which is the whole reason G4 exists.
    const pages = [
      row({ slug: 'tall', scheme: 'light', score: 0.971 }),
      row({ slug: 'short', scheme: 'light', score: 0.971 }),
    ]
    const failures = gateFailures(pages, { ...gatesOff, floors })
    expect(failures.map((f) => f.slug)).toEqual(['short'])
    expect(failures[0]?.gate).toBe('floor')
  })

  test('epsilon lets a row sit just under its floor, because the floor is measured too', () => {
    const pages = [row({ slug: 'tall', scheme: 'light', score: 0.9702 })]
    expect(gateFailures(pages, { ...gatesOff, floors })).toHaveLength(0)
    expect(gateFailures(pages, { ...gatesOff, floors, floorEpsilon: 0 })).toHaveLength(1)
  })

  test('a covered row is judged by its floor and NOT also by --threshold', () => {
    // Two verdicts on one score is two lines saying the same thing.
    const pages = [row({ slug: 'tall', scheme: 'light', score: 0.5 })]
    const failures = gateFailures(pages, { ...gatesOff, floors, threshold: 95 })
    expect(failures).toHaveLength(1)
    expect(failures[0]?.gate).toBe('floor')
  })

  test('an uncovered row falls back to --threshold', () => {
    const pages = [row({ slug: 'elsewhere', scheme: 'light', score: 0.5 })]
    expect(gateFailures(pages, { ...gatesOff, floors, threshold: 95 })[0]?.gate).toBe('threshold')
    expect(gateFailures(pages, { ...gatesOff, floors })).toHaveLength(0)
  })

  test('an unscored covered row fails its floor rather than passing vacuously', () => {
    const pages = [row({ slug: 'tall', scheme: 'light', score: null, alignment: 'missing-side' })]
    expect(gateFailures(pages, { ...gatesOff, floors })[0]?.gate).toBe('floor')
  })

  test('a floor never raises the bar above the 98 % closing bar', () => {
    // Two captures of one deterministic render score 100 %: without the cap
    // the gate demanded pixel identity, and a closed pair failed the run.
    expect(floored(1, 0.9816)).toHaveLength(0)
    expect(floored(1, 0.98)).toHaveLength(0)
    expect(floored(1, 0.979)[0]?.gate).toBe('floor')
    expect(floored(1, 0.979)[0]?.detail).toBe(
      '97.90% < 98.00% = min(98% closing bar, floor 100.00% - 0.05pp)'
    )
  })

  test('a floor below the closing bar lowers it to floor - epsilon, and no further', () => {
    expect(floorBarOf(0.97, 0.05)).toBeCloseTo(96.95, 10)
    expect(floored(0.97, 0.9696)).toHaveLength(0)
    expect(floored(0.97, 0.969)[0]?.gate).toBe('floor')
  })

  test('every row the uncapped floor passed still passes', () => {
    for (const floor of [0.9, 0.9705, 0.98, 0.9891, 1])
      for (const score of [0.89, 0.9, 0.97, 0.9705, 0.98, 0.99, 1])
        if (score * 100 >= floor * 100 - 0.05)
          expect(score * 100).toBeGreaterThanOrEqual(floorBarOf(floor, 0.05))
  })

  test('the parity verdict and the floor gate share one bar', () => {
    expect(G4_BAR * 100).toBe(G4_CLOSING_BAR)
  })

  test('an exempt row is still judged by no gate, floor included', () => {
    const pages = withExemptions([row({ slug: 'tall', scheme: 'light', score: 0.1 })], {
      exemptMissingDark: false,
      exemptions: { tall: { light: 'D6-6' } },
    })
    expect(gateFailures(pages, { ...gatesOff, floors })).toHaveLength(0)
  })
})
