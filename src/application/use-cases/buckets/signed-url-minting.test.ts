/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { verifySignedUrl } from '@/domain/models/app/buckets/signed-url-service'
import { mintSignedUrl, resolveExpiresIn, resolveSignBucket } from './signed-url-minting'
import type { App } from '@/domain/models/app'

const SECRET = 'test-signing-secret-that-is-long-enough'
const NOW = Date.UTC(2026, 9, 7, 9, 0, 0)

describe('mintSignedUrl', () => {
  test('a download URL is root-relative with no origin, and verifies for its claims', () => {
    const { signedUrl, expiresAt } = mintSignedUrl(
      { bucket: 'system', path: 'reports/q3.pdf', operation: 'download', expiresInSeconds: 600 },
      { secret: SECRET, now: NOW, origin: '' }
    )
    const url = new URL(signedUrl, 'http://sovrium.invalid')
    expect(signedUrl.startsWith('/api/buckets/system/signed?')).toBe(true)
    expect(url.searchParams.get('op')).toBe('download')
    expect(url.searchParams.get('ct')).toBeNull()
    expect(expiresAt).toBe(new Date(NOW + 600_000).toISOString())
    const claims = {
      bucket: 'system',
      path: 'reports/q3.pdf',
      operation: 'download' as const,
      expires: NOW + 600_000,
    }
    expect(verifySignedUrl(SECRET, claims, url.searchParams.get('token') ?? '')).toBe(true)
  })

  test('an upload URL carries its bound type and size, and names no signer when there is none', () => {
    const constraints = { contentType: 'text/plain', maxSize: 1024 }
    const { signedUrl } = mintSignedUrl(
      {
        bucket: 'system',
        path: 'inbox/note.txt',
        operation: 'upload',
        expiresInSeconds: 900,
        constraints,
      },
      { secret: SECRET, now: NOW, origin: 'https://app.example.com' }
    )
    const url = new URL(signedUrl)
    expect(url.origin).toBe('https://app.example.com')
    expect(url.pathname).toBe('/api/buckets/system/signed')
    expect(url.searchParams.get('ct')).toBe('text/plain')
    expect(url.searchParams.get('max')).toBe('1024')
    expect(url.searchParams.has('by')).toBe(false)
    const claims = {
      bucket: 'system',
      path: 'inbox/note.txt',
      operation: 'upload' as const,
      expires: NOW + 900_000,
      constraints,
    }
    expect(verifySignedUrl(SECRET, claims, url.searchParams.get('token') ?? '')).toBe(true)
    // A holder who relaxes the size in the query no longer matches the token.
    const relaxed = { ...claims, constraints: { ...constraints, maxSize: 10_000_000 } }
    expect(verifySignedUrl(SECRET, relaxed, url.searchParams.get('token') ?? '')).toBe(false)
  })

  test('an upload URL signed by a person names them', () => {
    const { signedUrl } = mintSignedUrl(
      {
        bucket: 'system',
        path: 'inbox/note.txt',
        operation: 'upload',
        expiresInSeconds: 900,
        constraints: { contentType: '', maxSize: 1024, uploadedBy: 'u1' },
      },
      { secret: SECRET, now: NOW, origin: '' }
    )
    expect(new URL(signedUrl, 'http://sovrium.invalid').searchParams.get('by')).toBe('u1')
  })
})

describe('resolveExpiresIn', () => {
  test('one hour when nothing is asked', () => {
    expect(resolveExpiresIn(undefined)).toBe(3600)
    expect(resolveExpiresIn(null)).toBe(3600)
  })

  test('accepts one minute to seven days, and refuses the rest', () => {
    expect(resolveExpiresIn(60)).toBe(60)
    expect(resolveExpiresIn(604_800)).toBe(604_800)
    expect(resolveExpiresIn(59)).toBeUndefined()
    expect(resolveExpiresIn(604_801)).toBeUndefined()
    expect(resolveExpiresIn('600')).toBeUndefined()
  })
})

describe('resolveSignBucket', () => {
  test('a declared bucket, else the private system bucket, else nothing', () => {
    const app = { name: 'desk', buckets: [{ name: 'invoices' }] } as unknown as App
    expect(resolveSignBucket(app, 'invoices')?.name).toBe('invoices')
    expect(resolveSignBucket(app, 'system')).toEqual({ name: 'system', public: false })
    expect(resolveSignBucket(app, 'other')).toBeUndefined()
  })
})
