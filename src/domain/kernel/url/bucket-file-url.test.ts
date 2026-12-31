/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { bucketFileKeysIn, parseBucketFileUrl } from './bucket-file-url'

describe('parseBucketFileUrl', () => {
  test.each([
    ['/api/buckets/docs/files/abc-a.pdf', { bucket: 'docs', key: 'abc-a.pdf' }],
    ['https://app.test/api/buckets/docs/files/abc-a.pdf', { bucket: 'docs', key: 'abc-a.pdf' }],
    ['/api/buckets/docs/files/a%20b.pdf?width=64#x', { bucket: 'docs', key: 'a b.pdf' }],
    ['/api/buckets/docs/files/nested/key.pdf', { bucket: 'docs', key: 'nested/key.pdf' }],
    ['/prefix/api/buckets/docs/files/k', { bucket: 'docs', key: 'k' }],
    [
      'https://app.test/api/buckets/vault/signed?path=abc-secret.pdf&op=download&token=t',
      { bucket: 'vault', key: 'abc-secret.pdf' },
    ],
    ['/api/buckets/vault/signed?op=download&path=a%2Fb.pdf', { bucket: 'vault', key: 'a/b.pdf' }],
  ])('%j addresses %j', (url, expected) => {
    expect(parseBucketFileUrl(url)).toEqual(expected)
  })

  test('keeps a malformed escape as written instead of throwing', () => {
    expect(parseBucketFileUrl('/api/buckets/docs/files/bad%E0%A4%A')).toEqual({
      bucket: 'docs',
      key: 'bad%E0%A4%A',
    })
  })

  test.each([
    '/a.pdf',
    'https://cdn.example.com/a.pdf',
    '/api/buckets/docs/files/',
    '/api/buckets/docs/signed?op=download',
    '/api/buckets/docs/signed?path=',
    'abc-plain-key.pdf',
    '',
  ])('%j addresses no stored file', (url) => {
    expect(parseBucketFileUrl(url)).toBeUndefined()
  })
})

describe('bucketFileKeysIn', () => {
  test('answers the key of every stored file a rich text shows or links', () => {
    expect(
      bucketFileKeysIn(
        '<p>Folded <a href="https://app.test/api/buckets/docs/files/plan.pdf?width=64">so</a></p>' +
          '<img src="/api/buckets/docs/files/a%20b%2Fc.png" alt="Plan">' +
          '<img src="/api/buckets/docs/signed?op=download&amp;path=signed.png&amp;token=t">'
      )
    ).toEqual(['plan.pdf', 'a b/c.png', 'signed.png'])
  })

  test('reads an address in single quotes or brackets, and a key holding one', () => {
    const keys = bucketFileKeysIn("<img src='/api/buckets/docs/files/one.png'>")
    expect(keys).toContain('one.png')
    expect(bucketFileKeysIn('![Plan](/api/buckets/docs/files/two.png)')).toContain('two.png')
    expect(bucketFileKeysIn('<img src="/api/buckets/docs/files/plan(1).png">')).toContain(
      'plan(1).png'
    )
  })

  test('answers nothing for a text showing no stored file', () => {
    expect(bucketFileKeysIn('')).toEqual([])
    expect(bucketFileKeysIn('<img src="https://cdn.example.com/a.png">')).toEqual([])
  })
})
