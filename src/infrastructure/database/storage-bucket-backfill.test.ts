/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  collectAttachmentColumns,
  collectFileReferenceColumns,
  recoverBinding,
} from './storage-bucket-backfill'
import type { App } from '@/domain/models/app'

describe('recoverBinding', () => {
  test('a bare key adopts the bucket its column declares', () => {
    expect(recoverBinding('abc-invoice.pdf', 'invoices')).toEqual({
      key: 'abc-invoice.pdf',
      bucket: 'invoices',
    })
  })

  test('a storeMetadata url is authoritative over the column', () => {
    // The url records where the object was actually published, which may
    // predate a later change to the column's declared bucket. Trusting the
    // column there would attribute the object to a bucket it never lived in.
    const cell = { filename: 'logo.png', url: '/api/buckets/brand-assets/files/uuid-logo.png' }
    expect(recoverBinding(cell, 'system')).toEqual({
      key: 'uuid-logo.png',
      bucket: 'brand-assets',
    })
  })

  test('reads a SQLite cell, where the metadata object arrives as TEXT', () => {
    const raw = JSON.stringify({ url: '/api/buckets/media/files/uuid-a.png' })
    expect(recoverBinding(raw, 'system')).toEqual({ key: 'uuid-a.png', bucket: 'media' })
  })

  test('a multi-segment key keeps every segment', () => {
    const cell = { url: '/api/buckets/public/files/nested/dir/logo.png' }
    expect(recoverBinding(cell, 'system')).toEqual({
      key: 'nested/dir/logo.png',
      bucket: 'public',
    })
  })

  test('recovers nothing from values that name no object', () => {
    // Each of these must stay dark rather than be attributed to a guess:
    // attributing an object to the wrong bucket would publish it there.
    expect(recoverBinding('', 'invoices')).toBeUndefined()
    expect(recoverBinding(undefined, 'invoices')).toBeUndefined()

    expect(recoverBinding(null, 'invoices')).toBeUndefined()
    expect(recoverBinding({ filename: 'a.png' }, 'invoices')).toBeUndefined()
    expect(recoverBinding({ url: 'https://cdn.example.com/a.png' }, 'invoices')).toBeUndefined()
    expect(recoverBinding({ url: '/api/buckets//files/a.png' }, 'invoices')).toBeUndefined()
    expect(recoverBinding([], 'invoices')).toBeUndefined()
  })

  test('a JSON-looking string that is not JSON is treated as a bare key', () => {
    expect(recoverBinding('{not-json', 'invoices')).toEqual({
      key: '{not-json',
      bucket: 'invoices',
    })
  })
})

describe('collectFileReferenceColumns', () => {
  const app = {
    name: 'quotes',
    buckets: [{ name: 'signatures' }],
    tables: [
      {
        id: 1,
        name: 'quotes',
        fields: [
          { id: 1, name: 'client', type: 'single-line-text' },
          { id: 2, name: 'scan', type: 'single-attachment' },
          { id: 3, name: 'client_signature', type: 'signature', bucket: 'signatures' },
        ],
      },
    ],
  } as unknown as App

  test("adds a signature column, in its field's bucket, to the attachment columns", () => {
    expect(collectAttachmentColumns(app).map((column) => column.column)).toEqual(['scan'])
    expect(
      collectFileReferenceColumns(app).map(({ column, bucket }) => ({ column, bucket }))
    ).toEqual([
      { column: 'scan', bucket: 'system' },
      { column: 'client_signature', bucket: 'signatures' },
    ])
  })
})
