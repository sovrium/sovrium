/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { DesignElevationSchema } from './elevation'

const decode = (input: unknown): unknown =>
  Schema.decodeUnknownSync(DesignElevationSchema)(input, { onExcessProperty: 'error' })

describe('DesignElevationSchema', () => {
  test('round-trips a full set of levels', () => {
    const levels = {
      none: 'none',
      sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)',
      lg: '0 10px 15px -3px rgb(0 0 0 / 0.1)',
      inner: 'inset 0 2px 4px 0 rgb(0 0 0 / 0.05)',
    }

    expect(decode(levels)).toEqual(levels)
  })

  test('a level may be a ring, an inset, or several layered shadows', () => {
    // The value stays a raw `box-shadow` string for exactly this reason:
    // constraining it to a generated shadow would be a different key with a
    // different job.
    for (const value of [
      'none',
      '0 1px 2px 0 rgb(0 0 0 / 0.05)',
      'inset 0 2px 4px 0 rgb(0 0 0 / 0.05)',
      '0 0 0 1px var(--border), 0 4px 6px -1px rgb(0 0 0 / 0.1)',
    ]) {
      expect(decode({ md: value })).toEqual({ md: value })
    }
  })

  test('NAMES a malformed level rather than dropping it', () => {
    // A checked KEY schema answers `{ Card: 'none' }` with `{}` — no error, no
    // shadow. See `guardedKeyRecord` for why wrapping such a record in a check
    // cannot fix it.
    expect(() => decode({ Card: 'none' })).toThrow(/Card/)
  })
})
