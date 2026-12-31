/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the RFC 3161 TSA double: each mode answers the way a real
 * client would see it, and a `valid` token verifies cryptographically (in
 * process always; with `openssl ts -verify` too when the binary is present).
 */

import { randomBytes, verify, X509Certificate } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SignedData } from '@peculiar/asn1-cms'
import { AsnConvert, OctetString } from '@peculiar/asn1-schema'
import { MessageImprint, TimeStampReq, TimeStampResp, TSTInfo } from '@peculiar/asn1-tsp'
import { AlgorithmIdentifier } from '@peculiar/asn1-x509'
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { OID, sha256, toArrayBuffer } from './esign-pki'
import { startTsaDouble, tsaImprintHex, type TsaDouble } from './tsa-double'

/**
 * One test here runs the real `openssl`.
 * Bun's default of 5 s runs out on a busy machine.
 */
setDefaultTimeout(30_000)

const doubles: TsaDouble[] = []

afterEach(async () => {
  for (const tsa of doubles.splice(0)) await tsa.stop()
})

const start = async (...args: Parameters<typeof startTsaDouble>): Promise<TsaDouble> => {
  const tsa = await startTsaDouble(...args)
  doubles.push(tsa)
  return tsa
}

const query = (imprint: Uint8Array, nonce: Uint8Array): Uint8Array<ArrayBuffer> =>
  new Uint8Array(
    AsnConvert.serialize(
      new TimeStampReq({
        version: 1,
        messageImprint: new MessageImprint({
          hashAlgorithm: new AlgorithmIdentifier({ algorithm: OID.sha256 }),
          hashedMessage: new OctetString(imprint),
        }),
        nonce: toArrayBuffer(nonce),
        certReq: true,
      })
    )
  )

const post = (url: string, body: Uint8Array<ArrayBuffer>, init?: RequestInit): Promise<Response> =>
  fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/timestamp-query' },
    body,
    redirect: 'error',
    ...init,
  })

const derLength = (n: number): Uint8Array =>
  n < 0x80
    ? Uint8Array.of(n)
    : n < 0x1_00
      ? Uint8Array.of(0x81, n)
      : Uint8Array.of(0x82, n >> 8, n & 0xff)

const nonce = (): Uint8Array => {
  const bytes = new Uint8Array(randomBytes(8))
  bytes[0] = (bytes[0]! & 0x7f) | 0x01
  return bytes
}

const decode = (der: ArrayBuffer) => {
  const resp = AsnConvert.parse(der, TimeStampResp)
  const signedData = AsnConvert.parse(resp.timeStampToken!.content, SignedData)
  const eContent = new Uint8Array(signedData.encapContentInfo.eContent!.single!.buffer)
  return { resp, signedData, eContent, tst: AsnConvert.parse(eContent, TSTInfo) }
}

const data = new TextEncoder().encode('the signature value being timestamped')
const imprint = sha256(data)

