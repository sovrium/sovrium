/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  GLOSSARY_AVOID_MAX_ITEMS,
  GLOSSARY_MEANING_MAX_LENGTH,
  GLOSSARY_WORD_MAX_LENGTH,
  GLOSSARY_RULE_MAX_LENGTH,
  GlossarySchema,
  GlossaryTermSchema,
} from './glossary'

const decode = Schema.decodeUnknownSync(GlossaryTermSchema)
const decodeGlossary = Schema.decodeUnknownSync(GlossarySchema)

describe('GlossaryTermSchema', () => {
  test('accepts a term naming a kind of thing, with its meaning and an avoided word', () => {
    const entry = {
      term: 'Customer',
      meaning: 'Someone who has bought from us at least once',
      table: 'clients',
      avoid: ['client'],
    }
    expect(decode(entry)).toEqual(entry)
    expect(decode(entry).avoid).toEqual(['client'])
  })

  test('accepts a term naming a detail, a page and a role', () => {
    expect(decode({ term: 'Deadline', table: 'invoices', field: 'due_date' }).field).toBe(
      'due_date'
    )
    expect(decode({ term: 'Job board', page: 'bookings' }).page).toBe('bookings')
    expect(decode({ term: 'Head of team', role: 'manager' }).role).toBe('manager')
  })

  test('requires a term, and refuses an empty one', () => {
    expect(() => decode({ meaning: 'A booking of three hours or more' })).toThrow()
    expect(() => decode({ term: '', table: 'bookings' })).toThrow()
  })

  test('refuses a term or an avoided word longer than a short phrase', () => {
    const long = 'x'.repeat(GLOSSARY_WORD_MAX_LENGTH + 1)
    expect(() => decode({ term: long, table: 'bookings' })).toThrow()
    expect(() => decode({ term: 'Job', avoid: [long] })).toThrow()
    expect(decode({ term: 'x'.repeat(GLOSSARY_WORD_MAX_LENGTH), table: 'b' }).table).toBe('b')
  })

  test('refuses a meaning longer than a sentence or two', () => {
    expect(() =>
      decode({ term: 'Job', meaning: 'x'.repeat(GLOSSARY_MEANING_MAX_LENGTH + 1) })
    ).toThrow()
    expect(decode({ term: 'Job', meaning: 'x'.repeat(GLOSSARY_MEANING_MAX_LENGTH) }).term).toBe(
      'Job'
    )
  })

  test('refuses an empty avoid list, and one longer than its cap', () => {
    expect(() => decode({ term: 'Customer', avoid: [] })).toThrow()
    const words = Array.from({ length: GLOSSARY_AVOID_MAX_ITEMS + 1 }, (_, i) => `word ${i}`)
    expect(() => decode({ term: 'Customer', avoid: words })).toThrow()
  })

  test('refuses an avoid given as one joined string', () => {
    expect(() => decode({ term: 'Customer', avoid: 'client, buyer' })).toThrow()
  })
})

describe('GlossarySchema', () => {
  test('keeps the entries in the order the config states them', () => {
    const glossary = decodeGlossary([
      { term: 'Job', meaning: 'A booking of three hours or more', table: 'bookings' },
      { term: 'Customer', table: 'clients', avoid: ['client'] },
    ])
    expect(glossary.map((entry) => ('term' in entry ? entry.term : entry.rule))).toEqual([
      'Job',
      'Customer',
    ])
    expect(glossary).toHaveLength(2)
  })

  test('holds a rule beside the words, about one thing or about nothing in particular', () => {
    const glossary = decodeGlossary([
      { term: 'Job', meaning: 'A booking of three hours or more', table: 'bookings' },
      { rule: 'We never send an invoice on a Sunday', table: 'invoices' },
      { rule: 'A quote is valid for thirty days' },
    ])
    expect(glossary).toHaveLength(3)
    expect(glossary[1]).toEqual({ rule: 'We never send an invoice on a Sunday', table: 'invoices' })
  })

  test('refuses a rule longer than 280 characters', () => {
    expect(() => decodeGlossary([{ rule: 'x'.repeat(GLOSSARY_RULE_MAX_LENGTH + 1) }])).toThrow()
  })

  test('accepts an empty glossary', () => {
    expect(decodeGlossary([])).toEqual([])
    expect(() => decodeGlossary({ term: 'Job' })).toThrow()
  })
})
