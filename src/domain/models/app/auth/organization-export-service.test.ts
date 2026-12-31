/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  exportFileName,
  fieldsWithPlaces,
  filesNamedBy,
  placeOfFile,
} from './organization-export-service'
import type { App, Table } from '@/domain/models/app'

const table = {
  id: 1,
  name: 'projects',
  fields: [
    { id: 1, name: 'title', type: 'single-line-text' },
    { id: 2, name: 'brief', type: 'single-attachment', bucket: 'documents' },
    { id: 3, name: 'photos', type: 'multiple-attachments' },
    { id: 4, name: 'signed', type: 'signature' },
  ],
} as unknown as Table
const app = {
  name: 'agency',
  buckets: [{ name: 'documents' }],
  tables: [table],
} as unknown as App

const fields = {
  title: 'Quartzite',
  brief: { key: 'k/brief.txt', name: 'The brief.txt', signedUrl: 'https://x', size: 4 },
  photos: [{ key: 'one.png', url: '/api/buckets/system/files/one.png' }, { key: 'withheld.png' }],
  signed: JSON.stringify({ image: 'signatures/s1.png', name: 'Lea' }),
}

describe('filesNamedBy', () => {
  test('names each attachment served with its link, and the image of a signature', () => {
    const named = filesNamedBy(app, table, fields, false)
    expect(named.map(({ key, name }) => [key, name])).toEqual([
      ['k/brief.txt', 'The brief.txt'],
      ['one.png', 'one.png'],
      ['signatures/s1.png', 's1.png'],
    ])
    expect(named[0]?.bucket).toBe('documents')
  })

  test('the operator takes the one served without its link too', () => {
    const keys = filesNamedBy(app, table, fields, true).map(({ key }) => key)
    expect(keys).toContain('withheld.png')
  })

  test('an empty record and a field the table does not declare name nothing', () => {
    expect(
      filesNamedBy(app, table, { brief: null, photos: [], other: { key: 'x' } }, true)
    ).toEqual([])
  })
})

describe('fieldsWithPlaces', () => {
  const places = new Map([
    ['k/brief.txt', 'files/1-The brief.txt'],
    ['signatures/s1.png', 'files/2-s1.png'],
  ])
  const placed = fieldsWithPlaces(table, fields, (key) => places.get(key))

  test('says the place of each file instead of its links and its storage key', () => {
    expect(placed['brief']).toEqual({
      name: 'The brief.txt',
      size: 4,
      file: 'files/1-The brief.txt',
    })
    expect(placed['signed']).toEqual({ image: 'files/2-s1.png', name: 'Lea' })
    expect(JSON.stringify(placed)).not.toMatch(/https:|\/api\/buckets|"key"/)
  })

  test('a file that is not in the archive says so', () => {
    expect(placed['photos']).toEqual([
      { name: 'one.png', file: null },
      { name: 'withheld.png', file: null },
    ])
  })

  test('every other field is untouched', () => {
    expect(placed['title']).toBe('Quartzite')
  })
})

describe('placeOfFile', () => {
  test.each([
    ['devis été.pdf', 'files/3-devis été.pdf'],
    ['../../etc/passwd', 'files/3-passwd'],
    ['a\\b\\c.txt', 'files/3-c.txt'],
    ['what?.txt', 'files/3-what-.txt'],
    ['..', 'files/3-file'],
    ['', 'files/3-file'],
  ])('%s is kept as %s', (name, place) => {
    expect(placeOfFile(3, name)).toBe(place)
  })

  test('a long name keeps its end, where its type is said', () => {
    expect(placeOfFile(1, `${'a'.repeat(400)}.pdf`)).toMatch(/^files\/1-a{116}\.pdf$/)
  })
})

describe('exportFileName', () => {
  test.each([
    ['Atelier Général "Nord"', 'atelier-general-nord-export.zip'],
    ['株式会社', 'organisation-export.zip'],
  ])('%s downloads as %s', (name, file) => {
    expect(exportFileName(name)).toBe(file)
  })
})
