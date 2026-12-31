/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { labelForPhrase, labelInPhrase } from './phrase-label'

describe('labelInPhrase', () => {
  test('lowers the first letter of a label', () => {
    expect(labelInPhrase('Quote')).toBe('quote')
    expect(labelInPhrase('Purchase order')).toBe('purchase order')
  })

  test('keeps a label that opens on an acronym', () => {
    expect(labelInPhrase('VAT rate')).toBe('VAT rate')
    expect(labelInPhrase('CRM')).toBe('CRM')
  })

  test('leaves an empty label and a lower-case one as they are', () => {
    expect(labelInPhrase('')).toBe('')
    expect(labelInPhrase('quote')).toBe('quote')
  })
})

describe('labelForPhrase', () => {
  test('lowers a label placed after other words', () => {
    expect(labelForPhrase('New {label}', '{label}', 'Quote')).toBe('quote')
    expect(labelForPhrase('New {table} record', '{table}', 'Quote')).toBe('quote')
  })

  test('keeps the label that opens the phrase or follows a colon', () => {
    expect(labelForPhrase('{label} added', '{label}', 'Quote')).toBe('Quote')
    expect(labelForPhrase('Nouvel enregistrement : {label}', '{label}', 'Devis')).toBe('Devis')
  })

  test('keeps the label when the template does not place it', () => {
    expect(labelForPhrase('New record', '{label}', 'Quote')).toBe('Quote')
  })
})
