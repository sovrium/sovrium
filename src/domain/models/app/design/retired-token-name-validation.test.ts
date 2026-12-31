/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateRetiredTokenNames } from './retired-token-name-validation'

const page = (...components: readonly unknown[]) => [{ name: 'kit', path: '/kit', components }]

describe('validateRetiredTokenNames', () => {
  test('refuses a retired swatch token, naming the shadcn replacement', () => {
    const error = validateRetiredTokenNames(page({ type: 'swatch', token: '--sv-bg' }))
    expect(error).toContain('--sv-bg')
    expect(error).toContain('--background')
  })

  test('reaches contrastAgainst and both contrast-badge operands', () => {
    expect(
      validateRetiredTokenNames(
        page({ type: 'swatch', token: '--primary', contrastAgainst: '--sv-bg-raised' })
      )
    ).toContain('--card')
    expect(
      validateRetiredTokenNames(
        page({ type: 'badge', variant: 'contrast', foreground: '--sv-fg', background: '#fff' })
      )
    ).toContain('--foreground')
    expect(
      validateRetiredTokenNames(
        page({ type: 'badge', variant: 'contrast', foreground: '#000', background: '--sv-chart-3' })
      )
    ).toContain('--chart-3')
  })

  test('finds a retired name nested inside a container', () => {
    const nested = page({
      type: 'container',
      children: [{ type: 'swatch', token: '--sv-error-solid' }],
    })
    expect(validateRetiredTokenNames(nested)).toContain('--destructive')
  })

  test('accepts shadcn names, ramp steps, literals and extension tokens', () => {
    expect(
      validateRetiredTokenNames(
        page(
          { type: 'swatch', token: '--primary', contrastAgainst: '--background' },
          { type: 'swatch', token: 'brand-500' },
          { type: 'swatch', token: '--sv-primary-hover' },
          { type: 'swatch', token: '--sv-border-strong' },
          { type: 'badge', variant: 'contrast', foreground: '--foreground', background: '#ffffff' }
        )
      )
    ).toBeUndefined()
  })

  test('reads only the colour variant and only a contrast badge', () => {
    expect(
      validateRetiredTokenNames(
        page(
          { type: 'swatch', variant: 'curve', token: '--sv-bg' },
          { type: 'badge', foreground: '--sv-fg', background: '--sv-bg' }
        )
      )
    ).toBeUndefined()
  })
})
