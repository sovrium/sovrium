/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync, sign, verify } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import {
  decodeBase64,
  importEd25519PrivateKey,
  importEd25519PublicKey,
  signDetached,
  verifyDetached,
} from './ed25519'

const pair = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  return {
    publicKey,
    privateKey,
    rawPublic: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64'),
    seed: privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32).toString('base64'),
    publicPem: publicKey.export({ format: 'pem', type: 'spki' }).toString(),
    privatePem: privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  }
}

const data = new TextEncoder().encode('{"format":"sovrium-bundle"}')

describe('decodeBase64', () => {
  test('decodes canonical base64 and refuses anything else', () => {
    expect(decodeBase64('aGk=')).toEqual(new Uint8Array([104, 105]))
    expect(decodeBase64('aGk')).toBeUndefined()
    expect(decodeBase64('a$k=')).toBeUndefined()
  })
})

describe('importEd25519PrivateKey', () => {
  test('reads a base64 seed and a PKCS#8 PEM to the same key', () => {
    const keys = pair()
    const fromSeed = importEd25519PrivateKey(keys.seed)
    const fromPem = importEd25519PrivateKey(keys.privatePem)
    expect(fromSeed).toBeDefined()
    expect(fromPem).toBeDefined()
    const signature = Buffer.from(signDetached(data, fromSeed!), 'base64')
    expect(verify(null, data, keys.publicKey, signature)).toBe(true)
    expect(signDetached(data, fromPem!)).toBe(signature.toString('base64'))
  })

  test('refuses a seed of the wrong length, non-base64 text and a non-Ed25519 PEM', () => {
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 })
    expect(importEd25519PrivateKey(Buffer.alloc(31).toString('base64'))).toBeUndefined()
    expect(importEd25519PrivateKey('not a key')).toBeUndefined()
    expect(
      importEd25519PrivateKey(rsa.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString())
    ).toBeUndefined()
  })
})

describe('importEd25519PublicKey', () => {
  test('reads 32 raw bytes in base64 and an SPKI PEM', () => {
    const keys = pair()
    const signature = sign(null, data, keys.privateKey).toString('base64')
    expect(verifyDetached(data, signature, importEd25519PublicKey(keys.rawPublic)!)).toBe(true)
    expect(verifyDetached(data, signature, importEd25519PublicKey(keys.publicPem)!)).toBe(true)
  })

  test('refuses a key of the wrong length and garbage', () => {
    expect(importEd25519PublicKey(Buffer.alloc(33).toString('base64'))).toBeUndefined()
    expect(importEd25519PublicKey('-----BEGIN PUBLIC KEY-----\nxx\n-----END PUBLIC KEY-----')).toBe(
      undefined
    )
  })
})

describe('verifyDetached', () => {
  test('refuses altered data, another key and a malformed signature', () => {
    const keys = pair()
    const other = pair()
    const signature = signDetached(data, importEd25519PrivateKey(keys.seed)!)
    const publicKey = importEd25519PublicKey(keys.rawPublic)!
    expect(verifyDetached(data, signature, publicKey)).toBe(true)
    expect(verifyDetached(new TextEncoder().encode('{}'), signature, publicKey)).toBe(false)
    expect(verifyDetached(data, signature, importEd25519PublicKey(other.rawPublic)!)).toBe(false)
    expect(verifyDetached(data, 'not base64!', publicKey)).toBe(false)
    expect(verifyDetached(data, Buffer.alloc(32).toString('base64'), publicKey)).toBe(false)
  })
})
