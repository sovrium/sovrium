/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { fieldReferencePattern, qualifyColumnReferences } from './formula-qualification'

const field = (name: string, type = 'single-line-text') => ({ name, type })

describe('qualifyColumnReferences with a field named after a SQL type', () => {
  test('leaves the type of a CAST alone and still qualifies the field', () => {
    const fields = [field('text', 'long-text'), field('posted_at', 'datetime')]
    expect(
      qualifyColumnReferences(
        "UPPER(text) || ' - ' || SUBSTR(CAST(posted_at AS TEXT), 1, 10)",
        fields,
        't'
      )
    ).toBe("UPPER(t.text) || ' - ' || SUBSTR(CAST(t.posted_at AS TEXT), 1, 10)")
  })

  test('leaves the type of a :: cast alone', () => {
    const fields = [field('text'), field('integer', 'integer')]
    expect(qualifyColumnReferences('text || integer::text', fields, 't')).toBe(
      't.text || t.integer::text'
    )
  })

  test('leaves every word of a multi-word CAST type alone', () => {
    const fields = [field('time'), field('stamp', 'datetime')]
    expect(
      qualifyColumnReferences('CAST(stamp AS TIMESTAMP WITH TIME ZONE) || time', fields, 't')
    ).toBe('CAST(t.stamp AS TIMESTAMP WITH TIME ZONE) || t.time')
  })

  test('casts a field named like the target type, qualifying only the column', () => {
    const fields = [field('integer', 'integer'), field('numeric', 'decimal')]
    expect(
      qualifyColumnReferences('CAST(integer AS INTEGER) + CAST(numeric AS NUMERIC)', fields, 't')
    ).toBe('CAST(t.integer AS INTEGER) + CAST(t.numeric AS NUMERIC)')
  })
})

describe('fieldReferencePattern', () => {
  test('matches a whole-word column reference only', () => {
    expect('text || subtext'.replace(fieldReferencePattern('text'), 'X')).toBe('X || subtext')
  })

  test('skips a qualified, quoted or called name', () => {
    expect('t.age + "age" + AGE(born)'.replace(fieldReferencePattern('age'), 'X')).toBe(
      't.age + "age" + AGE(born)'
    )
  })
})
