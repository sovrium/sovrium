/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the out-of-build Tauri updater signer.
 *
 * The fidelity proof is a VECTOR written by `tauri signer generate` and
 * `tauri signer sign --app-version 1.2.3` (@tauri-apps/cli 2.12.4): a THROWAWAY
 * key, password `testpw`, generated for this test and trusted by nothing. If this
 * module stops decrypting that key or stops verifying that signature, it no longer
 * speaks Tauri's format, whatever its own round trip says.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  committedPublicKey,
  parsePublicKey,
  parseSecretKey,
  scryptParams,
  signPayload,
  TauriSigningError,
  trustedComment,
  verifyPayload,
} from './sign-tauri-updater'

// ── The vector (throwaway; see the header) ──────────────────────────────────
const VECTOR_SECRET_KEY =
  'dW50cnVzdGVkIGNvbW1lbnQ6IHJzaWduIGVuY3J5cHRlZCBzZWNyZXQga2V5ClJXUlRZMEl5NGtTV3dzY0hzb3UvRjZrYTcvMS9yMVVGdHM3YzBxOThMbitKbWFNMHNNRUFBQkFBQUFBQUFBQUFBQUlBQUFBQXE1ZEVoMkdHcXpQNTZMakVvaDVVSVdPazZENEMydUN3STFYRlZXVXorSG9TRXdING1EYnJNOWg0R2N0K3g1U1RlSnFxRjdBT1pTNnNJNmI5WVdBMWRNRE5paVJHMyt2SnVnZk13TTQyTGZ4b2FSalFvYmdYQzVjODN3SUxPSUFMbWlsc0hQOVBwR2s9Cg=='
const VECTOR_PASSWORD = 'testpw'
const VECTOR_PUBLIC_KEY =
  'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEFBNTYwNUY5NDIwQjc2MEQKUldRTmRndEMrUVZXcXZvMklkOTJGbnBvWCtPZlZvU1g3eDZuRlFvYzRKWDhhQTFGMkwvM0ZxbDUK'
const VECTOR_DATA = new TextEncoder().encode('hello sovrium\n')
const VECTOR_SIGNATURE =
  'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVRTmRndEMrUVZXcXZGVUR1MG9odFd1VFZlK1pjUm10TE1CN3hkNTBuK2MzQVUvalFJUXIzVGxZeUF3QVNhWTJLSUtCQUN2eGJmNmRZVDhXTEQrR3FmUS8zbGhnQ2t5ZVFFPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzkzMzQzNDQ5CWZpbGU6ZGF0YS5iaW4JdmVyc2lvbjoxLjIuMwphKytRK1JHV3hXMlF6YjhXWWswR1NGdzZyakRRM2xNMFFDWThQU01NRVZXVWVKZGZIckRNWnFHVnlzMmdiaG94Z1Zia1UwYWdrQndnUXlLSGZYQlZBZz09Cg=='
const VECTOR_COMMENT = 'timestamp:1793343449\tfile:data.bin\tversion:1.2.3'

const repoRoot = join(import.meta.dir, '..', '..')

describe('parseSecretKey', () => {
  test('decrypts the tauri-generated key to the half the public key names', () => {
    const key = parseSecretKey(VECTOR_SECRET_KEY, VECTOR_PASSWORD)
    const pub = parsePublicKey(VECTOR_PUBLIC_KEY)
    expect(key.keyId.equals(pub.keyId)).toBe(true)
    const signature = signPayload(VECTOR_DATA, key, VECTOR_COMMENT)
    expect(verifyPayload(VECTOR_DATA, signature, pub)).toBe(VECTOR_COMMENT)
  })

  test('refuses a wrong password instead of signing with garbage', () => {
    expect(() => parseSecretKey(VECTOR_SECRET_KEY, 'not-the-password')).toThrow(TauriSigningError)
  })

  test('refuses an empty value and a value that is not a minisign key', () => {
    expect(() => parseSecretKey('  ', VECTOR_PASSWORD)).toThrow(TauriSigningError)
    expect(() => parseSecretKey('not base64 at all!', VECTOR_PASSWORD)).toThrow(TauriSigningError)
    const notAKey = Buffer.from('untrusted comment: x\nAAAA\n').toString('base64')
    expect(() => parseSecretKey(notAKey, VECTOR_PASSWORD)).toThrow(TauriSigningError)
  })
})

describe('scryptParams', () => {
  test("ports libsodium's choice for the parameters tauri writes", () => {
    // opslimit 1048576, memlimit 33554432: what the vector key carries.
    expect(scryptParams(1_048_576n, 33_554_432n)).toEqual({ N: 32_768, r: 8, p: 1 })
  })

  test('the opslimit-bound branch', () => {
    // opslimit < memlimit / 32: N from opslimit, p = 1.
    expect(scryptParams(524_288n, 1_073_741_824n)).toEqual({ N: 16_384, r: 8, p: 1 })
  })
})

describe('verifyPayload', () => {
  const pub = parsePublicKey(VECTOR_PUBLIC_KEY)

  test('accepts the signature tauri wrote, and returns its trusted comment', () => {
    expect(verifyPayload(VECTOR_DATA, VECTOR_SIGNATURE, pub)).toBe(VECTOR_COMMENT)
  })

  test('rejects one flipped byte of the file', () => {
    const tampered = Uint8Array.from(VECTOR_DATA)
    tampered[0] = (tampered[0] ?? 0) ^ 1
    expect(verifyPayload(tampered, VECTOR_SIGNATURE, pub)).toBeUndefined()
  })

  test('rejects an edited trusted comment (the version is covered)', () => {
    const text = Buffer.from(VECTOR_SIGNATURE, 'base64').toString('utf8')
    const forged = Buffer.from(text.replace('version:1.2.3', 'version:9.9.9')).toString('base64')
    expect(verifyPayload(VECTOR_DATA, forged, pub)).toBeUndefined()
  })

  test('rejects a signature under another key', () => {
    const other = parsePublicKey(
      committedPublicKey(join(repoRoot, 'desktop/src-tauri/tauri.conf.json'))
    )
    expect(verifyPayload(VECTOR_DATA, VECTOR_SIGNATURE, other)).toBeUndefined()
  })
})

describe('trustedComment', () => {
  test('is the version-bound form tauri build writes', () => {
    expect(trustedComment(1_793_343_449, 'data.bin', '1.2.3')).toBe(VECTOR_COMMENT)
  })
})

describe('committedPublicKey', () => {
  test('the desktop config carries a parseable updater key', () => {
    const pub = parsePublicKey(
      committedPublicKey(join(repoRoot, 'desktop/src-tauri/tauri.conf.json'))
    )
    expect(pub.keyId.length).toBe(8)
  })
})

/**
 * The signing job runs these two scripts from a bare checkout, with NO
 * `bun install`, so that no third-party package shares a process with a release
 * key. An import of anything but a `node:` built-in would either break that job
 * or quietly bring the dependency tree back; both are caught here.
 */
describe('the signers run without node_modules', () => {
  test.each(['sign-asset.ts', 'sign-tauri-updater.ts'])(
    '%s imports node: built-ins only',
    (file) => {
      const source = readFileSync(join(import.meta.dir, file), 'utf8')
      const specifiers = [...source.matchAll(/^\s*import[^'"]*from\s+['"]([^'"]+)['"]/gm)].map(
        (match) => match[1]
      )
      expect(specifiers.length).toBeGreaterThan(0)
      expect(specifiers.filter((specifier) => !specifier?.startsWith('node:'))).toEqual([])
    }
  )
})
