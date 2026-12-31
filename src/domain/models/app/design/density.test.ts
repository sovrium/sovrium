/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DENSITY_FLOORS, DENSITY_STEPS, DensitySchema } from './density'

const decode = Schema.decodeUnknownSync(DensitySchema, { onExcessProperty: 'error' })

/** A complete ladder, tightest first. Reused by most cases below. */
const STEPS = {
  compact: { rowY: '5px', controlH: '36px', buttonH: '28px', gap: '7px', text: '11px' },
  cozy: { rowY: '8px', controlH: '40px', buttonH: '32px', gap: '10px', text: '0.8125rem' },
  roomy: { rowY: '12px', controlH: '44px', buttonH: '36px', gap: '14px', text: '0.875rem' },
} as const

describe('DensitySchema', () => {
  test('round-trips a full ladder with a per-zone assignment', () => {
    // GIVEN: three steps and an assignment naming two zones
    const density = { steps: STEPS, byZone: { product: 'compact', marketing: 'roomy' } } as const

    // WHEN / THEN: decoded unchanged
    expect(decode(density)).toEqual(density)
  })

  test('accepts a ladder with no `byZone` assignment', () => {
    // GIVEN: an app declaring what its steps ARE and assigning none
    // WHEN / THEN: accepted — the export publishes them and a recipe can
    // reference the emitted tokens directly
    expect(decode({ steps: STEPS })).toEqual({ steps: STEPS })
  })

  test('accepts a `default` step naming one of the three steps', () => {
    // GIVEN: a ladder and a default step
    const density = { steps: STEPS, default: 'cozy' } as const

    // WHEN / THEN: decoded unchanged
    expect(decode(density)).toEqual(density)
  })

  test('refuses a `default` step that is not on the ladder', () => {
    // GIVEN: a near-miss spelling of `cozy`
    // WHEN / THEN: refused at decode rather than silently falling back
    expect(() => decode({ steps: STEPS, default: 'cosy' })).toThrow()
  })

  test('accepts both control-sizing values, and adds no key when undeclared', () => {
    // GIVEN: a ladder opting in, one restating the default, and one silent
    // WHEN / THEN: all three decode unchanged; the silent one gains no key,
    // which is what keeps an app that never asked rendering as before
    expect(decode({ steps: STEPS, controls: 'scaled' })).toEqual({
      steps: STEPS,
      controls: 'scaled',
    })
    expect(decode({ steps: STEPS, controls: 'fixed' })).toEqual({ steps: STEPS, controls: 'fixed' })
    expect(decode({ steps: STEPS })).not.toHaveProperty('controls')
  })

  test('refuses a control-sizing value that is not one of the two', () => {
    // GIVEN: a near-miss spelling, and a boolean an author could plausibly write
    // WHEN / THEN: refused at decode rather than silently read as `fixed`
    expect(() => decode({ steps: STEPS, controls: 'scale' })).toThrow()
    expect(() => decode({ steps: STEPS, controls: true })).toThrow()
  })

  test('requires `steps` — a density with no ladder declares nothing', () => {
    // GIVEN: a density carrying only an assignment
    // WHEN / THEN: refused, naming the missing key
    expect(() => decode({ byZone: { product: 'compact' } })).toThrow(/steps/)
  })

  test('requires all five dimensions of a step', () => {
    // GIVEN: a `compact` step declaring only its row padding
    const partial = { ...STEPS, compact: { rowY: '5px' } }

    // WHEN / THEN: refused. A half-declared step would silently inherit the
    // other four from whichever step happened to be active, which is the
    // incoherence naming a step is meant to prevent.
    expect(() => decode({ steps: partial })).toThrow(/controlH|buttonH|gap|text/)
  })

  test('requires the small-button height even when the field height is present', () => {
    // GIVEN: a step declaring every dimension EXCEPT `buttonH`
    const { buttonH: _dropped, ...withoutButtonH } = STEPS.compact
    const partial = { ...STEPS, compact: withoutButtonH }

    // WHEN / THEN: refused BY NAME. This is the case the split exists for: a
    // step carrying a field height and no button height would draw its
    // toolbar buttons at whichever step was previously active, and the
    // mismatch would be invisible until someone measured a rendered button.
    expect(() => decode({ steps: partial })).toThrow(/buttonH/)
  })

  test('keeps the field and the button as independently movable numbers', () => {
    // GIVEN: a ladder whose button height is raised on one step alone
    const taller = { ...STEPS, compact: { ...STEPS.compact, buttonH: '32px' } }

    // WHEN / THEN: accepted, and the field height is untouched: the two are
    // separate numbers.
    const decoded = decode({ steps: taller })
    expect(decoded.steps.compact.buttonH).toBe('32px')
    expect(decoded.steps.compact.controlH).toBe('36px')
  })

  test('names a mistyped step rather than dropping it', () => {
    // GIVEN: the British spelling of `cozy`
    const typo = { ...STEPS, cosy: STEPS.cozy }

    // WHEN / THEN: refused BY NAME. This is the closed-Struct payoff: a
    // `Schema.Record` would have silently deleted the entry and reported the
    // config valid.
    expect(() => decode({ steps: typo })).toThrow(/cosy/)
  })

  test('refuses a dimension carrying a unit DTCG cannot express', () => {
    // GIVEN: a percentage and a fluid value, neither of which is a fixed step
    const percentage = { ...STEPS, compact: { ...STEPS.compact, rowY: '5%' } }
    const fluid = { ...STEPS, compact: { ...STEPS.compact, text: 'clamp(11px, 1vw, 13px)' } }

    // WHEN / THEN: both refused, and the message says what a step must be
    expect(() => decode({ steps: percentage })).toThrow(/`px` or `rem`/)
    expect(() => decode({ steps: fluid })).toThrow(/`px` or `rem`/)
  })

  test('refuses a `byZone` value naming a step that does not exist', () => {
    // GIVEN: a zone assigned to `dense`, which is not a declared step
    // WHEN / THEN: refused. The VALUE side of a `Schema.Record` does throw,
    // even though the KEY side silently drops — which is why the step name is
    // the value here and the zone name is the key.
    expect(() => decode({ steps: STEPS, byZone: { product: 'dense' } })).toThrow()
  })

  test('accepts an unresolvable `byZone` KEY at this level, deferring to design-validation', () => {
    // GIVEN: a zone name this schema cannot check — the declared zones live in
    // a sibling key it cannot see
    const density = { steps: STEPS, byZone: { nowhere: 'compact' } } as const

    // WHEN / THEN: accepted HERE and refused by the cross-key rule in
    // `design-validation.ts`. Pinned so the split is deliberate: a key schema
    // would silently DELETE the entry, which is strictly worse than deferring.
    expect(decode(density)).toEqual(density)
  })
})

