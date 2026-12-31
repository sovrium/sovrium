/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { linkToAnotherBucket } from './stored-file-link-service'

const link = '/api/buckets/website/files/k-invoice.pdf'

describe('linkToAnotherBucket', () => {
  test('gives the stored link naming another bucket, with a key or without', () => {
    expect(linkToAnotherBucket({ key: 'k-invoice.pdf', url: link }, 'system')).toBe(link)
    expect(linkToAnotherBucket({ url: link }, 'system')).toBe(link)
  })

  test('gives nothing for a link to the bucket of the column', () => {
    expect(linkToAnotherBucket({ url: link }, 'website')).toBeUndefined()
  })

  test('gives nothing for an outside address, a signed link, a bare key or no link', () => {
    expect(linkToAnotherBucket({ url: `https://files.example${link}` }, 'system')).toBeUndefined()
    const signed = '/api/buckets/website/signed?path=k-invoice.pdf&token=t'
    expect(linkToAnotherBucket({ url: signed }, 'system')).toBeUndefined()
    expect(linkToAnotherBucket('k-invoice.pdf', 'system')).toBeUndefined()
    expect(linkToAnotherBucket({ key: 'k-invoice.pdf' }, 'system')).toBeUndefined()
    expect(linkToAnotherBucket(null, 'system')).toBeUndefined()
  })
})
