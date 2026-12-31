/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { glossaryCatalogResponseSchema, glossaryEntrySchema } from './catalog'

/** A word standing for the clients, with what it means and the word avoided. */
const CUSTOMER = {
  kind: 'term',
  text: 'Customer',
  meaning: 'Someone who has bought from us at least once',
  standsFor: 'Clients',
  avoid: ['client'],
}

/** A rule about the invoices. */
const SUNDAY = {
  kind: 'rule',
  text: 'We never send an invoice on a Sunday',
  standsFor: 'Invoices',
  avoid: [],
}

describe('glossaryEntrySchema', () => {
  test('accepts a word and a rule', () => {
    expect(decodeSafe(glossaryEntrySchema)(CUSTOMER).success).toBe(true)
    expect(decodeSafe(glossaryEntrySchema)(SUNDAY).success).toBe(true)
  })

  test('accepts an entry that stands for nothing and means nothing beyond its words', () => {
    expect(
      decodeSafe(glossaryEntrySchema)({
        kind: 'rule',
        text: 'A quote is valid for thirty days',
        avoid: [],
      }).success
    ).toBe(true)
  })

  test('refuses a kind other than term or rule', () => {
    expect(decodeSafe(glossaryEntrySchema)({ ...CUSTOMER, kind: 'decision' }).success).toBe(false)
  })

  test('refuses an entry with no avoid list, so a client never meets an absent array', () => {
    const { avoid: _avoid, ...withoutAvoid } = CUSTOMER
    expect(decodeSafe(glossaryEntrySchema)(withoutAvoid).success).toBe(false)
  })
})

describe('glossaryCatalogResponseSchema', () => {
  test('accepts the entries with flat counts', () => {
    const body = { entries: [CUSTOMER, SUNDAY], total: 2, terms: 1, rules: 1 }
    expect(decodeSafe(glossaryCatalogResponseSchema)(body).success).toBe(true)
  })

  test('accepts the empty glossary with zero counts', () => {
    const body = { entries: [], total: 0, terms: 0, rules: 0 }
    expect(decodeSafe(glossaryCatalogResponseSchema)(body).success).toBe(true)
  })

  test('refuses counts nested under another object', () => {
    const body = { entries: [], totals: { total: 0, terms: 0, rules: 0 } }
    expect(decodeSafe(glossaryCatalogResponseSchema)(body).success).toBe(false)
  })
})
