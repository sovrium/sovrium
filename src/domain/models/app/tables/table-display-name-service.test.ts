/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { tableLabel, tableLabelPlural } from './table-display-name-service'

const translate = (text: string) =>
  text === '$t:lines.one' ? 'Ligne' : text === '$t:lines.other' ? 'Lignes' : text

describe('tableLabel', () => {
  test('reads the singular label, translated', () => {
    expect(tableLabel({ name: 'lines', label: '$t:lines.one' }, translate)).toBe('Ligne')
  })

  test('falls back to the name verbatim, never to the plural', () => {
    expect(tableLabel({ name: 'invoice_lines', labelPlural: 'Lines' })).toBe('invoice_lines')
  })
})

describe('tableLabelPlural', () => {
  test('reads the plural label, translated', () => {
    const table = { name: 'lines', label: '$t:lines.one', labelPlural: '$t:lines.other' }
    expect(tableLabelPlural(table, translate)).toBe('Lignes')
  })

  test('falls back to the singular label, then to the name', () => {
    expect(tableLabelPlural({ name: 'terms', label: 'Payment term' })).toBe('Payment term')
    expect(tableLabelPlural({ name: 'clients' })).toBe('clients')
  })
})
