/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { preprocessed } from './preprocess'

/** Lift a flat body into the canonical `{ fields: … }` envelope. */
const wrap = (input: unknown): unknown =>
  input !== null && typeof input === 'object' && !Array.isArray(input) && !('fields' in input)
    ? { fields: { ...(input as Record<string, unknown>) } }
    : input

const Canonical = Schema.Struct({ fields: Schema.Record(Schema.String, Schema.Unknown) })
const Effectful = preprocessed(wrap, Canonical)

describe('preprocessed', () => {
  // `{}` is the row that matters: it carries no `fields` key, so it takes the
  // FLAT branch and wraps to `{ fields: {} }`. An empty body is a valid create,
  // not a rejected one.
  test.each([
    [{ fields: { a: 1 } }, { fields: { a: 1 } }],
    [{ a: 1 }, { fields: { a: 1 } }],
    [{}, { fields: {} }],
  ] as const)('%p -> %p', (input, expected) => {
    const actual = Schema.decodeResult(Effectful)(input)

    expect(Result.isSuccess(actual)).toBe(true)
    expect(Result.isSuccess(actual) && actual.success).toEqual(expected as never)
  })
})

describe('the documented shape', () => {
  test('the document describes the CANONICAL body, not the alternatives', () => {
    // The flat spelling is a compatibility affordance, not a published
    // contract.
    expect(Schema.toJsonSchemaDocument(Schema.toType(Effectful)).schema).toEqual(
      Schema.toJsonSchemaDocument(Canonical).schema
    )
  })

  test('the shape stays OPEN — these bodies carry an arbitrary field map', () => {
    const emitted = Schema.toJsonSchemaDocument(Schema.toType(Effectful)).schema as {
      properties: { fields: Record<string, unknown> }
    }

    expect(emitted.properties.fields['additionalProperties']).toBeUndefined()
  })
})
