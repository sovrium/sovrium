/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  FILES_OF_AN_OPEN_FIELD,
  filesPastNumber,
  filesPerField,
  namedFilesPerField,
} from './form-file-count-service'

const tables = [
  {
    name: 'sites',
    fields: [
      { name: 'reference', type: 'single-line-text' },
      { name: 'cover', type: 'single-attachment' },
      { name: 'photos', type: 'multiple-attachments', maxFiles: 3 },
      { name: 'plans', type: 'multiple-attachments' },
    ],
  },
]

const siteForm = (fields: Parameters<typeof filesPerField>[0]['fields']) => ({
  fields,
  submitTo: { table: 'sites' },
})

describe('filesPerField', () => {
  test('reads each field of a table from its column', () => {
    const form = siteForm([
      { kind: 'table-field', column: 'reference' },
      { kind: 'table-field', column: 'cover' },
      { kind: 'table-field', column: 'photos' },
      { kind: 'table-field', column: 'plans' },
    ])
    expect([...filesPerField(form, tables)]).toEqual([
      ['cover', 1],
      ['photos', 3],
      ['plans', FILES_OF_AN_OPEN_FIELD],
    ])
  })

  test('the number a form field says wins over the one of its column', () => {
    const form = siteForm([
      { kind: 'table-field', column: 'photos', maxFiles: 2 },
      { kind: 'table-field', column: 'plans', maxFiles: 250 },
      // A column that holds one file holds one, whatever the field says.
      { kind: 'table-field', column: 'cover', maxFiles: 5 },
    ])
    expect([...filesPerField(form, tables)]).toEqual([
      ['photos', 2],
      ['plans', 250],
      ['cover', 1],
    ])
  })

  test('a standalone attachment takes one file unless it says more, a signature its drawing', () => {
    const form = {
      fields: [
        { kind: 'standalone', name: 'note', inputType: 'long-text' },
        { kind: 'standalone', name: 'scan', inputType: 'attachment' },
        { kind: 'standalone', name: 'receipts', inputType: 'attachment', maxFiles: 12 },
        { kind: 'signature', name: 'agreement' },
        { kind: 'section' },
      ],
      submitTo: {},
    }
    expect([...filesPerField(form, undefined)]).toEqual([
      ['scan', 1],
      ['receipts', 12],
      ['agreement', 1],
    ])
  })
})

describe('a question the mapping sends to a file column', () => {
  const form = {
    fields: [
      { kind: 'standalone', name: 'front', inputType: 'attachment', maxFiles: 9 },
      { kind: 'standalone', name: 'views', inputType: 'attachment', maxFiles: 9 },
      { kind: 'standalone', name: 'plan_keys', inputType: 'short-text' },
    ],
    submitTo: {
      table: 'sites',
      mapping: { front: 'cover', views: 'photos', plan_keys: 'plans' },
    },
  }

  test('takes no more files than its column', () => {
    expect([...filesPerField(form, tables)]).toEqual([
      ['front', 1],
      ['views', 3],
    ])
  })

  test('names no more stored files than its column takes, a text question included', () => {
    expect(Object.fromEntries(namedFilesPerField(form, tables))).toEqual({
      front: 1,
      views: 3,
      plan_keys: FILES_OF_AN_OPEN_FIELD,
    })
  })
})

describe('filesPastNumber', () => {
  const takes = new Map([
    ['cover', 1],
    ['photos', 3],
  ])

  test('counts each entry sent, a name sent twice and a file kept included', () => {
    expect(filesPastNumber(takes, { photos: ['a', 'a', 'b'] })).toBeUndefined()
    expect(filesPastNumber(takes, { photos: ['a', 'a', 'a', 'a'] })).toEqual({
      field: 'photos',
      takes: 3,
    })
    const kept = [{ key: 'a' }, { key: 'b' }, { key: 'c' }, 'd']
    expect(filesPastNumber(takes, { photos: kept })?.field).toBe('photos')
  })

  test('names the first field past its number, in the order of the form', () => {
    const answers = { photos: ['a', 'b', 'c', 'd'], cover: ['a', 'b'] }
    expect(filesPastNumber(takes, answers)).toEqual({ field: 'cover', takes: 1 })
  })

  test('counts no empty entry, no missing answer and no field that takes no file', () => {
    expect(filesPastNumber(takes, { cover: ['a', '', null], notes: ['x', 'y'] })).toBeUndefined()
    expect(filesPastNumber(takes, { cover: 'a', photos: null })).toBeUndefined()
    expect(filesPastNumber(takes, {})).toBeUndefined()
  })
})
