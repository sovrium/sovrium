/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { AppSchema } from '@/domain/models/app'
import { buildSourceCSS } from './source-css'
import { generateNarrowTypeScale } from './theme/theme-generators'

const appWithSteps = (steps: unknown) =>
  Schema.decodeUnknownSync(AppSchema)({ name: 'storefront', design: { typeScale: { steps } } })

const WIDE = { size: '56px', lineHeight: 1.25 } as const
const NARROW = { sm: { size: '40px', lineHeight: 1.4 } } as const

describe('buildSourceCSS and a narrow type-scale step', () => {
  test('the narrow block is the only difference a `below` makes to the stylesheet', () => {
    const plain = buildSourceCSS(appWithSteps({ display: WIDE, h1: { size: '44px' } }))
    const narrowApp = appWithSteps({ display: { ...WIDE, below: NARROW }, h1: { size: '44px' } })
    const narrow = buildSourceCSS(narrowApp)
    const block = generateNarrowTypeScale(narrowApp.design?.typeScale?.steps)

    expect(block).not.toBe('')
    expect(narrow).toContain(block)
    expect(narrow.replace(`\n\n${block}`, '')).toBe(plain)
  })

  test('an app with no `below` anywhere carries no narrow media query', () => {
    const css = buildSourceCSS(appWithSteps({ display: WIDE, body: { size: '17px' } }))
    expect(css).not.toContain('@media (width < 40rem)')
  })
})
