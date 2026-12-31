/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  avoidReservedName,
  fitName,
  MAX_AUTOMATION_NAME_LENGTH,
  MAX_NAME_LENGTH,
  prefixedName,
  seedKeyOf,
  seedKeysOf,
  toKebabName,
  toSnakeName,
  uniqueNames,
} from './import-names-service'

describe('toSnakeName / toKebabName', () => {
  test('turns a label into a config name', () => {
    expect(toSnakeName('Full name')).toBe('full_name')
    expect(toSnakeName('contacts-export')).toBe('contacts_export')
    expect(toKebabName('Weekly pipeline digest')).toBe('weekly-pipeline-digest')
  })

  test('folds accents and splits camel case', () => {
    expect(toSnakeName('Échéance prévue')).toBe('echeance_prevue')
    expect(toSnakeName('healthScore')).toBe('health_score')
  })

  test('prefixes a name that starts with a digit, and falls back on an empty one', () => {
    expect(toSnakeName('2026 budget')).toBe('field_2026_budget')
    expect(toSnakeName('!!!')).toBe('field')
  })
})

describe('prefixedName', () => {
  test('normalises one prefix to each style', () => {
    expect(prefixedName('crm_', 'contacts', 'snake')).toBe('crm_contacts')
    expect(prefixedName('crm_', 'weekly-digest', 'kebab')).toBe('crm-weekly-digest')
    expect(prefixedName('n8n-', 'weekly-digest', 'kebab')).toBe('n8n-weekly-digest')
  })

  test('leaves the name alone without a prefix', () => {
    expect(prefixedName(undefined, 'contacts', 'snake')).toBe('contacts')
    expect(prefixedName('--', 'contacts', 'snake')).toBe('contacts')
  })
})

describe('uniqueNames', () => {
  test('numbers repeats and names already taken', () => {
    expect(uniqueNames(['email', 'email', 'name'], 'snake', new Set(['name']))).toEqual([
      'email',
      'email_2',
      'name_2',
    ])
  })
})

describe('seedKeyOf', () => {
  test('keeps an id that fits and sanitises one that does not', () => {
    expect(seedKeyOf('recPrj01')).toBe('recPrj01')
    expect(seedKeyOf('a b/c')).toBe('a-b-c')
    expect(seedKeyOf('_x')).toBe('k_x')
  })

  test('keeps keys unique', () => {
    expect(seedKeysOf(['a b', 'a/b'])).toEqual(['a-b', 'a-b-2'])
  })
})

describe('avoidReservedName', () => {
  test('suffixes a reserved SQL keyword and leaves any other name', () => {
    expect(avoidReservedName('key', 'field')).toBe('key_field')
    expect(avoidReservedName('order', 'table')).toBe('order_table')
    expect(avoidReservedName('orders', 'table')).toBe('orders')
  })

  test('suffixes a field named after a column a database keeps for its rows', () => {
    expect(avoidReservedName('rowid', 'field')).toBe('rowid_field')
    expect(avoidReservedName('oid', 'field')).toBe('oid_field')
    expect(avoidReservedName('tableoid', 'field')).toBe('tableoid_field')
    expect(avoidReservedName('row_id', 'field')).toBe('row_id')
  })

  test('leaves a table named after one, since table names are not concerned', () => {
    expect(avoidReservedName('oid', 'table')).toBe('oid')
  })
})

describe('fitName', () => {
  const long = `${'invented_column_header_'.repeat(4)}end`

  test('leaves a name that fits alone', () => {
    expect(fitName('full_name', 'snake')).toBe('full_name')
    expect(fitName('a'.repeat(MAX_NAME_LENGTH), 'snake')).toBe('a'.repeat(MAX_NAME_LENGTH))
  })

  test('cuts a longer name to the limit, ending with a hash of the whole name', () => {
    const fitted = fitName(long, 'snake')
    expect(fitted.length).toBeLessThanOrEqual(MAX_NAME_LENGTH)
    expect(fitted).toMatch(/^invented_column_header_.*_[0-9a-f]{8}$/)
    expect(fitName(long, 'snake')).toBe(fitted)
  })

  test('two long names that share their start stay apart', () => {
    expect(fitName(`${long}_one`, 'snake')).not.toBe(fitName(`${long}_two`, 'snake'))
  })

  test('uses the separator of the style', () => {
    expect(fitName(long.replaceAll('_', '-'), 'kebab')).toMatch(/-[0-9a-f]{8}$/)
  })

  test('cuts to another limit when given one: an automation name holds 100 characters', () => {
    const title = 'weekly-'.repeat(16)
    const fitted = fitName(title, 'kebab', MAX_AUTOMATION_NAME_LENGTH)
    expect(fitted.length).toBeLessThanOrEqual(MAX_AUTOMATION_NAME_LENGTH)
    expect(fitted.length).toBeGreaterThan(MAX_NAME_LENGTH)
    expect(fitName(title.slice(0, 100), 'kebab', MAX_AUTOMATION_NAME_LENGTH)).toBe(
      title.slice(0, 100)
    )
  })
})
