/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { OPTIONAL_UNDEFINED_MARKER, optionalField } from './optional-field'

const Person = Schema.Struct({
  name: Schema.String,
  nickname: optionalField(Schema.String),
})

const decode = Schema.decodeUnknownResult(Person)
const encode = Schema.encodeUnknownResult(Person)

describe('optionalField decodes the three inputs of an optional key', () => {
  test('the key may be ABSENT', () => {
    expect(decode({ name: 'Ada' })._tag).toBe('Success')
  })

  test('the key may be PRESENT holding undefined', () => {
    // The whole point of the helper. `Schema.optionalKey` answers this with
    // `Expected string at ["nickname"]`, which is a 400 on every route whose
    // query object is an explicit allow-list with all keys present.
    expect(decode({ name: 'Ada', nickname: undefined })._tag).toBe('Success')
  })

  test('the key may be PRESENT holding a value', () => {
    expect(decode({ name: 'Ada', nickname: 'Countess' })._tag).toBe('Success')
  })

  test('a PRESENT key of the wrong type is still REJECTED', () => {
    // Leniency stops at `undefined`. Widening to "anything goes" would make the
    // schema decorative.
    expect(decode({ name: 'Ada', nickname: 42 })._tag).toBe('Failure')
  })

  test('null is NOT accepted — `undefined` and `null` stay different contracts', () => {
    // The emitted JSON Schema says `null` only because that is how the emitter
    // renders an `Undefined` member; the adapter removes that branch precisely
    // so the document does not claim what this assertion denies.
    expect(decode({ name: 'Ada', nickname: null })._tag).toBe('Failure')
  })
})

describe('optionalField encodes an explicit undefined', () => {
  test('a row whose column was NULL encodes rather than throwing', () => {
    // A DB row reaches the response encoder with the key present and
    // `undefined`, not with the key absent.
    expect(encode({ name: 'Ada', nickname: undefined })._tag).toBe('Success')
  })

  test('an absent key still encodes', () => {
    expect(encode({ name: 'Ada' })._tag).toBe('Success')
  })
})

describe('optionalField and the emitted JSON Schema', () => {
  test('the key is NOT required', () => {
    const { schema } = Schema.toJsonSchemaDocument(Person)
    expect(schema['required']).toEqual(['name'])
  })

  test('the raw node carries the marker and an undefined branch rendered as null', () => {
    // Pins the two facts the adapter's `stripOptionalUndefined` depends on: the
    // marker survives to JSON Schema on the WRAPPER (an annotation on the
    // `Schema.Undefined` member itself is dropped by the emitter), and the
    // `undefined` member is LAST and is exactly `{ type: 'null' }`. If a future
    // Effect release changes either, this fails here rather than silently
    // publishing `anyOf: [T, null]` to every API consumer.
    const { schema } = Schema.toJsonSchemaDocument(Person)
    const node = (schema['properties'] as Record<string, Record<string, unknown>>)['nickname']
    expect(node?.['title']).toBe(OPTIONAL_UNDEFINED_MARKER)
    expect(node?.['anyOf']).toEqual([{ type: 'string' }, { type: 'null' }])
  })
})
