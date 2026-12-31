/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerSearchActionSchema } from './search'

const decode = Schema.decodeUnknownSync(ComputerSearchActionSchema)

const step = (props: Record<string, unknown>) => ({
  name: 'findStatement',
  type: 'computer',
  operator: 'search',
  props,
})

describe('ComputerSearchActionSchema', () => {
  test('should decode a search step with a templated query and file types', () => {
    const action = decode(
      step({ folder: 'bank', query: 'statement {{trigger.data.month}}', fileTypes: ['pdf', 'csv'] })
    )
    expect(action.props.fileTypes).toEqual(['pdf', 'csv'])
  })

  test('should refuse a templated folder: a folder is a name, never run data', () => {
    expect(() => decode(step({ folder: '{{trigger.data.folder}}', query: 'statement' }))).toThrow(
      'is refused'
    )
  })

  test('should refuse an empty query and a file type with its dot', () => {
    expect(() => decode(step({ folder: 'bank', query: '' }))).toThrow()
    expect(() => decode(step({ folder: 'bank', query: 'statement', fileTypes: ['.pdf'] }))).toThrow(
      'is refused'
    )
  })
})
