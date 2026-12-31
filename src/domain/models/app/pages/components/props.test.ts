/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { ComponentPropsSchema, ComponentPropValueSchema } from './props'

describe('ComponentPropsSchema (section-local re-export)', () => {
  const decode = Schema.decodeUnknownSync(ComponentPropsSchema)

  test('decodes camelCase, data-* and aria-* keys with variable references', () => {
    const props = {
      className: 'text-$color',
      maxWidth: 'max-w-$width',
      'data-testid': 'hero',
      'aria-label': 'Close',
      count: 3,
    }
    expect(decode(props)).toEqual(props)
  })

  test('refuses a props value that is not an object', () => {
    expect(() => decode('text-red-500')).toThrow()
  })
})

describe('ComponentPropValueSchema (section-local re-export)', () => {
  const decode = Schema.decodeUnknownSync(ComponentPropValueSchema)

  test('decodes every value shape a prop may carry', () => {
    expect(decode('$size')).toBe('$size')
    expect(decode(10)).toBe(10)
    expect(decode(false)).toBe(false)
    expect(decode({ nested: 1 })).toEqual({ nested: 1 })
    expect(decode(['a', 1])).toEqual(['a', 1])
  })

  test('refuses null and a non-finite number', () => {
    expect(() => decode(null)).toThrow()
    expect(() => decode(Number.POSITIVE_INFINITY)).toThrow()
  })
})
