/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Result, Schema } from 'effect'
import { DOCUMENT_INPUT_MARKER, transformed } from './transform'

/** A non-empty string or a number, read as a string. */
const RecordId = transformed(
  Schema.Union([Schema.String.pipe(Schema.check(Schema.isMinLength(1))), Schema.Finite]),
  Schema.String,
  (value) => String(value)
)

describe('transformed', () => {
  // The empty string is the interesting row: it fails the union rather than
  // transforming to `''`, which keeps a blank path segment from resolving to a
  // record.
  test.each([
    ['abc', true, 'abc'],
    [42, true, '42'],
    [0, true, '0'],
    ['', false, undefined],
  ] as readonly (readonly [string | number, boolean, string | undefined])[])(
    '%p -> success=%p value=%p',
    (input, success, value) => {
      const actual = Schema.decodeResult(RecordId)(input)

      expect(Result.isSuccess(actual)).toBe(success)
      if (Result.isSuccess(actual)) expect(actual.success).toBe(value as string)
    }
  )
})

describe('the documented side', () => {
  test('the node asks for its INPUT shape, on the side the adapter reads', () => {
    // The adapter renders the DECODED side, which is right for a coerced query
    // parameter — `?page=2` is a string on the wire and an integer to the API.
    // A transform wants the other side: a caller needs to know what is ACCEPTED,
    // not what the server ends up holding. The marker is how the node says so,
    // and it appears on the DECODED rendering — an annotation added after a
    // transformation does not survive to the encoded one. That is why
    // `mergeSides` walks the decoded tree and takes marked nodes from the
    // encoded one, rather than the other way round.
    const emitted = Schema.toJsonSchemaDocument(Schema.toType(Schema.Struct({ id: RecordId })))
      .schema as { properties: { id: Record<string, unknown> } }

    expect(emitted.properties.id['title']).toBe(DOCUMENT_INPUT_MARKER)
  })

  test('the input shape is the union, the decoded one is a bare string', () => {
    const encoded = Schema.toJsonSchemaDocument(Schema.Struct({ id: RecordId })).schema as {
      properties: { id: { anyOf?: readonly unknown[] } }
    }
    const decoded = Schema.toJsonSchemaDocument(Schema.toType(Schema.Struct({ id: RecordId })))
      .schema as { properties: { id: Record<string, unknown> } }

    expect(encoded.properties.id.anyOf).toHaveLength(2)
    expect(decoded.properties.id['type']).toBe('string')
  })
})
