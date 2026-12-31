/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import {
  isRestorableFileRow,
  planArchivedUploads,
  readSourceCatalog,
  type SourceCatalog,
} from './sqlite-to-postgres-uploads'

const catalog = (input: {
  readonly settled?: Readonly<Record<string, string>>
  readonly claimed?: readonly string[]
  readonly owed?: readonly string[]
}): SourceCatalog => ({
  settled: new Map(Object.entries(input.settled ?? {})),
  claimed: new Set(input.claimed ?? []),
  owed: new Set(input.owed ?? []),
})

describe('isRestorableFileRow', () => {
  test('a claim, sent or not, is not a file a restore copies', () => {
    expect(isRestorableFileRow('claim:local:0d6c2f8e-41a7-4b9e-9f3a-6c5d2e1b7a90')).toBe(false)
    expect(isRestorableFileRow('claim:local:0d6c2f8e-41a7-4b9e-9f3a-6c5d2e1b7a90:sent')).toBe(false)
  })

  test('a settled row of every provider is', () => {
    expect(isRestorableFileRow('local')).toBe(true)
    expect(isRestorableFileRow('s3')).toBe(true)
    expect(isRestorableFileRow('bytea')).toBe(true)
  })
})

describe('planArchivedUploads', () => {
  test('a settled key is restored, even when it is also owed a delete', () => {
    const plan = planArchivedUploads(
      ['invoice.pdf', 'reupload.pdf'],
      catalog({
        settled: { 'invoice.pdf': 'local', 'reupload.pdf': 'local' },
        owed: ['reupload.pdf'],
      })
    )
    expect(plan).toEqual({
      restored: ['invoice.pdf', 'reupload.pdf'],
      leftBehind: [],
      undescribed: [],
      missing: undefined,
    })
  })

  test('a key only a claim or only an owed delete describes is left behind', () => {
    const plan = planArchivedUploads(
      ['quote.pdf', 'payslip.pdf'],
      catalog({ claimed: ['quote.pdf'], owed: ['payslip.pdf'] })
    )
    expect(plan.restored).toEqual([])
    expect(plan.leftBehind).toEqual(['quote.pdf', 'payslip.pdf'])
    expect(plan.undescribed).toEqual([])
  })

  test('every key nothing describes is undescribed, apart from the left-behind ones', () => {
    const plan = planArchivedUploads(
      ['stray.pdf', 'late-scan.pdf', 'quote.pdf'],
      catalog({ claimed: ['quote.pdf'] })
    )
    expect(plan.undescribed).toEqual(['stray.pdf', 'late-scan.pdf'])
    expect(plan.leftBehind).toEqual(['quote.pdf'])
    expect(plan.restored).toEqual([])
  })

  test('each archived key lands in exactly one class', () => {
    const keys = ['invoice.pdf', 'quote.pdf', 'payslip.pdf', 'stray.pdf']
    const plan = planArchivedUploads(
      keys,
      catalog({
        settled: { 'invoice.pdf': 'local' },
        claimed: ['quote.pdf'],
        owed: ['payslip.pdf'],
      })
    )
    const classified = [...plan.restored, ...plan.leftBehind, ...plan.undescribed]
    expect(classified.toSorted()).toEqual(keys.toSorted())
  })

  test('a settled local row with no file is named as missing', () => {
    const plan = planArchivedUploads([], catalog({ settled: { 'invoice.pdf': 'local' } }))
    expect(plan.missing).toBe('invoice.pdf')
  })

  test('a settled row of another provider with no file is not missing', () => {
    const plan = planArchivedUploads([], catalog({ settled: { 'remote.pdf': 's3' } }))
    expect(plan.missing).toBeUndefined()
  })

  test('a claim with no file asks for nothing', () => {
    expect(planArchivedUploads([], catalog({ claimed: ['quote.pdf'] }))).toEqual({
      restored: [],
      leftBehind: [],
      undescribed: [],
      missing: undefined,
    })
  })

  test('a staging file is skipped, never undescribed', () => {
    const staging = 'docs/.sovrium-staging-0d6c2f8e-41a7-4b9e-9f3a-6c5d2e1b7a90'
    const plan = planArchivedUploads([staging], catalog({}))
    expect(plan).toEqual({
      restored: [],
      leftBehind: [],
      undescribed: [],
      missing: undefined,
    })
  })
})

describe('readSourceCatalog', () => {
  test("reads a backup's settled rows, claims and owed deletes, on any store", () => {
    const sqlite = new Database(':memory:')
    try {
      sqlite.run(
        'CREATE TABLE system_file_storage_metadata (key TEXT NOT NULL, storage_provider TEXT NOT NULL)'
      )
      sqlite.run('CREATE TABLE system_owed_object_deletes (store TEXT, key TEXT)')
      sqlite.run(
        `INSERT INTO system_file_storage_metadata VALUES
           ('invoice.pdf', 'local'), ('quote.pdf', 'claim:local:t1:sent'), ('draft.pdf', 'claim:local:t2')`
      )
      sqlite.run(
        `INSERT INTO system_owed_object_deletes VALUES ('local:/old', 'payslip.pdf'), ('s3:bucket', 'scan.pdf')`
      )
      const source = readSourceCatalog(sqlite)
      expect([...source.settled]).toEqual([['invoice.pdf', 'local']])
      expect([...source.claimed].toSorted()).toEqual(['draft.pdf', 'quote.pdf'])
      expect([...source.owed].toSorted()).toEqual(['payslip.pdf', 'scan.pdf'])
    } finally {
      sqlite.close()
    }
  })

  test('a backup without the tables describes nothing', () => {
    const sqlite = new Database(':memory:')
    try {
      expect(readSourceCatalog(sqlite)).toEqual(catalog({}))
    } finally {
      sqlite.close()
    }
  })
})
