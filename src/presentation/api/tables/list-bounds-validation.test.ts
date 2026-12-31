/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  exportParameterRefusal,
  listRequestRefusal,
  recordIdsOf,
  subscriptionParameterRefusal,
} from './list-bounds-validation'

/** A reader of the query parameters `params` holds. */
const readOf =
  (params: Readonly<Record<string, string>>) =>
  (parameter: string): string | undefined =>
    params[parameter]

/** `count` label pairs. */
const pairs = (count: number) =>
  Array.from({ length: count }, (_, i) => `link_${String(i)}:name`).join(',')

/** The record ids 1 to `count`, as a `recordIds` text. */
const ids = (count: number) => Array.from({ length: count }, (_, i) => String(i + 1)).join(',')

describe('listRequestRefusal', () => {
  test('refuses more than 200 label pairs, and takes 200, two of them for one link', () => {
    expect(listRequestRefusal(readOf({ labels: pairs(201) }))).toContain('200 pairs')
    expect(listRequestRefusal(readOf({ labels: pairs(200) }))).toBeUndefined()
    expect(listRequestRefusal(readOf({ labels: 'owner:name,owner:email' }))).toBeUndefined()
  })

  test('holds every other parameter the list reads to 8,192 characters', () => {
    for (const parameter of ['expand', 'labels', 'dayField', 'days', 'timezone', 'groupLimit']) {
      expect(listRequestRefusal(readOf({ [parameter]: 'x'.repeat(8193) }))).toBe(
        `Invalid ${parameter}: at most 8192 characters.`
      )
      expect(listRequestRefusal(readOf({ [parameter]: 'x'.repeat(8192) }))).toBeUndefined()
    }
  })

  test('answers the documented bounds first', () => {
    expect(listRequestRefusal(readOf({ q: 'x'.repeat(501) }))).toContain('500')
  })
})

describe('subscriptionParameterRefusal', () => {
  test('holds fields to the list bound, and the filter value to 1,000 characters', () => {
    expect(subscriptionParameterRefusal(readOf({ fields: 'name,sku,name' }))).toContain('"name"')
    expect(
      subscriptionParameterRefusal(readOf({ filter: `name:contains:${'o'.repeat(1001)}` }))
    ).toContain('1000')
    expect(subscriptionParameterRefusal(readOf({ filter: `name:${'o'.repeat(1001)}` }))).toContain(
      '1000'
    )
    expect(
      subscriptionParameterRefusal(readOf({ filter: `name:contains:${'o'.repeat(1000)}` }))
    ).toBeUndefined()
    expect(subscriptionParameterRefusal(readOf({}))).toBeUndefined()
  })

  test('refuses a filter text longer than 8,192 characters before reading its condition', () => {
    expect(subscriptionParameterRefusal(readOf({ filter: 'x'.repeat(8193) }))).toContain('8192')
  })
})

describe('exportParameterRefusal', () => {
  test('holds recordIds to 500 ids and filterValue to 1,000 characters', () => {
    expect(exportParameterRefusal(readOf({ recordIds: ids(501) }))).toContain('recordIds')
    expect(exportParameterRefusal(readOf({ recordIds: ids(500) }))).toBeUndefined()
    expect(exportParameterRefusal(readOf({ filterValue: 'v'.repeat(1001) }))).toContain('1000')
    expect(exportParameterRefusal(readOf({}))).toBeUndefined()
  })

  test('reads the ids of a recordIds text, blanks dropped', () => {
    expect(recordIdsOf(' 1, ,2 ')).toEqual(['1', '2'])
    expect(recordIdsOf(undefined)).toBeUndefined()
    expect(recordIdsOf('1,'.repeat(4097))).toBeUndefined()
    expect(exportParameterRefusal(readOf({ recordIds: '1,'.repeat(4097) }))).toContain('8192')
    expect(exportParameterRefusal(readOf({ filterField: 'f'.repeat(257) }))).toContain('256')
  })
})
