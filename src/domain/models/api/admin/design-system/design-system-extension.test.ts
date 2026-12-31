/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { SOVRIUM_EXTENSION_KEY, narrowStepOf } from './design-system-extension'

const dimension = Schema.Struct({ value: Schema.Finite, unit: Schema.Literals(['px', 'rem']) })
const narrow = narrowStepOf(dimension)

describe('narrowStepOf', () => {
  test('accepts a narrow size, with or without its leading, under the Sovrium key', () => {
    const withLeading = {
      [SOVRIUM_EXTENSION_KEY]: {
        below: { sm: { fontSize: { value: 40, unit: 'px' }, lineHeight: 1.4 } },
      },
    } as const
    const sizeOnly = {
      [SOVRIUM_EXTENSION_KEY]: { below: { sm: { fontSize: { value: 1.5, unit: 'rem' } } } },
    } as const
    expect(Schema.decodeSync(narrow)(withLeading)).toEqual(withLeading)
    expect(Schema.decodeSync(narrow)(sizeOnly)).toEqual(sizeOnly)
  })

  test('refuses a narrow size whose dimension the document cannot carry', () => {
    const bad = {
      [SOVRIUM_EXTENSION_KEY]: { below: { sm: { fontSize: { value: 2, unit: 'em' } } } },
    }
    expect(() => Schema.decodeUnknownSync(narrow)(bad)).toThrow()
  })
})
