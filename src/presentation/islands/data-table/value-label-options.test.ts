/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withValueLabelOptions } from './value-label-options'

describe('withValueLabelOptions', () => {
  const options = {
    selectOptions: [
      { value: 'draft', label: 'Brouillon', color: '#C9CED7' },
      { value: 'published', label: 'Publié', color: '#92AA58' },
    ],
  }

  test('relabels a mapped option and keeps its colour', () => {
    const relabelled = withValueLabelOptions(options, { draft: 'À relire' })
    expect(relabelled?.selectOptions).toEqual([
      { value: 'draft', label: 'À relire', color: '#C9CED7' },
      { value: 'published', label: 'Publié', color: '#92AA58' },
    ])
  })

  test('adds a mapped value no option declares, without a colour', () => {
    const relabelled = withValueLabelOptions({ selectOptions: ['a'] }, { b: 'Bee' })
    expect(relabelled?.selectOptions).toEqual(['a', { value: 'b', label: 'Bee' }])
  })

  test('is undefined without a map or without options', () => {
    expect(withValueLabelOptions(options, undefined)).toBeUndefined()
    expect(withValueLabelOptions({}, { draft: 'À relire' })).toBeUndefined()
  })
})
