/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  TableDescriptionSchema,
  TableLabelPluralSchema,
  TableLabelSchema,
} from './table-display-name'

describe('TableLabelSchema / TableLabelPluralSchema', () => {
  test('accept plain wording and translation keys unchanged', () => {
    expect(Schema.decodeSync(TableLabelSchema)('Ligne de facture')).toBe('Ligne de facture')
    expect(Schema.decodeSync(TableLabelPluralSchema)('$t:tables.invoiceLines.other')).toBe(
      '$t:tables.invoiceLines.other'
    )
  })

  test('refuse an empty string, each naming its own property', () => {
    expect(() => Schema.decodeSync(TableLabelSchema)('')).toThrow(/^label must not be empty/)
    expect(() => Schema.decodeSync(TableLabelPluralSchema)('')).toThrow(
      /labelPlural must not be empty/
    )
  })
})

describe('TableDescriptionSchema', () => {
  test('accepts one line, an empty one included, and refuses a line break', () => {
    expect(Schema.decodeSync(TableDescriptionSchema)('Everyone we met.')).toBe('Everyone we met.')
    expect(Schema.decodeSync(TableDescriptionSchema)('')).toBe('')
    expect(() => Schema.decodeSync(TableDescriptionSchema)('one\ntwo')).toThrow()
  })
})
