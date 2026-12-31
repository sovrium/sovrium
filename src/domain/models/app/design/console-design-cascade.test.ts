/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  consoleDesignProjection,
  designCascadeKey,
  NON_CASCADING_DESIGN_KEYS,
  withOperatorDesignCascade,
} from './console-design-cascade'
import type { App } from '@/domain/models/app'

/** The console preset as it ships: one zone, no tokens of its own. */
const preset = {
  name: 'sovrium-admin-dashboard',
  design: { zones: [{ pattern: '/*', zone: 'console' }] },
  pages: [],
} as unknown as App

const operator = (design: Record<string, unknown>): App =>
  ({ name: 'operator-app', design, pages: [] }) as unknown as App

describe('NON_CASCADING_DESIGN_KEYS', () => {
  test('withholds the route map and the operator marks and words, and nothing else', () => {
    // Each omission is a decision with a reason in the module docstring; this
    // pins the SET so withholding a key is a deliberate edit.
    expect([...NON_CASCADING_DESIGN_KEYS]).toEqual([
      'zones',
      'logo',
      'voice',
      'principles',
      'imagery',
    ])
  })
})

describe('consoleDesignProjection', () => {
  test('hands the console every size family whole, beside the colours', () => {
    const design = {
      colors: { primary: '#ff00ff' },
      spacing: { gutter: '3.5rem' },
      density: { controls: 'scaled', steps: {} },
      typeScale: { families: { body: { family: 'Acme Sans' } }, steps: { body: { size: '11px' } } },
      components: {
        button: { replace: true, parts: { root: 'operator-button h-6 px-1 text-xs' } },
      },
    }
    const projected = consoleDesignProjection(
      design as unknown as Parameters<typeof consoleDesignProjection>[0]
    )
    expect(projected as unknown).toEqual(design)
  })

  test('withholds the non-cascading keys', () => {
    const projected = consoleDesignProjection({
      zones: [{ pattern: '/pricing', zone: 'marketing' }],
      logo: { src: '/operator.svg', alt: 'Operator' },
      radius: { md: '0.25rem' },
    } as unknown as Parameters<typeof consoleDesignProjection>[0])
    expect(projected as unknown).toEqual({ radius: { md: '0.25rem' } })
  })

  test('is empty for no design', () => {
    expect(consoleDesignProjection(undefined)).toEqual({})
  })
})

describe('withOperatorDesignCascade', () => {
  test('returns the preset UNCHANGED when the operator declares no design', () => {
    // Reference identity, not an optimisation: it is what keeps an undesigned
    // instance's console stylesheet and `immutable` URL byte-identical to those
    // built with no cascade.
    expect(withOperatorDesignCascade(preset, operator({}))).toBe(preset)
    expect(withOperatorDesignCascade(preset, { name: 'bare' } as unknown as App)).toBe(preset)
  })

  test('returns the preset unchanged when the operator declares ONLY non-cascading keys', () => {
    const withZonesAndLogo = operator({
      zones: [{ pattern: '/pricing', zone: 'marketing' }],
      logo: { src: '/operator.svg', alt: 'Operator' },
    })
    expect(withOperatorDesignCascade(preset, withZonesAndLogo)).toBe(preset)
  })

  test('takes a cascading key WHOLE, into the one position there is', () => {
    const themed = operator({ design: { colors: { primary: '#ff00ff' } } })
    const result = withOperatorDesignCascade(preset, themed)

    // The token block has one position, so one assertion — and no way for
    // the two halves of the pipeline to read different ones.
    expect(result.design?.colors as unknown).toBe(themed.design?.colors)
  })

  test('preserves the console own zone map rather than importing the operator one', () => {
    // The operator's patterns name the OPERATOR's routes; against console paths
    // they match nothing, so importing them would leave every console page
    // zone-less and silently break `density.perZone`.
    const result = withOperatorDesignCascade(
      preset,
      operator({
        zones: [{ pattern: '/pricing', zone: 'marketing' }],
        design: { colors: { primary: '#ff00ff' } },
      })
    )
    expect(result.design?.zones as unknown).toBe(preset.design?.zones)
  })

  test('cascades a palette declared at the one position there is', () => {
    const app = {
      name: 'palette-only',
      design: { colors: { background: '#ff0000' } },
      pages: [],
    } as unknown as App
    const result = withOperatorDesignCascade(preset, app)
    expect(result.design?.colors as unknown).toBe(app.design?.colors)
  })

  test('carries the operator size families onto the console, which declares none', () => {
    const sizes = {
      spacing: { gutter: '3.5rem' },
      density: { controls: 'scaled' },
      typeScale: { steps: { body: { size: '11px' } } },
      components: { button: { parts: { root: 'operator-button h-6' } } },
    }
    const result = withOperatorDesignCascade(preset, operator(sizes))
    expect(result.design as unknown).toEqual({ ...preset.design, ...sizes })
  })

  test('does not carry an undeclared key across as an explicit undefined', () => {
    // A spread of `{ density: operator.design?.density }` would write the key
    // with an `undefined` value, which the cache key segments, and so the
    // pre-compiled stamp, read as PRESENT.
    const result = withOperatorDesignCascade(preset, operator({ design: { colors: {} } }))
    expect('density' in (result.design ?? {})).toBe(false)
    expect('components' in (result.design ?? {})).toBe(false)
  })
})

describe('designCascadeKey', () => {
  test('is empty when nothing cascades — the byte-identity guarantee', () => {
    expect(designCascadeKey(preset)).toBe('')
    expect(designCascadeKey(undefined)).toBe('')
  })

  test('changes when a colour changes, and when the operator spacing does', () => {
    // Under-keying serves one operator's `immutable`-cached console stylesheet
    // for another's document: the sizes reach the console, so they key it.
    const base = { colors: { primary: '#ff00ff' }, spacing: { gutter: '1rem' } }
    const a = withOperatorDesignCascade(preset, operator(base))
    const recoloured = withOperatorDesignCascade(
      preset,
      operator({ ...base, colors: { primary: '#00ff00' } })
    )
    const respaced = withOperatorDesignCascade(
      preset,
      operator({ ...base, spacing: { gutter: '3.5rem' } })
    )
    expect(designCascadeKey(a)).not.toBe(designCascadeKey(recoloured))
    expect(designCascadeKey(a)).not.toBe(designCascadeKey(respaced))
  })

  test('varies with a family that reaches no CSS emitter today', () => {
    // Over-keying by design: `ramps` moves no byte yet, and keying on it is
    // what stops this function rotting the day it gains a generator.
    const withRamps = withOperatorDesignCascade(
      preset,
      operator({ ramps: { slate: { 500: '#888' } } })
    )
    expect(designCascadeKey(withRamps)).not.toBe('')
  })

  test('ignores a non-cascading key entirely', () => {
    const result = withOperatorDesignCascade(
      preset,
      operator({ colors: { primary: '#ff00ff' }, zones: [{ pattern: '/x', zone: 'marketing' }] })
    )
    const key = designCascadeKey(result)
    expect(key).not.toContain('zones')
    expect(key).toContain('colors')
  })
})
