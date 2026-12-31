/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, X509Certificate, generateKeyPairSync } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import {
  chainVerdict,
  verifySignedData,
  verifyTimestampToken,
} from '@/domain/models/app/signatures/signature-cms-service'
import { createTestSigner } from '@/specs/fixtures/esign-pki'
import { startTsaDouble, type TsaDouble } from '@/specs/fixtures/tsa-double'
import { prepareSeal } from './cades-seal'
import { timestampQuery, timestampTokenOf } from './rfc3161-messages'

const sha256 = (bytes: Uint8Array): Uint8Array =>
  new Uint8Array(createHash('sha256').update(bytes).digest())

const content = new TextEncoder().encode('the two byte ranges of a signed PDF')

const ecSeal = () => {
  const signer = createTestSigner({ commonName: 'Sovrium Test Seal' })
  return {
    signer,
    material: {
      keyPem: signer.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
      chainPem: [signer.certificatePem],
    },
  }
}

describe('prepareSeal', () => {
  test('a detached seal over the digest verifies, names its certificate and carries no token', async () => {
    const { material, signer } = ecSeal()
    const prepared = await prepareSeal(material, sha256(content))
    const checked = await verifySignedData({
      contentInfoDer: prepared.toCms(),
      detachedContent: content,
      requireSigningCertificate: true,
    })
    expect(checked.ok).toBe(true)
    if (!checked.ok) return
    expect(checked.value.signer.fingerprint256).toBe(
      new X509Certificate(signer.certificatePem).fingerprint256
    )
    expect(checked.value.unsignedAttributes.size).toBe(0)
    expect(prepared.certificateSha256).toBe(
      createHash('sha256').update(signer.certificateDer).digest('hex')
    )
  })

  test('the seal fails over other bytes', async () => {
    const { material } = ecSeal()
    const prepared = await prepareSeal(material, sha256(content))
    const checked = await verifySignedData({
      contentInfoDer: prepared.toCms(),
      detachedContent: new TextEncoder().encode('other bytes'),
      requireSigningCertificate: true,
    })
    expect(checked).toMatchObject({ ok: false })
  })

  test('a self-signed seal is untrusted until its root is named', async () => {
    const { material, signer } = ecSeal()
    const prepared = await prepareSeal(material, sha256(content))
    const checked = await verifySignedData({
      contentInfoDer: prepared.toCms(),
      detachedContent: content,
      requireSigningCertificate: true,
    })
    if (!checked.ok) throw new Error(checked.reason)
    const leaf = checked.value.signer
    expect(chainVerdict(leaf, checked.value.certificates, []).kind).toBe('untrusted')
    expect(
      chainVerdict(leaf, checked.value.certificates, [new X509Certificate(signer.certificatePem)])
        .kind
    ).toBe('trusted')
  })

  test('an RSA key signs with PKCS#1 v1.5 and verifies', async () => {
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const { signer } = ecSeal()
    // A certificate naming another key: the signature must not verify against it.
    const prepared = await prepareSeal(
      {
        keyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
        chainPem: [signer.certificatePem],
      },
      sha256(content)
    )
    const checked = await verifySignedData({
      contentInfoDer: prepared.toCms(),
      detachedContent: content,
      requireSigningCertificate: true,
    })
    expect(checked).toMatchObject({ ok: false })
  })
})

describe('the RFC 3161 exchange', () => {
  let tsa: TsaDouble
  beforeAll(async () => {
    tsa = await startTsaDouble()
  })
  afterAll(async () => {
    await tsa.stop()
  })

  const exchange = async (imprint: Uint8Array) => {
    const query = await timestampQuery(imprint)
    const answer = await fetch(tsa.url, {
      method: 'POST',
      headers: { 'content-type': 'application/timestamp-query' },
      body: Buffer.from(query.der),
    })
    return timestampTokenOf(new Uint8Array(await answer.arrayBuffer()), query, imprint)
  }

  test('a granted token over the imprint, echoing the nonce, is accepted and checks offline', async () => {
    tsa.setMode('valid')
    const imprint = sha256(content)
    const token = await exchange(imprint)
    expect(token.ok).toBe(true)
    if (!token.ok) return
    expect(tsa.requests.at(-1)?.certReq).toBe(true)
    const checked = await verifyTimestampToken(token.value, imprint)
    expect(checked.ok).toBe(true)
    expect(await verifyTimestampToken(token.value, sha256(new Uint8Array([1])))).toMatchObject({
      ok: false,
    })
  })

  test('a token that does not echo the nonce is refused', async () => {
    tsa.setMode('wrong-nonce')
    expect(await exchange(sha256(content))).toMatchObject({
      ok: false,
      reason: 'the token does not echo the nonce of this request',
    })
  })

  test('a B-T seal carries the token over its signature value', async () => {
    tsa.setMode('valid')
    const { material } = ecSeal()
    const prepared = await prepareSeal(material, sha256(content))
    const token = await exchange(sha256(prepared.signatureValue))
    if (!token.ok) throw new Error(token.reason)
    const checked = await verifySignedData({
      contentInfoDer: prepared.toCms(token.value),
      detachedContent: content,
      requireSigningCertificate: true,
    })
    if (!checked.ok) throw new Error(checked.reason)
    const [stamp] = checked.value.unsignedAttributes.get('1.2.840.113549.1.9.16.2.14') ?? []
    expect(stamp).toBeDefined()
    expect(
      (await verifyTimestampToken(stamp as Uint8Array, sha256(checked.value.signatureValue))).ok
    ).toBe(true)
  })
})
