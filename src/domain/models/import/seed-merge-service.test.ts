/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { SEED_JSONL_THRESHOLD } from '@/domain/models/seed/seed-jsonl'
import { seedFilePath, withEarlierKeys, withEarlierRecords } from './seed-merge-service'
import type { PlannedSeedFile } from './seed-emission-service'

const record = (key: string) => ({ key, fields: { source_id: key } })
const file = (...keys: readonly string[]): PlannedSeedFile => ({
  table: 'contacts',
  format: 'yaml',
  path: seedFilePath('contacts', 'yaml'),
  mergeOn: ['source_id'],
  identity: 'source-id',
  records: keys.map(record),
})

describe('withEarlierRecords', () => {
  test('keeps the records of an earlier list, and replaces the ones it brings again', () => {
    const merged = withEarlierRecords(file('2', '3'), [
      { table: 'contacts', records: [record('1'), record('2')] },
      { table: 'deals', records: [record('9')] },
    ])
    expect(merged.records.map((one) => one.key)).toEqual(['1', '2', '3'])
  })

  test('is the file itself when nothing was there', () => {
    const planned = file('1')
    expect(withEarlierRecords(planned, [])).toBe(planned)
  })

  test('takes the format of a long file once the two are long together', () => {
    const many = Array.from({ length: SEED_JSONL_THRESHOLD }, (_, index) => record(`e${index}`))
    expect(withEarlierRecords(file('1'), [{ table: 'contacts', records: many }])).toMatchObject({
      format: 'jsonl',
      path: 'seed/import/contacts.jsonl',
    })
  })
})

const linking = (table: string, key: string, link: string): PlannedSeedFile => ({
  ...file(),
  table,
  records: [{ key, fields: { source_id: key, company: link } }],
})

describe('withEarlierKeys', () => {
  const adoptions = [{ table: 'contacts', from: 'name:ann', to: 'c-1' }]
  const earlier = [
    { table: 'contacts', records: [{ key: 'name-ann', fields: { source_id: 'name:ann' } }] },
  ]

  test('keeps the key a record had, and leads the links of the run to it', () => {
    const files = [file('c-1', 'c-2'), linking('deals', 'd-1', '@contacts.c-1')]
    const kept = withEarlierKeys(files, earlier, adoptions)
    expect(kept[0]?.records.map((one) => one.key)).toEqual(['name-ann', 'c-2'])
    expect(kept[0]?.records[0]?.fields).toEqual({ source_id: 'c-1' })
    expect(kept[1]?.records[0]?.fields['company']).toBe('@contacts.name-ann')
  })

  test('is the files themselves when every record has its key', () => {
    const files = [file('c-2')]
    expect(withEarlierKeys(files, earlier, [])).toBe(files)
  })
})
