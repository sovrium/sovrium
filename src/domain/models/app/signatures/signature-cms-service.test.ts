/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, X509Certificate } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { buildSignedData, createTestSigner } from '@/specs/fixtures/esign-pki'
import { chainVerdict, verifySignedData, verifyTimestampToken } from './signature-cms-service'

const content = new TextEncoder().encode('the signed byte ranges')
const digest = new Uint8Array(createHash('sha256').update(content).digest())

describe('verifySignedData', () => {
  const signer = createTestSigner({ commonName: 'Seal' })
  const detached = buildSignedData({ signer, detachedDigest: digest })

  test('a detached signature over the content verifies and names its signer', async () => {
    const checked = await verifySignedData({
      contentInfoDer: detached,
      detachedContent: content,
      requireSigningCertificate: true,
    })
    expect(checked.ok).toBe(true)
    if (checked.ok) expect(checked.value.signer.subject).toContain('CN=Seal')
  })

  test('the same signature over other bytes fails on its digest', async () => {
    const checked = await verifySignedData({
      contentInfoDer: detached,
      detachedContent: new TextEncoder().encode('other'),
      requireSigningCertificate: true,
    })
    expect(checked).toEqual({
      ok: false,
      reason: 'the message digest is not the SHA-256 of the signed content',
    })
  })

  test('bytes that are not a CMS fail with a reason, never a throw', async () => {
    const checked = await verifySignedData({
      contentInfoDer: Uint8Array.of(1, 2, 3),
      requireSigningCertificate: false,
    })
    expect(checked.ok).toBe(false)
  })
})

describe('chainVerdict', () => {
  test('a self-signed certificate is untrusted until named, then trusted', () => {
    const certificate = new X509Certificate(createTestSigner({ commonName: 'Root' }).certificatePem)
    expect(chainVerdict(certificate, [certificate], []).kind).toBe('untrusted')
    expect(chainVerdict(certificate, [], [certificate]).kind).toBe('trusted')
  })
})

describe('verifyTimestampToken', () => {
  test('a token from a certificate not allowed to stamp time is refused', async () => {
    const signer = createTestSigner({ commonName: 'Not a TSA' })
    const token = buildSignedData({
      signer,
      eContentType: '1.2.840.113549.1.9.16.1.4',
      encapsulated: content,
    })
    expect((await verifyTimestampToken(token, digest)).ok).toBe(false)
  })
})
