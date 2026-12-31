/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { signSignedUrl, signedUrlPayload, verifySignedUrl } from './signed-url-service'
import type { SignedUrlClaims } from './signed-url-service'

const SECRET = 'secret'

const download: SignedUrlClaims = {
  bucket: 'team',
  path: 'report.pdf',
  operation: 'download',
  expires: 1,
}

describe('signedUrlPayload', () => {
  test('encodes the claims as one JSON array in a fixed order', () => {
    expect(signedUrlPayload(download)).toBe('["team","report.pdf","download",1,null,null]')
  })

  test('binds the upload constraints of an upload', () => {
    const upload: SignedUrlClaims = {
      ...download,
      operation: 'upload',
      constraints: { contentType: 'text/csv', maxSize: 64 },
    }
    expect(signedUrlPayload(upload)).toBe('["team","report.pdf","upload",1,"text/csv",64]')
  })

  test('binds the signer of an upload as a trailing field', () => {
    const upload: SignedUrlClaims = {
      ...download,
      operation: 'upload',
      constraints: { contentType: 'text/csv', maxSize: 64, uploadedBy: 'user-mia' },
    }
    expect(signedUrlPayload(upload)).toBe(
      '["team","report.pdf","upload",1,"text/csv",64,"user-mia"]'
    )
  })

  test('ignores constraints handed to a download', () => {
    const withConstraints: SignedUrlClaims = {
      ...download,
      constraints: { contentType: 'text/csv', maxSize: 64 },
    }
    expect(signedUrlPayload(withConstraints)).toBe(signedUrlPayload(download))
  })

  test('binds the scope of a scoped download as a trailing field', () => {
    expect(signedUrlPayload({ ...download, scope: 'automation' })).toBe(
      '["team","report.pdf","download",1,null,null,"automation"]'
    )
  })

  test('binds the display of an inline download as a tagged trailing pair', () => {
    expect(signedUrlPayload({ ...download, display: 'inline' })).toBe(
      '["team","report.pdf","download",1,null,null,["display","inline"]]'
    )
  })

  test('ignores a display handed to an upload', () => {
    const upload: SignedUrlClaims = {
      ...download,
      operation: 'upload',
      constraints: { contentType: '', maxSize: 1 },
    }
    expect(signedUrlPayload({ ...upload, display: 'inline' })).toBe(signedUrlPayload(upload))
  })

  test('ignores a scope handed to an upload', () => {
    const upload: SignedUrlClaims = {
      ...download,
      operation: 'upload',
      constraints: { contentType: 'text/csv', maxSize: 64 },
    }
    expect(signedUrlPayload({ ...upload, scope: 'automation' })).toBe(signedUrlPayload(upload))
  })

  test('keeps a path containing the old separator inside its own field', () => {
    const forgedPathDownload: SignedUrlClaims = {
      ...download,
      path: 'report.pdf|upload|99999999999999',
    }
    const upload: SignedUrlClaims = {
      bucket: 'team',
      path: 'report.pdf',
      operation: 'upload',
      expires: 99_999_999_999_999,
      constraints: { contentType: 'download', maxSize: 1 },
    }
    expect(signedUrlPayload(forgedPathDownload)).not.toBe(signedUrlPayload(upload))
  })
})