describe('DensitySchema — floors are a publication echo', () => {
  test('accepts the floors declared at their fixed values', () => {
    // GIVEN: an author restating the guarantee in their config
    const density = { steps: STEPS, floors: { controlH: 24, hit: 44 } } as const

    // WHEN / THEN: accepted, and identical to omitting them
    expect(decode(density)).toEqual(density)
    expect(decode({ steps: STEPS })).toEqual({ steps: STEPS })
  })

  test('refuses a LOWERED floor — the guarantee is inexpressible to break', () => {
    // GIVEN: an author trying to tune the accessibility floor down
    // WHEN / THEN: refused. This is the whole reason the members are pinned
    // literals rather than numbers: a lowerable floor is not a floor.
    expect(() => decode({ steps: STEPS, floors: { controlH: 20 } })).toThrow()
    expect(() => decode({ steps: STEPS, floors: { hit: 32 } })).toThrow()
  })

  test('refuses a RAISED floor too', () => {
    // GIVEN: a value above the constant
    // WHEN / THEN: also refused. The field restates one constant; it is not a
    // half-open range, because a raised "floor" is a step decision that
    // belongs in `steps`, where it is visible per step.
    expect(() => decode({ steps: STEPS, floors: { controlH: 48 } })).toThrow()
  })

  test('DENSITY_FLOORS carries the values every consumer actually reads', () => {
    // GIVEN: the exported constant
    // WHEN / THEN: it is the source of truth — `design.density.floors` is read
    // by nothing, so a renderer reaching for a floor reaches for this.
    expect(DENSITY_FLOORS).toEqual({ controlH: 24, hit: 44 })
  })
})

describe('DENSITY_STEPS', () => {
  test('lists the steps tightest-first, derived from the schema', () => {
    // GIVEN: the exported order
    // WHEN / THEN: it is the canonical ladder order, and being derived from
    // `DensityStepsSchema.fields` it cannot drift from the Struct
    expect(DENSITY_STEPS).toEqual(['compact', 'cozy', 'roomy'])
  })
})
