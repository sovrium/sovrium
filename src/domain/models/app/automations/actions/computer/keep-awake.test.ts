/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComputerKeepAwakeActionSchema } from './keep-awake'

describe('ComputerKeepAwakeActionSchema', () => {
  test('should decode a keepAwake step with no props', () => {
    const action = Schema.decodeSync(ComputerKeepAwakeActionSchema)({
      name: 'stayAwake',
      type: 'computer',
      operator: 'keepAwake',
    })
    expect(action.operator).toBe('keepAwake')
    expect(action.props).toBeUndefined()
  })

  test('should decode a keepAwake step with an empty props object', () => {
    const action = Schema.decodeSync(ComputerKeepAwakeActionSchema)({
      name: 'stayAwake',
      type: 'computer',
      operator: 'keepAwake',
      props: {},
    })
    expect(action.props).toEqual({})
  })

  test('should refuse a keepAwake step given a prop', () => {
    expect(() =>
      Schema.decodeUnknownSync(ComputerKeepAwakeActionSchema)({
        name: 'stayAwake',
        type: 'computer',
        operator: 'keepAwake',
        props: { minutes: 30 },
      })
    ).toThrow()
  })
})
