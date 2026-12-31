/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { responsiveFields } from './responsive'

describe('responsiveFields', () => {
  test('decodes responsive and refuses an invalid responsive', () => {
    const decode = Schema.decodeUnknownSync(Schema.Struct(responsiveFields))
    expect(decode({ responsive: { md: { props: { className: 'h-96' } } } })).toEqual({
      responsive: { md: { props: { className: 'h-96' } } },
    })
    expect(() => decode({ responsive: { md: 'tall' } })).toThrow('at ["responsive"]["md"]')
  })

  test('contains responsive field key', () => {
    expect(responsiveFields).toHaveProperty('responsive')
  })
})
