/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import { importMatchSectionSchema } from './import-match-report'

const decode = (value: unknown): string =>
  Schema.decodeUnknownResult(importMatchSectionSchema, { onExcessProperty: 'error' })(value)._tag

const FIRST_IMPORT = {
  tables: [
    {
      source: 'Contacts',
      table: 'contacts',
      label: 'Contacts',
      outcome: 'filled',
      records: 4,
      again: 'safe',
    },
    {
      source: 'Clients',
      table: 'clients',
      label: 'Clients',
      outcome: 'kept-apart',
      records: 2,
      couldBe: ['companies', 'contacts'],
      path: '/clients',
      again: 'safe',
    },
  ],
  addedFields: [
    {
      table: 'contacts',
      field: 'dietary_needs',
      label: 'Dietary needs',
      source: 'Dietary needs',
    },
  ],
  addedChoices: [{ table: 'deals', field: 'stage', choices: ['Tasting'] }],
  keptValues: [{ table: 'deals', field: 'amount', keptIn: 'amount_original', records: 1 }],
  liftedRules: [{ table: 'contacts', field: 'email', rule: 'unique', records: 2 }],
}

describe('importMatchSectionSchema', () => {
  test('decodes a first import, which compares nothing', () => {
    expect(decode(FIRST_IMPORT)).toBe('Success')
  })

  test('decodes a later import, with what it left as the app holds it', () => {
    const later = {
      ...FIRST_IMPORT,
      keptChanges: [
        {
          table: 'contacts',
          record: 'Inès Moreau',
          field: 'phone',
          kept: '+33 6 39 98 00 01',
          source: '+33 6 39 98 00 09',
        },
      ],
      leftDeleted: [{ table: 'contacts', records: 1 }],
      goneFromSource: [{ table: 'contacts', records: 1 }],
      leftOut: [{ source: 'people', reason: 'Nothing tells one row from another.' }],
    }
    expect(decode(later)).toBe('Success')
  })

  test('refuses an outcome, a rule or a key it does not know', () => {
    const [first] = FIRST_IMPORT.tables
    expect(decode({ ...FIRST_IMPORT, tables: [{ ...first, outcome: 'guessed' }] })).toBe('Failure')
    const [rule] = FIRST_IMPORT.liftedRules
    expect(decode({ ...FIRST_IMPORT, liftedRules: [{ ...rule, rule: 'pattern' }] })).toBe('Failure')
    expect(decode({ ...FIRST_IMPORT, score: 0.8 })).toBe('Failure')
  })
})
