/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the release-archive signer, with a throwaway key pair.
 *
 * The properties that matter: every accepted key encoding yields the SAME key
 * (so the secret's format cannot change which public key verifies), a signature
 * fails on one flipped byte and under another key, and a non-Ed25519 key is
 * refused rather than signed with.
 */

import { generateKeyPairSync } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import {
  parsePrivateKey,
  parsePublicKey,
  rawPublicKeyBase64,
  signBytes,
  SigningInputError,
  verifyBytes,
} from './sign-asset'

const pair = generateKeyPairSync('ed25519')
const pkcs8Der = pair.privateKey.export({ format: 'der', type: 'pkcs8' })
const pem = pair.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
const seed = pkcs8Der.subarray(pkcs8Der.length - 32)
const rawPublic = rawPublicKeyBase64(pair.privateKey)
const archive = new TextEncoder().encode('sovrium-0.0.0-linux-x64.tar.gz bytes')

describe('parsePrivateKey', () => {
  test('PEM, PKCS#8 DER and raw seed are the same key', () => {
    const fromPem = parsePrivateKey(pem)
    const fromDer = parsePrivateKey(pkcs8Der.toString('base64'))
    const fromSeed = parsePrivateKey(seed.toString('base64'))
    expect(rawPublicKeyBase64(fromPem)).toBe(rawPublic)
    expect(rawPublicKeyBase64(fromDer)).toBe(rawPublic)
    expect(rawPublicKeyBase64(fromSeed)).toBe(rawPublic)
  })

  test('refuses an empty value, junk and a non-Ed25519 key', () => {
    expect(() => parsePrivateKey('   ')).toThrow(SigningInputError)
    expect(() => parsePrivateKey('not a key!')).toThrow(SigningInputError)
    expect(() => parsePrivateKey(Buffer.alloc(20).toString('base64'))).toThrow(SigningInputError)
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const rsaPem = rsa.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
    expect(() => parsePrivateKey(rsaPem)).toThrow(SigningInputError)
  })
})

describe('parsePublicKey', () => {
  test('raw 32 bytes and SPKI DER are the same key', () => {
    const spki = pair.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
    const signature = signBytes(archive, pair.privateKey)
    expect(verifyBytes(archive, signature, parsePublicKey(rawPublic))).toBe(true)
    expect(verifyBytes(archive, signature, parsePublicKey(spki))).toBe(true)
  })
})

describe('signBytes / verifyBytes', () => {
  const signature = signBytes(archive, parsePrivateKey(pem))

  test('a signature is 64 bytes and verifies', () => {
    expect(Buffer.from(signature, 'base64')).toHaveLength(64)
    expect(verifyBytes(archive, signature, parsePublicKey(rawPublic))).toBe(true)
  })

  test('one flipped byte of the asset fails', () => {
    const tampered = new Uint8Array(archive)
    tampered[0] = (tampered[0] ?? 0) ^ 0xff
    expect(verifyBytes(tampered, signature, parsePublicKey(rawPublic))).toBe(false)
  })

  test('another key fails', () => {
    const other = rawPublicKeyBase64(generateKeyPairSync('ed25519').privateKey)
    expect(verifyBytes(archive, signature, parsePublicKey(other))).toBe(false)
  })

  test('a truncated signature fails instead of throwing', () => {
    expect(verifyBytes(archive, signature.slice(0, 20), parsePublicKey(rawPublic))).toBe(false)
  })
})
