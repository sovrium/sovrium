/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DesignRadiusSchema } from './radius'

const decode = (input: unknown): unknown =>
  Schema.decodeUnknownSync(DesignRadiusSchema)(input, { onExcessProperty: 'error' })

describe('DesignRadiusSchema', () => {
  test('round-trips the whole scale', () => {
    const scale = { none: '0', sm: '0.125rem', base: '0.25rem', '2xl': '1rem', full: '9999px' }

    expect(decode(scale)).toEqual(scale)
  })

  test('REFUSES the retired `DEFAULT` key by name, pointing at `base`', () => {
    // `DEFAULT` is refused, because it would emit the bare `--radius` variable,
    // which nothing reads. The refusal has to name the REPLACEMENT, not just
    // the offence: the generic key-grammar hint would say `DEFAULT` is not
    // kebab-case and leave the author to work out which step to use instead.
    expect(() => decode({ DEFAULT: '0.5rem', full: '9999px' })).toThrow(/DEFAULT/)
    expect(() => decode({ DEFAULT: '0.5rem', full: '9999px' })).toThrow(/base/)
  })

  test('keeps the value grammar wide — `50%` and `min()` are real radii', () => {
    // Tightening the value to the ladder's `px|rem` grammar would refuse two of
    // these three, and each is a value an author writes.
    for (const value of ['0', '0.5rem', '9999px', '50%', 'min(1rem, 5%)']) {
      expect(decode({ md: value })).toEqual({ md: value })
    }
  })

  test('NAMES a malformed key rather than dropping it', () => {
    // Effect DROPS an entry whose key fails a key schema, with no error under
    // any option — the author is told the config is valid and the radius is
    // simply gone. This record asserts the grammar at the RECORD level, where
    // the key survives to be named.
    expect(() => decode({ Rounded: '1rem' })).toThrow(/Rounded/)
  })
})
