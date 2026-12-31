/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SELECT_EMPTY_OPTION_VALUE, withEmptyOption } from './select-empty-option'

describe('withEmptyOption', () => {
  const options = [
    { label: 'Failed', value: 'failed' },
    { label: 'Succeeded', value: 'succeeded' },
  ]

  test('returns the options untouched when no emptyOption is declared', () => {
    expect(withEmptyOption(options, undefined)).toBe(options)
  })

  test('prepends the unset choice, submitting the empty string', () => {
    expect(withEmptyOption(options, { label: 'All statuses' })).toEqual([
      { label: 'All statuses', value: SELECT_EMPTY_OPTION_VALUE },
      ...options,
    ])
  })

  test('the unset choice is FIRST, so document order selects it by default', () => {
    const result = withEmptyOption(options, { label: 'All statuses' }) as readonly {
      value: string
    }[]
    expect(result[0]?.value).toBe('')
  })

  test('yields the single unset row when the option source resolved nothing', () => {
    expect(withEmptyOption(undefined, { label: 'All statuses' })).toEqual([
      { label: 'All statuses', value: '' },
    ])
  })

  test('resolves the label through the supplied localizer', () => {
    const result = withEmptyOption(options, { label: '$t:admin.all' }, (label) =>
      label === '$t:admin.all' ? 'Toutes' : label
    ) as readonly { label: string }[]
    expect(result[0]?.label).toBe('Toutes')
  })

  test('ignores a declaration that is not the { label: string } shape', () => {
    expect(withEmptyOption(options, {})).toBe(options)
    expect(withEmptyOption(options, { label: '' })).toBe(options)
    expect(withEmptyOption(options, 'All')).toBe(options)
    expect(withEmptyOption(options, null)).toBe(options)
  })
})
