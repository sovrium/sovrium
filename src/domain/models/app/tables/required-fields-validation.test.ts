/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  findMissingRequiredFieldNames,
  hasUserDefault,
  missingRequiredFieldsAsTold,
} from './required-fields-validation'

describe('hasUserDefault', () => {
  test('recognises a declared default, including falsy ones', () => {
    expect(hasUserDefault({ name: 'status', default: 'draft' })).toBe(true)
    // `0`, `''` and `false` are values an operator can legitimately declare.
    // Truthiness would silently drop all three and demand the caller send them.
    expect(hasUserDefault({ name: 'count', default: 0 })).toBe(true)
    expect(hasUserDefault({ name: 'note', default: '' })).toBe(true)
    expect(hasUserDefault({ name: 'active', default: false })).toBe(true)
  })

  test('treats an absent key and an explicit undefined identically', () => {
    // The DDL generator emits no DEFAULT clause for either, so this rule must
    // not claim one exists.
    expect(hasUserDefault({ name: 'status' })).toBe(false)
    expect(hasUserDefault({ name: 'status', default: undefined })).toBe(false)
  })
})

describe('findMissingRequiredFieldNames', () => {
  const table = {
    fields: [
      { name: 'sku', required: true },
      { name: 'name', required: true },
      { name: 'status', required: true, default: 'draft' },
      { name: 'note' },
    ],
  }

  test('names only the required fields the payload omits, in declaration order', () => {
    expect(findMissingRequiredFieldNames(table, { note: 'x' })).toEqual(['sku', 'name'])
  })

  test('exempts a required field that declares a default', () => {
    // `status` is omitted, and the column's DEFAULT clause supplies it, so the
    // write is complete.
    expect(findMissingRequiredFieldNames(table, { sku: 'A', name: 'Anvil' })).toEqual([])
  })

  test('reports nothing when every required field is supplied', () => {
    expect(
      findMissingRequiredFieldNames(table, { sku: 'A', name: 'Anvil', status: 'live' })
    ).toEqual([])
  })

  test('treats a present-but-null value as supplied, leaving it to the column', () => {
    // Key presence is the whole rule here. An explicit null is a value the
    // caller SENT; rejecting it here would report "missing", which is the wrong
    // reason. The NOT NULL constraint answers it, classified as a 400.
    expect(findMissingRequiredFieldNames(table, { sku: null, name: 'Anvil' })).toEqual([])
  })

  test('exempts a generated primary key declared as required', () => {
    const keyed = {
      fields: [
        { name: 'code', required: true },
        { name: 'label', required: true },
      ],
      primaryKey: { field: 'code' },
    }
    expect(findMissingRequiredFieldNames(keyed, { label: 'x' })).toEqual([])
  })

  test('exempts every field of a composite primary key', () => {
    const composite = {
      fields: [
        { name: 'tenant', required: true },
        { name: 'slug', required: true },
        { name: 'title', required: true },
      ],
      primaryKey: { fields: ['tenant', 'slug'] },
    }
    expect(findMissingRequiredFieldNames(composite, {})).toEqual(['title'])
  })

  test('reports nothing for an unknown table', () => {
    expect(findMissingRequiredFieldNames(undefined, {})).toEqual([])
  })

  test('ignores fields that are not required', () => {
    expect(findMissingRequiredFieldNames({ fields: [{ name: 'note' }] }, {})).toEqual([])
  })
})

/** A writer who may read every field but the salary. */
const mayRead = (name: string): boolean => name !== 'salary'

describe('missingRequiredFieldsAsTold', () => {
  test('names the missing fields the writer may read, in order', () => {
    expect(missingRequiredFieldsAsTold(['name', 'email'], mayRead)).toEqual({
      named: ['name', 'email'],
      anyUnnamed: false,
    })
  })

  test('never names a missing field she may not read, but still counts it', () => {
    expect(missingRequiredFieldsAsTold(['salary'], mayRead)).toEqual({
      named: [],
      anyUnnamed: true,
    })
    expect(missingRequiredFieldsAsTold(['name', 'salary'], mayRead)).toEqual({
      named: ['name'],
      anyUnnamed: true,
    })
  })

  test('tells nothing when nothing is missing', () => {
    expect(missingRequiredFieldsAsTold([], mayRead)).toEqual({ named: [], anyUnnamed: false })
  })
})
