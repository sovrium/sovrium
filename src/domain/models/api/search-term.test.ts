/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { Schema } from 'effect'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { SEARCH_TERM_MAX_LENGTH, appliedQuerySchema, searchTermSchema } from './search-term'

/**
 * `searchTermSchema` is a field schema, so it is exercised through a wrapper
 * object — the same way every endpoint consumes it (`.extend({ q: ... })`).
 */
const querySchema = Schema.Struct({ q: searchTermSchema })

const parseTerm = (q: string | undefined): string | undefined => decodeOrThrow(querySchema)({ q }).q

describe('searchTermSchema', () => {
  test('an omitted term means "no search"', () => {
    expect(parseTerm(undefined)).toBeUndefined()
  })

  test('an empty term means "no search", NOT "match nothing"', () => {
    // The distinction is the entire behaviour of clearing the search box: an
    // operator who deletes their term expects the full list back. An empty term
    // that matched nothing would leave them on a blank table with no way to
    // recover but a reload.
    expect(parseTerm('')).toBeUndefined()
  })

  test('a whitespace-only term means "no search" too', () => {
    expect(parseTerm('   ')).toBeUndefined()
    expect(parseTerm('\t \n')).toBeUndefined()
  })

  test('surrounding whitespace is trimmed off a real term', () => {
    expect(parseTerm('  ada  ')).toBe('ada')
  })

  test('inner whitespace is preserved — a multi-word term is one term', () => {
    expect(parseTerm('  Adaeze Okonkwo  ')).toBe('Adaeze Okonkwo')
  })

  test('SQL metacharacters survive parsing untouched (escaping belongs to the query layer)', () => {
    // The schema must not sanitize these away: `50%` is a legitimate thing to
    // search for. Making them LITERAL is the query layer's job
    // (`containsInsensitive`), and it can only do that if the term reaches it
    // intact.
    expect(parseTerm('50%')).toBe('50%')
    expect(parseTerm('a_b')).toBe('a_b')
    expect(parseTerm('C:\\Users')).toBe('C:\\Users')
  })

  test('a term at exactly the length ceiling is accepted', () => {
    const term = 'x'.repeat(SEARCH_TERM_MAX_LENGTH)
    expect(parseTerm(term)).toBe(term)
  })

  test('a term over the ceiling is REJECTED rather than truncated', () => {
    // Truncation would answer a question the operator did not ask, behind an
    // ordinary-looking 200 — the confident-wrong-answer class this contract
    // exists to close. A parse failure surfaces as a 400.
    expect(() => parseTerm('x'.repeat(SEARCH_TERM_MAX_LENGTH + 1))).toThrow()
  })

  test('the ceiling applies to the TRIMMED term, so padding cannot push a valid term over', () => {
    const term = 'x'.repeat(SEARCH_TERM_MAX_LENGTH)
    expect(parseTerm(`   ${term}   `)).toBe(term)
  })
})

describe('appliedQuerySchema', () => {
  test('accepts the applied term as a string', () => {
    expect(decodeOrThrow(appliedQuerySchema)('Okonkwo')).toBe('Okonkwo')
  })

  test('accepts null — the endpoint searches server-side but no term was applied', () => {
    expect(decodeOrThrow(appliedQuerySchema)(null)).toBeNull()
  })

  test('accepts undefined — an endpoint that does not implement server-side search omits it', () => {
    // A list endpoint that does not search on the server omits the field, and
    // its client keeps filtering: a half-aware client degrades to CORRECT
    // rather than to an inert search box.
    expect(
      decodeOrThrow(Schema.Struct({ applied: appliedQuerySchema }))({}).applied
    ).toBeUndefined()
  })

  test('rejects a non-string, non-null value', () => {
    expect(() => decodeOrThrow(appliedQuerySchema)(42)).toThrow()
  })
})
