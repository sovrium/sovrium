/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveFormBucket } from './app-form-bucket-service'

const tables = [
  {
    name: 'claims',
    fields: [
      { name: 'receipt', type: 'single-attachment', bucket: 'receipts' },
      { name: 'photos', type: 'multiple-attachments' },
    ],
  },
]

const form = {
  fields: [
    { kind: 'table-field', column: 'photos' },
    { kind: 'standalone', name: 'scan', inputType: 'attachment' },
    { kind: 'standalone', name: 'note', inputType: 'attachment' },
  ],
  submitTo: { table: 'claims', mapping: { scan: 'receipt' } },
}

describe('resolveFormBucket', () => {
  const app = { tables, buckets: [{ name: 'inbox' }, { name: 'receipts' }] }

  test("sends a mapped question's files to its column's bucket", () => {
    expect(resolveFormBucket(app, form, 'scan')).toBe('receipts')
  })

  test("sends a table-bound question's files to the bucket its column names", () => {
    const bound = { ...form, fields: [{ kind: 'table-field', column: 'receipt' }] }
    expect(resolveFormBucket(app, bound, 'receipt')).toBe('receipts')
  })

  test('sends the files of a column naming no bucket to the built-in one, bound or mapped', () => {
    expect(resolveFormBucket(app, form, 'photos')).toBe('system')
    const mapped = { ...form, submitTo: { table: 'claims', mapping: { note: 'photos' } } }
    expect(resolveFormBucket(app, mapped, 'note')).toBe('system')
  })

  test("sends the files of a question filling no column to the app's first bucket, else to the built-in one", () => {
    expect(resolveFormBucket(app, form, 'note')).toBe('inbox')
    expect(resolveFormBucket({ tables }, form, 'note')).toBe('system')
  })
})
