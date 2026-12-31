/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { KPIThresholdSchema } from '.'

describe('KPIThresholdSchema', () => {
  const decode = Schema.decodeUnknownSync(KPIThresholdSchema)

  test('accepts valid threshold', () => {
    const result = decode({ value: 10, color: 'yellow' })
    expect(result.value).toBe(10)
    expect(result.color).toBe('yellow')
  })

  test('rejects missing value', () => {
    expect(() => decode({ color: 'red' })).toThrow()
  })

  test('rejects missing color', () => {
    expect(() => decode({ value: 5 })).toThrow()
  })

  test('accepts each of the five colours the card can actually draw', () => {
    // The population, not a sample: the card maps the name through a five-entry
    // table and any miss falls back to the default foreground, so a colour
    // admitted here but absent there is a declaration that draws nothing. `as
    // const` so each name keeps its literal type: the decoded `color` is the
    // five-member union, and a widened `string[]` here would not typecheck
    // against it.
    for (const color of ['red', 'green', 'yellow', 'blue', 'gray'] as const) {
      expect(decode({ value: 1, color }).color, `'${color}' is refused`).toBe(color)
    }
  })

  test('refuses a colour it cannot draw, rather than accepting it and drawing grey', () => {
    // Shapes a bare `Schema.String` would admit: a hex, which the card does
    // not support, and a CSS colour name that is not in the table. Each would
    // validate and then draw the default foreground -- an operator's
    // declaration silently doing nothing.
    for (const color of ['#ff0000', 'chartreuse', 'RED', '']) {
      expect(() => decode({ value: 1, color }), `'${color}' is accepted`).toThrow()
    }
  })
})
