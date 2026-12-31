/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  INHERITED_EASING_CURVES,
  INHERITED_EASING_NAMES,
  bezierControlPoints,
  easingNameOf,
  isDrawableBezier,
  isEasingLiteral,
  resolvableEasingCurves,
  resolveEasingCurve,
} from './easing-curve'

describe('easing-curve', () => {
  describe('the inherited table', () => {
    test('is derived from the generated scale rather than written out', () => {
      // The FLOOR is what makes every sweep below non-vacuous: a table that had
      // gone empty would make "each curve resolves" true of nothing.
      expect(INHERITED_EASING_NAMES.size).toBeGreaterThan(1)
      expect([...INHERITED_EASING_NAMES]).toContain('enter')
    })

    test('holds a four-argument cubic for every name it publishes', () => {
      for (const [name, value] of Object.entries(INHERITED_EASING_CURVES)) {
        expect(bezierControlPoints(value), `${name} is not a four-argument cubic`).toHaveLength(4)
      }
    })

    test('publishes DISTINCT curves, which is what lets four plots differ', () => {
      const values = Object.values(INHERITED_EASING_CURVES)
      expect(new Set(values).size).toBe(values.length)
    })
  })

  describe('easingNameOf', () => {
    test('strips either custom-property prefix', () => {
      expect(easingNameOf('--sv-ease-enter')).toBe('enter')
      expect(easingNameOf('--ease-enter')).toBe('enter')
    })

    test('leaves a bare name alone, trimming only whitespace', () => {
      expect(easingNameOf('  enter ')).toBe('enter')
    })
  })

  describe('bezierControlPoints', () => {
    test('recovers the four ratios in declaration order', () => {
      expect(bezierControlPoints('cubic-bezier(0.1, 0.2, 0.3, 0.4)')).toEqual([0.1, 0.2, 0.3, 0.4])
    })

    test('answers undefined for anything that is not four finite numbers', () => {
      expect(bezierControlPoints('cubic-bezier(0, 0, 1)')).toBeUndefined()
      expect(bezierControlPoints('cubic-bezier(0, 0, a, 1)')).toBeUndefined()
      expect(bezierControlPoints('ease-in-out')).toBeUndefined()
    })
  })

  describe('isDrawableBezier', () => {
    test('admits a curve that OVERSHOOTS — the platform ships one', () => {
      expect(isDrawableBezier('cubic-bezier(0.3, 0, 0.1, 1.1)')).toBe(true)
    })

    test('refuses an x ordinate outside 0..1, which no browser will run', () => {
      expect(isDrawableBezier('cubic-bezier(1.5, 0, 0.2, 1)')).toBe(false)
      expect(isDrawableBezier('cubic-bezier(0, 0, -0.2, 1)')).toBe(false)
    })
  })

  describe('resolveEasingCurve', () => {
    const declared = { swoop: 'cubic-bezier(0.05, 0.7, 0.1, 1)' }

    test('resolves a NAME through the app table over the inherited one', () => {
      const curves = resolvableEasingCurves({ easings: declared })
      expect(resolveEasingCurve('swoop', curves)).toBe(declared.swoop)
      expect(resolveEasingCurve('enter', curves)).toBe(INHERITED_EASING_CURVES['enter'])
    })

    test('reads the ONE position a curve set is declared at', () => {
      // One argument: the token block has one spelling, and the decode
      // guarantees it.
      const curves = resolvableEasingCurves({ easings: declared })
      expect(resolveEasingCurve('swoop', curves)).toBe(declared.swoop)
      expect(resolvableEasingCurves({ animations: { easing: declared } })['swoop']).toBeUndefined()
    })

    test('lets a declared name SHADOW an inherited one', () => {
      const shadow = 'cubic-bezier(0.9, 0, 0.9, 1)'
      const curves = resolvableEasingCurves({ easings: { enter: shadow } })
      expect(resolveEasingCurve('enter', curves)).toBe(shadow)
    })

    test('returns a LITERAL as itself — it is the curve, not a snapshot of one', () => {
      const curves = resolvableEasingCurves(undefined)
      expect(resolveEasingCurve(' cubic-bezier(0, 0, 1, 1) ', curves)).toBe(
        'cubic-bezier(0, 0, 1, 1)'
      )
      expect(isEasingLiteral('cubic-bezier(0, 0, 1, 1)')).toBe(true)
    })

    test('answers undefined for a name nothing declares, so nothing is drawn', () => {
      expect(resolveEasingCurve('smoooth', resolvableEasingCurves(undefined))).toBeUndefined()
    })

    test('ignores a non-string easing entry rather than resolving to it', () => {
      const curves = resolvableEasingCurves({ easings: { odd: 42 } })
      expect(resolveEasingCurve('odd', curves)).toBeUndefined()
    })
  })
})
