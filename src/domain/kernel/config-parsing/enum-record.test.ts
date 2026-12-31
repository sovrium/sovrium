/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { enumKeyedRecord } from './enum-record'

const GRADES = ['A', 'B', 'C'] as const
const Histogram = enumKeyedRecord(GRADES, Schema.Int)

const accepts = (value: unknown): boolean =>
  Result.isSuccess(Schema.decodeUnknownResult(Histogram)(value))

describe('enumKeyedRecord', () => {
  test('keys are OPTIONAL — a partial map decodes', () => {
    // The half `Schema.Record(Schema.Literals([...]), value)` gets wrong: it
    // makes every key required, so a histogram reporting one bucket stops
    // decoding.
    expect(accepts({ A: 3 })).toBe(true)
    expect(accepts({})).toBe(true)
    expect(accepts({ A: 1, B: 2, C: 3 })).toBe(true)
  })

  test('the key set is CLOSED — an unknown key is rejected, not stripped', () => {
    // The half a `Schema.Struct` of `optionalKey` fields gets wrong: it strips
    // the unknown key, and strips it BEFORE any check runs, so a filter cannot
    // see it either. An open record does not strip, which is why this shape is
    // built on one.
    expect(accepts({ Z: 1 })).toBe(false)
    expect(accepts({ A: 1, Z: 2 })).toBe(false)
  })

  test('the value schema still applies', () => {
    expect(accepts({ A: 1.5 })).toBe(false)
    expect(accepts({ A: 'one' })).toBe(false)
  })

  test('the key constraint is invisible to JSON Schema', () => {
    // A regex or literal-union key would emit `pattern`/`properties` and change
    // the published document. A filter carries no keyword, so the emitted schema
    // stays an open map: no `propertyNames`, no `properties`, no `required`.
    // The only bounds are the VALUE schema's own — since effect 4.0.4
    // `Schema.Int` publishes the safe-integer range — and say nothing of keys.
    expect(Schema.toJsonSchemaDocument(Histogram).schema).toEqual({
      type: 'object',
      additionalProperties: {
        type: 'integer',
        minimum: Number.MIN_SAFE_INTEGER,
        maximum: Number.MAX_SAFE_INTEGER,
      },
    })
  })

  test('the rejection message names the accepted keys', () => {
    // `decodeResult`, not `decodeUnknownResult`: the Encoded type of an
    // enum-keyed record is an OPEN `Record<string, number>`, so `{ Z: 1 }`
    // type-checks. That is precisely why the key set needs a runtime check.
    const failure = Schema.decodeResult(Histogram)({ Z: 1 })

    expect(Result.isFailure(failure) && failure.failure.message).toContain('A, B, C')
  })
})