describe('startTsaDouble', () => {
  test('valid: echoes the nonce and the imprint, and the token verifies', async () => {
    const tsa = await start()
    const n = nonce()
    const res = await post(tsa.url, query(imprint, n))
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('application/timestamp-reply')
    const { resp, signedData, eContent, tst } = decode(await res.arrayBuffer())
    expect(resp.status.status).toBe(0)
    expect(Buffer.from(tst.nonce!).equals(Buffer.from(n))).toBe(true)
    expect(Buffer.from(tst.messageImprint.hashedMessage.buffer).equals(Buffer.from(imprint))).toBe(
      true
    )

    // messageDigest covers the TSTInfo, and the signature covers the signed attributes.
    const signerInfo = signedData.signerInfos[0]!
    const attrs = signerInfo.signedAttrs!
    const digestAttr = attrs.find((a) => a.attrType === OID.messageDigest)!
    const digest = AsnConvert.parse(digestAttr.attrValues[0]!, OctetString)
    expect(Buffer.from(digest.buffer).equals(Buffer.from(sha256(eContent)))).toBe(true)
    // The signer signed the attributes as a DER SET OF (tag 0x31), not as [0].
    const body = Buffer.concat(attrs.map((a) => new Uint8Array(AsnConvert.serialize(a))))
    const setOf = new Uint8Array(Buffer.concat([Uint8Array.of(0x31), derLength(body.length), body]))
    const cert = new X509Certificate(tsa.certificatePem)
    expect(
      verify(
        'sha256',
        setOf,
        { key: cert.publicKey, dsaEncoding: 'der' },
        new Uint8Array(signerInfo.signature.buffer)
      )
    ).toBe(true)
    expect(tsa.requests).toHaveLength(1)
    expect(tsa.requests[0]!.imprintHex).toBe(tsaImprintHex(data))
    expect(tsa.requests[0]!.nonceHex).toBe(Buffer.from(n).toString('hex'))
  })

  test('valid: the token passes openssl ts -verify when openssl is present', async () => {
    const openssl = Bun.which('openssl')
    if (openssl === null) return // the in-process check above is the binding one
    const tsa = await start()
    const res = await post(tsa.url, query(imprint, nonce()))
    const dir = mkdtempSync(join(tmpdir(), 'sovrium-tsa-double-'))
    try {
      writeFileSync(join(dir, 'r.tsr'), new Uint8Array(await res.arrayBuffer()))
      writeFileSync(join(dir, 'ca.pem'), tsa.certificatePem)
      writeFileSync(join(dir, 'data.bin'), data)
      const run = Bun.spawnSync(
        [
          openssl,
          'ts',
          '-verify',
          '-in',
          'r.tsr',
          '-data',
          'data.bin',
          '-CAfile',
          'ca.pem',
          '-partial_chain',
        ],
        { cwd: dir }
      )
      expect(`${run.stdout.toString()}${run.stderr.toString()}`).toContain('Verification: OK')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('wrong-nonce: a signed, granted token whose nonce is not the request one', async () => {
    const tsa = await start({ mode: 'wrong-nonce' })
    const n = nonce()
    const { resp, tst } = decode(await (await post(tsa.url, query(imprint, n))).arrayBuffer())
    expect(resp.status.status).toBe(0)
    expect(tst.nonce).toBeDefined()
    expect(Buffer.from(tst.nonce!).equals(Buffer.from(n))).toBe(false)
    expect(Buffer.from(tst.messageImprint.hashedMessage.buffer).equals(Buffer.from(imprint))).toBe(
      true
    )
  })

  test("redirect: redirect: 'error' fails, a following client reaches the second hop", async () => {
    const tsa = await start({ mode: 'redirect' })
    await expect(post(tsa.url, query(imprint, nonce()))).rejects.toThrow()
    const manual = await post(tsa.url, query(imprint, nonce()), { redirect: 'manual' })
    expect(manual.status).toBe(307)
    expect(manual.headers.get('location')).toEndWith('/tsa/redirected')
    const followed = await post(tsa.url, query(imprint, nonce()), { redirect: 'follow' })
    expect(followed.status).toBe(200)
    expect(tsa.requests.map((r) => r.path)).toEqual(['/tsa', '/tsa', '/tsa', '/tsa/redirected'])
  })

  test('timeout: never answers, so the client timeout ends the request', async () => {
    const tsa = await start({ mode: 'timeout' })
    const started = performance.now()
    await expect(
      post(tsa.url, query(imprint, nonce()), { signal: AbortSignal.timeout(300) })
    ).rejects.toThrow()
    expect(performance.now() - started).toBeGreaterThanOrEqual(250)
    expect(tsa.requests).toHaveLength(1)
  })

  test('setMode switches between requests', async () => {
    const tsa = await start()
    expect(tsa.mode).toBe('valid')
    tsa.setMode('redirect')
    expect((await post(tsa.url, query(imprint, nonce()), { redirect: 'manual' })).status).toBe(307)
    tsa.setMode('valid')
    expect((await post(tsa.url, query(imprint, nonce()))).status).toBe(200)
  })
})
