/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { validateIconButtons } from './button-size-validation'

const page = (component: unknown) => ({
  pages: [{ name: 'p', path: '/', components: [component] }],
})

describe('validateIconButtons', () => {
  test('an icon-size button with an icon and a label passes; a text size needs neither', () => {
    expect(
      validateIconButtons(page({ type: 'button', size: 'icon', icon: 'printer', label: 'Print' }))
    ).toEqual([])
    expect(validateIconButtons(page({ type: 'button', size: 'sm', label: 'Save' }))).toEqual([])
  })

  test('a missing icon and a missing label are each refused by name', () => {
    const [noIcon] = validateIconButtons(page({ type: 'button', size: 'icon', label: 'Print' }))
    expect(noIcon).toContain('`icon`')
    const [noLabel] = validateIconButtons(
      page({ type: 'button', size: 'icon-sm', icon: 'printer' })
    )
    expect(noLabel).toContain('`label`')
  })

  test('an aria-label in props names the button too', () => {
    expect(
      validateIconButtons(
        page({ type: 'button', size: 'icon-lg', icon: 'x', props: { 'aria-label': 'Close' } })
      )
    ).toEqual([])
  })
})
