/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  buildLabelsParam,
  resolveClientSorted,
  withColumnDisplayFields,
} from './island-setup-helpers'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'

describe('resolveClientSorted', () => {
  test('a DB-table grid never sorts in the browser, however few rows it holds', () => {
    // The records API honours `?sort=` on every one of them, so the server is
    // the right place, whatever the count.
    expect(resolveClientSorted(false, 3, 3)).toBe(false)
    expect(resolveClientSorted(false, 0, 0)).toBe(false)
    expect(resolveClientSorted(false, 30, 3)).toBe(false)
  })

  test('a system source holding every row sorts in the browser', () => {
    expect(resolveClientSorted(true, 30, 30)).toBe(true)
  })

  test('a system source holding a PAGE does not', () => {
    // The refusal is the point: reordering thirty of two hundred rows and
    // calling the header `ascending` answers a question nobody asked.
    expect(resolveClientSorted(true, 30, 200)).toBe(false)
  })

  test('accumulating the last page of a cursor feed turns it on', () => {
    // A `load more` feed crosses the boundary once, on the page that completes
    // the set — before that the order on screen would be a page's order.
    expect(resolveClientSorted(true, 60, 90)).toBe(false)
    expect(resolveClientSorted(true, 90, 90)).toBe(true)
  })

  test('an empty system source is vacuously complete', () => {
    // Nothing to sort and nothing to misrepresent; the flag costs nothing here
    // and a special case for zero would be a branch with no behaviour behind it.
    expect(resolveClientSorted(true, 0, 0)).toBe(true)
  })
})

describe('column displayField', () => {
  const columns = [
    { field: 'subject', label: 'Subject' },
    { field: 'channel', label: 'Channel', displayField: 'name' },
    { field: 'reply', label: 'Reply', displayField: 'code' },
  ] as const

  test('buildLabelsParam names every column that shows a related field', () => {
    expect(buildLabelsParam(columns)).toBe('channel:name,reply:code')
    expect(buildLabelsParam([{ field: 'subject', label: 'Subject' }])).toBeUndefined()
    expect(buildLabelsParam(undefined)).toBeUndefined()
  })

  test('withColumnDisplayFields overrides the picker field of the named columns only', () => {
    const fieldMeta: FieldMetaMap = {
      subject: { type: 'single-line-text' },
      channel: { type: 'relationship', edit: { relatedTable: 'channels' } },
      reply: { type: 'relationship', edit: { relatedTable: 'channels', displayField: 'name' } },
    }
    const merged = withColumnDisplayFields(fieldMeta, columns)
    expect(merged?.['channel']?.edit).toEqual({ relatedTable: 'channels', displayField: 'name' })
    expect(merged?.['reply']?.edit?.displayField).toBe('code')
    expect(merged?.['subject']).toBe(fieldMeta['subject'])
  })

  test('withColumnDisplayFields returns the same map when no column names one', () => {
    const fieldMeta: FieldMetaMap = { subject: { type: 'single-line-text' } }
    expect(withColumnDisplayFields(fieldMeta, [{ field: 'subject', label: 'S' }])).toBe(fieldMeta)
    expect(withColumnDisplayFields(undefined, columns)).toBeUndefined()
  })
})
