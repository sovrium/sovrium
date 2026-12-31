/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { bundlePublisherVerdict, type BundlePublisherKey } from './bundle-publisher'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)

const keyPair = (
  keyId: string
): { readonly key: BundlePublisherKey; readonly secret: KeyObject } => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)
  return { key: { keyId, publicKey: Buffer.from(raw).toString('base64') }, secret: privateKey }
}

const MANIFEST = text('{"format":"sovrium-bundle","formatVersion":1,"app":{"name":"atelier-crm"}}')

const signatureEntry = (
  keyId: string,
  secret: KeyObject,
  signed: Uint8Array = MANIFEST
): Uint8Array =>
  text(
    JSON.stringify({
      keyId,
      algorithm: 'ed25519',
      value: sign(null, signed, secret).toString('base64'),
    })
  )

const partner = keyPair('atelier-kit-2026')
const next = keyPair('atelier-kit-2027')
const stranger = keyPair('kit-unknown')
const keys = [partner.key, next.key]

describe('bundlePublisherVerdict', () => {
  test('verifies a signature by the current or the next embedded key', () => {
    expect(
      bundlePublisherVerdict({
        manifestBytes: MANIFEST,
        signatureEntry: signatureEntry('atelier-kit-2026', partner.secret),
        keys,
      })
    ).toEqual({ verdict: 'verified', keyId: 'atelier-kit-2026' })
    expect(
      bundlePublisherVerdict({
        manifestBytes: MANIFEST,
        signatureEntry: signatureEntry('atelier-kit-2027', next.secret),
        keys,
      })
    ).toEqual({ verdict: 'verified', keyId: 'atelier-kit-2027' })
  })

  test('reads no signature as unverified, unsigned', () => {
    expect(
      bundlePublisherVerdict({ manifestBytes: MANIFEST, signatureEntry: undefined, keys })
    ).toEqual({
      verdict: 'unverified',
      reason: 'unsigned',
    })
  })

  test('reads an unknown key id as unverified, exactly like no signature', () => {
    expect(
      bundlePublisherVerdict({
        manifestBytes: MANIFEST,
        signatureEntry: signatureEntry('kit-unknown', stranger.secret),
        keys,
      })
    ).toEqual({ verdict: 'unverified', reason: 'unknown-key' })
  })

  test('refuses a signature by a known key over other bytes', () => {
    const verdict = bundlePublisherVerdict({
      manifestBytes: MANIFEST,
      signatureEntry: signatureEntry(
        'atelier-kit-2026',
        partner.secret,
        text('{"other":"manifest"}')
      ),
      keys,
    })
    expect(verdict.verdict).toBe('refused')
  })

  test('refuses a known key id whose signature was made by another key', () => {
    const verdict = bundlePublisherVerdict({
      manifestBytes: MANIFEST,
      signatureEntry: signatureEntry('atelier-kit-2026', stranger.secret),
      keys,
    })
    expect(verdict.verdict).toBe('refused')
  })

  test('refuses a manifest.sig that is not one: not JSON, another algorithm, no value', () => {
    for (const entry of [
      text('not json'),
      text(JSON.stringify({ keyId: 'atelier-kit-2026', algorithm: 'rsa', value: 'AAAA' })),
      text(JSON.stringify({ keyId: 'atelier-kit-2026', algorithm: 'ed25519' })),
    ]) {
      expect(
        bundlePublisherVerdict({ manifestBytes: MANIFEST, signatureEntry: entry, keys }).verdict
      ).toBe('refused')
    }
  })
})