describe('signSignedUrl / verifySignedUrl', () => {
  const token = signSignedUrl(SECRET, download)

  test('mints 64 lowercase hex characters', () => {
    expect(token).toMatch(/^[0-9a-f]{64}$/)
  })

  test('the minted token verifies for the same claims', () => {
    expect(verifySignedUrl(SECRET, download, token)).toBe(true)
  })

  test('a download token for a key spelling an upload does not verify as that upload', () => {
    const plantedKey = 'report.pdf|upload|99999999999999'
    const plantedToken = signSignedUrl(SECRET, { ...download, path: plantedKey })
    const forgedUpload: SignedUrlClaims = {
      bucket: 'team',
      path: 'report.pdf',
      operation: 'upload',
      expires: 99_999_999_999_999,
      constraints: { contentType: 'download', maxSize: 1 },
    }
    expect(verifySignedUrl(SECRET, forgedUpload, plantedToken)).toBe(false)
  })

  test('a token minted over a `|`-joined payload does not verify', () => {
    const joined = createHmac('sha256', SECRET).update('team|report.pdf|download|1').digest('hex')
    expect(verifySignedUrl(SECRET, download, joined)).toBe(false)
  })

  test('a change to any claim refuses the token', () => {
    expect(verifySignedUrl(SECRET, { ...download, bucket: 'other' }, token)).toBe(false)
    expect(verifySignedUrl(SECRET, { ...download, path: 'other.pdf' }, token)).toBe(false)
    expect(verifySignedUrl(SECRET, { ...download, operation: 'upload' }, token)).toBe(false)
    expect(verifySignedUrl(SECRET, { ...download, expires: 2 }, token)).toBe(false)
  })

  test('relaxing an upload constraint refuses the token', () => {
    const upload: SignedUrlClaims = {
      ...download,
      operation: 'upload',
      constraints: { contentType: 'text/csv', maxSize: 64 },
    }
    const uploadToken = signSignedUrl(SECRET, upload)
    expect(verifySignedUrl(SECRET, upload, uploadToken)).toBe(true)
    expect(
      verifySignedUrl(
        SECRET,
        { ...upload, constraints: { contentType: '', maxSize: 64 } },
        uploadToken
      )
    ).toBe(false)
    expect(
      verifySignedUrl(
        SECRET,
        { ...upload, constraints: { contentType: 'text/csv', maxSize: 65 } },
        uploadToken
      )
    ).toBe(false)
  })

  test('re-attributing a signed upload, or dropping its signer, refuses the token', () => {
    const upload: SignedUrlClaims = {
      ...download,
      operation: 'upload',
      constraints: { contentType: 'text/csv', maxSize: 64, uploadedBy: 'user-mia' },
    }
    const uploadToken = signSignedUrl(SECRET, upload)
    expect(verifySignedUrl(SECRET, upload, uploadToken)).toBe(true)
    expect(
      verifySignedUrl(
        SECRET,
        {
          ...upload,
          constraints: { contentType: 'text/csv', maxSize: 64, uploadedBy: 'user-ines' },
        },
        uploadToken
      )
    ).toBe(false)
    expect(
      verifySignedUrl(
        SECRET,
        { ...upload, constraints: { contentType: 'text/csv', maxSize: 64 } },
        uploadToken
      )
    ).toBe(false)
  })

  test('a download token does not verify as the scoped download, nor the reverse', () => {
    const scoped: SignedUrlClaims = { ...download, scope: 'automation' }
    expect(verifySignedUrl(SECRET, scoped, token)).toBe(false)
    expect(verifySignedUrl(SECRET, download, signSignedUrl(SECRET, scoped))).toBe(false)
    expect(verifySignedUrl(SECRET, scoped, signSignedUrl(SECRET, scoped))).toBe(true)
  })

  test('a download token does not verify as the inline download, nor the reverse', () => {
    const inline: SignedUrlClaims = { ...download, display: 'inline' }
    expect(verifySignedUrl(SECRET, inline, token)).toBe(false)
    expect(verifySignedUrl(SECRET, download, signSignedUrl(SECRET, inline))).toBe(false)
    expect(verifySignedUrl(SECRET, inline, signSignedUrl(SECRET, inline))).toBe(true)
  })

  test('a different secret refuses the token', () => {
    expect(verifySignedUrl('another secret', download, token)).toBe(false)
  })

  test('a 64-character token that is not hex is refused without throwing', () => {
    const nonHex = 'z'.repeat(64)
    expect(() => verifySignedUrl(SECRET, download, nonHex)).not.toThrow()
    expect(verifySignedUrl(SECRET, download, nonHex)).toBe(false)
  })

  test('a 64-character token mixing hex and non-hex is refused without throwing', () => {
    expect(verifySignedUrl(SECRET, download, `${token.slice(0, 62)}zz`)).toBe(false)
  })

  test('the uppercase rendering of the minted token is refused', () => {
    expect(verifySignedUrl(SECRET, download, token.toUpperCase())).toBe(false)
  })

  test('a token of the wrong length is refused without throwing', () => {
    expect(verifySignedUrl(SECRET, download, token.slice(0, 63))).toBe(false)
    expect(verifySignedUrl(SECRET, download, `${token}0`)).toBe(false)
    expect(verifySignedUrl(SECRET, download, '')).toBe(false)
  })

  test('a different valid token is refused', () => {
    const other = `${token.slice(0, 63)}${token.endsWith('0') ? '1' : '0'}`
    expect(verifySignedUrl(SECRET, download, other)).toBe(false)
  })
})
