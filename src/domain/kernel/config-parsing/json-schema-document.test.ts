/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { toJsonSchemaDocument } from './json-schema-document'

const root = (schema: Schema.Top): Record<string, unknown> =>
  toJsonSchemaDocument(schema).schema as Record<string, unknown>

describe('toJsonSchemaDocument', () => {
  test('exports a non-Unicode pattern, which Effect 4.0.0 alone drops', () => {
    const slug = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]*$/))
    // The control: upstream omits it, so this module is doing the work.
    expect(Schema.toJsonSchemaDocument(slug).schema).not.toHaveProperty('pattern')
    expect(root(slug)).toEqual({ type: 'string', pattern: '^[a-z][a-z0-9-]*$' })
  })

  test('exports string lengths exactly, not as code-point approximations', () => {
    expect(root(Schema.String.check(Schema.isMinLength(5)))).toEqual({
      type: 'string',
      minLength: 5,
    })
    expect(root(Schema.String.check(Schema.isMaxLength(9)))).toEqual({
      type: 'string',
      maxLength: 9,
    })
    expect(root(Schema.String.check(Schema.isBetweenLength(3, 3)))).toEqual({
      type: 'string',
      minLength: 3,
      maxLength: 3,
    })
  })

  test('leaves array cardinality to Effect, which already exports it exactly', () => {
    expect(root(Schema.Array(Schema.String).check(Schema.isMinLength(2)))).toEqual({
      type: 'array',
      items: { type: 'string' },
      minItems: 2,
    })
  })

  test('restores patternProperties for a pattern-keyed record', () => {
    const props = Schema.Record(Schema.String.check(Schema.isPattern(/^[a-z]+$/)), Schema.String)
    expect(root(props)).toMatchObject({ patternProperties: { '^[a-z]+$': { type: 'string' } } })
  })

  test('keeps an exact export a call site supplied itself', () => {
    const custom = Schema.String.check(
      Schema.isPattern(/^x$/, { toJsonSchema: () => ({ pattern: '^custom$' }) })
    )
    expect(root(custom)).toEqual({ type: 'string', pattern: '^custom$' })
  })

  test('forwards options to Effect', () => {
    const closed = toJsonSchemaDocument(Schema.Struct({ a: Schema.String }), {
      onExcessProperty: 'error',
    }).schema
    expect(closed).toMatchObject({ additionalProperties: false })
  })
})
