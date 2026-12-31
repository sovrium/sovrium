/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { REF_DESCRIPTION_MARKER, describedRef, describedUnknown } from './described-ref'

describe('describedRef', () => {
  const Named = Schema.Struct({ id: Schema.String }).annotate({ identifier: 'Named' })

  test('marks the description so the adapter can tell it from the schema’s own', () => {
    const annotations = Schema.toJsonSchemaDocument(describedRef(Named, 'Created thing') as never)
      .definitions as Record<string, Record<string, unknown>>
    const described = Object.values(annotations).find(
      (definition) => typeof definition['description'] === 'string'
    )
    expect(described?.['description']).toBe(`${REF_DESCRIPTION_MARKER}Created thing`)
  })

  test('leaves decoding untouched — it is a documentation concern only', () => {
    const decode = Schema.decodeUnknownSync(describedRef(Named, 'Created thing') as never) as (
      value: unknown
    ) => unknown
    expect(decode({ id: 'a' })).toEqual({ id: 'a' })
  })

  test('an unmarked annotation is NOT mistaken for a use-site one', () => {
    const own = Named.annotate({ description: 'The schema’s own wording' })
    const definitions = Schema.toJsonSchemaDocument(own as never).definitions as Record<
      string,
      Record<string, unknown>
    >
    const descriptions = Object.values(definitions)
      .map((definition) => definition['description'])
      .filter((value): value is string => typeof value === 'string')
    expect(descriptions.every((value) => !value.startsWith(REF_DESCRIPTION_MARKER))).toBe(true)
  })
})

describe('describedUnknown', () => {
  test('keeps the description Schema.Unknown discards', () => {
    const emitted = Schema.toJsonSchemaDocument(
      Schema.Struct({ payload: describedUnknown('Arbitrary JSON') }) as never
    ).schema as Record<string, Record<string, Record<string, unknown>>>
    expect(emitted['properties']?.['payload']?.['description']).toBe('Arbitrary JSON')
  })

  test('Schema.Unknown alone loses it — the reason this helper exists', () => {
    const emitted = Schema.toJsonSchemaDocument(
      Schema.Struct({
        payload: Schema.Unknown.annotate({ description: 'Arbitrary JSON' }),
      }) as never
    ).schema as Record<string, Record<string, Record<string, unknown>>>
    expect(emitted['properties']?.['payload']?.['description']).toBeUndefined()
  })

  test('accepts every value, like the Unknown it stands in for', () => {
    const decode = Schema.decodeUnknownSync(describedUnknown('anything') as never) as (
      value: unknown
    ) => unknown
    expect(decode(42)).toBe(42)
    expect(decode(null)).toBe(null)
    expect(decode({ nested: true })).toEqual({ nested: true })
  })
})
