/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { enrichRecordWithAttachmentUrls } from './attachment-url-enricher'
import type { App } from '@/domain/models/app'
import type { TransformedRecord } from '@/domain/models/app/tables/record-transformer-service'

/**
 * A value an earlier release stored with a link and no key is signed from the
 * key its link names, but only when that link is the relative files link of
 * the column's OWN bucket: a stored link never reaches further than a bare key
 * written to the column may.
 */

const app = {
  name: 'contracts-app',
  buckets: [{ name: 'documents' }, { name: 'payroll' }, { name: 'gallery', public: true }],
  tables: [
    {
      id: 1,
      name: 'contracts',
      fields: [
        { id: 1, name: 'file', type: 'single-attachment', bucket: 'documents' },
        { id: 2, name: 'annexes', type: 'multiple-attachments', bucket: 'documents' },
        { id: 3, name: 'cover', type: 'single-attachment', bucket: 'gallery' },
      ],
    },
  ],
} as unknown as App

const KEY = '0b9e7c34-5a1d-4f2e-8c3b-2d6e9a1f4c70-lease-2026.pdf'
const linkOnly = (url: string) => ({ url, name: 'lease-2026.pdf', size: 12, mimeType: 'x' })

const enrich = (fields: TransformedRecord['fields']) =>
  enrichRecordWithAttachmentUrls(
    { id: '1', fields, createdAt: 'c', updatedAt: 'u' },
    {
      app,
      tableName: 'contracts',
      origin: 'https://contracts.example',
      env: { AUTH_SECRET: 'a-test-secret-of-at-least-thirty-two-chars' },
      now: Date.UTC(2026, 10, 25),
    }
  ).fields as Readonly<Record<string, unknown>>

/** One enriched single-attachment value. */
const single = (value: unknown): Readonly<Record<string, unknown>> =>
  value as Readonly<Record<string, unknown>>

describe('a link-only attachment value', () => {
  test('naming the column bucket gains its key and a signed link on that bucket', () => {
    const file = single(enrich({ file: linkOnly(`/api/buckets/documents/files/${KEY}`) })['file'])
    expect(file['key']).toBe(KEY)
    expect(file['name']).toBe('lease-2026.pdf')
    expect(String(file['signedUrl'])).toStartWith(
      'https://contracts.example/api/buckets/documents/signed?'
    )
    expect(new URL(String(file['signedUrl'])).searchParams.get('path')).toBe(KEY)
  })

  test('naming another bucket is left untouched', () => {
    const value = linkOnly(`/api/buckets/payroll/files/${KEY}`)
    expect(enrich({ file: value })['file']).toEqual(value)
  })

  test('given as an absolute URL is left untouched, even on the column bucket', () => {
    const value = linkOnly(`https://elsewhere.example/api/buckets/documents/files/${KEY}`)
    expect(enrich({ file: value })['file']).toEqual(value)
  })

  test('given as a signed link is left untouched: only the files link names a key', () => {
    const value = linkOnly(`/api/buckets/documents/signed?path=${KEY}&token=t`)
    expect(enrich({ file: value })['file']).toEqual(value)
  })

  test('in a public bucket keeps the link it already works with', () => {
    const value = linkOnly(`/api/buckets/gallery/files/${KEY}`)
    expect(enrich({ cover: value })['cover']).toEqual(value)
  })

  test('with no link at all is left untouched', () => {
    const value = { name: 'lease-2026.pdf' }
    expect(enrich({ file: value })['file']).toEqual(value)
  })
})

describe('an attachment value with a key and a link to another bucket', () => {
  const filed = { key: KEY, ...linkOnly(`/api/buckets/payroll/files/${KEY}`) }

  test('keeps the link and is given no signed one, whatever the bucket of the column', () => {
    expect(single(enrich({ file: filed })['file'])).toEqual(filed)
    expect(single(enrich({ cover: filed })['cover'])).toEqual(filed)
  })

  test('loses a signed link it was stored with, which names the bucket of the column', () => {
    const echoed = {
      ...filed,
      signedUrl: '/api/buckets/documents/signed?x',
      signedUrlExpiresAt: 'e',
    }
    expect(single(enrich({ file: echoed })['file'])).toEqual(filed)
  })

  test('is told apart file by file in a list', () => {
    const own = { key: KEY, ...linkOnly(`/api/buckets/documents/files/${KEY}`) }
    const [kept, signed] = enrich({ annexes: [filed, own] as never })['annexes'] as readonly {
      readonly signedUrl?: string
    }[]
    expect(kept).toEqual(filed as never)
    expect(signed?.signedUrl).toContain('/api/buckets/documents/signed')
  })
})

describe('a multiple-attachments value made of metadata objects', () => {
  test('signs every entry carrying a key, and every own-bucket link-only entry', () => {
    const annexes = enrich({
      annexes: [
        { key: 'a-floor-plan.pdf', url: '/api/buckets/documents/files/a-floor-plan.pdf' },
        linkOnly(`/api/buckets/documents/files/${KEY}`),
        linkOnly(`/api/buckets/payroll/files/${KEY}`),
      ],
    })['annexes'] as readonly Readonly<Record<string, unknown>>[]
    expect(annexes.map((entry) => entry['key'])).toEqual(['a-floor-plan.pdf', KEY, undefined])
    expect(annexes.map((entry) => typeof entry['signedUrl'])).toEqual([
      'string',
      'string',
      'undefined',
    ])
  })
})
