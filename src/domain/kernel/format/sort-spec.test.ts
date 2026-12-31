/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseSortSpec } from './sort-spec'

describe('parseSortSpec', () => {
  test('reads the combined `field:direction` spelling a column header emits', () => {
    expect(parseSortSpec('size:desc')).toEqual({ field: 'size', direction: 'desc' })
    expect(parseSortSpec('email:asc')).toEqual({ field: 'email', direction: 'asc' })
  })

  test('leaves the bare `field` spelling alone so a separate `?order=` still governs', () => {
    // The pair-spelling endpoints must keep working; this parser widens the
    // accepted input, it does not replace one dialect with another.
    expect(parseSortSpec('date')).toEqual({ field: 'date' })
  })

  test('answers undefined for nothing at all, so the caller applies its own default', () => {
    expect(parseSortSpec(undefined)).toBeUndefined()
    expect(parseSortSpec('')).toBeUndefined()
    expect(parseSortSpec('   ')).toBeUndefined()
  })

  test('trims the surrounding whitespace of both halves', () => {
    expect(parseSortSpec('  size : desc ')).toEqual({ field: 'size', direction: 'desc' })
  })

  test('keeps a trailing colon as an EMPTY direction rather than an omitted one', () => {
    // `sort=size:` is malformed. Reporting it as `{ field: 'size' }` would let
    // it fall through to the endpoint default and answer 200 for a parameter
    // the caller never managed to spell; the empty direction fails the
    // endpoint's enum and answers 400.
    expect(parseSortSpec('size:')).toEqual({ field: 'size', direction: '' })
  })

  test('splits at the FIRST colon, so a surplus lands in the direction and is refused there', () => {
    expect(parseSortSpec('a:b:c')).toEqual({ field: 'a', direction: 'b:c' })
  })

  test('answers undefined when the field half is empty — there is no field to sort on', () => {
    expect(parseSortSpec(':desc')).toBeUndefined()
  })

  test('does not judge the field: an unsupported key is passed through for the caller to refuse', () => {
    // Deleting the endpoint's enum would turn a 400 into a 200 over rows in
    // whatever order the store yielded. The parser only splits.
    expect(parseSortSpec('nosuchfield:asc')).toEqual({ field: 'nosuchfield', direction: 'asc' })
  })
})
