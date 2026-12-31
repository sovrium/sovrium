/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { AdminConfigSchema } from '.'

const decode = (value: unknown): Result.Result<unknown, unknown> =>
  Schema.decodeUnknownResult(AdminConfigSchema, { onExcessProperty: 'error' })(value)

const accepts = (value: unknown): boolean => Result.isSuccess(decode(value))

describe('AdminConfigSchema', () => {
  test('accepts false — the console served nowhere', () => {
    expect(accepts(false)).toBe(true)
  })

  test('accepts true — the console served at /_admin', () => {
    // `true` is the spelling of the DEFAULT, so it has to be accepted: an
    // operator who writes the key explicitly must not be told their config is
    // invalid for agreeing with the default.
    expect(accepts(true)).toBe(true)
  })

  test('rejects an object — placement is not configurable', () => {
    // The key carries ONE decision. An object form would be a field on a config
    // that holds nothing else, and would read as though it configured the
    // console's contents — which nothing may. The positive controls above are
    // what make these refusals discriminating: a schema rejecting everything
    // would satisfy them on its own.
    expect(accepts({})).toBe(false)
    expect(accepts({ enabled: true })).toBe(false)
    expect(accepts({ mounts: [{ path: '/ops' }] })).toBe(false)
  })

  test('rejects a path string — the base is fixed at /_admin', () => {
    expect(accepts('/ops')).toBe(false)
    expect(accepts('/_admin')).toBe(false)
  })

  test('rejects the other falsy spellings of "off"', () => {
    // `admin: 0` and `admin: null` both read as "off" to a human and neither is
    // this key's language. Accepting one would give the state two spellings.
    expect(accepts(0)).toBe(false)
    expect(accepts(null)).toBe(false)
    expect(accepts('false')).toBe(false)
  })
})
