/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createPublicKey, generateKeyPairSync } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import { EMBEDDED_RELEASE_SIGNING_KEYS } from '@/domain/kernel/identity/release-signature'
import {
  SOVRIUM_UPDATE_SIGNING_KEYS_VAR,
  githubTokenFor,
  releaseAssetUrl,
  releaseKeysFor,
  resolveReleaseApiHost,
  resolveReleaseDownloadHost,
  resolveReleaseSigningKeys,
} from './release-download'

const KEY_A = Buffer.alloc(32, 1).toString('base64')
const KEY_B = Buffer.alloc(32, 2).toString('base64')
const NOW = Date.parse('2026-10-08T12:00:00.000Z')

const embedded = [
  { id: 'release-2026', publicKey: KEY_A, validFrom: '2026-01-01T00:00:00.000Z' },
  { id: 'release-2027', publicKey: KEY_B, validFrom: '2027-01-01T00:00:00.000Z' },
]

describe('EMBEDDED_RELEASE_SIGNING_KEYS', () => {
  test('every entry is an id, a 32-byte base64 key and a parseable validFrom', () => {
    expect(EMBEDDED_RELEASE_SIGNING_KEYS.length).toBeGreaterThan(0)
    for (const key of EMBEDDED_RELEASE_SIGNING_KEYS) {
      expect(Object.keys(key).toSorted()).toEqual(['id', 'publicKey', 'validFrom'])
      expect(key.id).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
      // Canonical base64: a stray character would otherwise be dropped silently.
      expect(Buffer.from(key.publicKey, 'base64').toString('base64')).toBe(key.publicKey)
      expect(Buffer.from(key.publicKey, 'base64').byteLength).toBe(32)
      expect(Number.isFinite(Date.parse(key.validFrom))).toBe(true)
    }
    expect(new Set(EMBEDDED_RELEASE_SIGNING_KEYS.map((key) => key.id)).size).toBe(
      EMBEDDED_RELEASE_SIGNING_KEYS.length
    )
  })

  test('trusts the 2026-10 release key, which decodes to a usable Ed25519 public key', () => {
    const key = EMBEDDED_RELEASE_SIGNING_KEYS.find(
      (entry) => entry.id === 'sovrium-release-2026-10'
    )
    expect(key).toBeDefined()
    expect(key?.validFrom).toBe('2026-10-08')
    const raw = Buffer.from(key?.publicKey ?? '', 'base64')
    expect(raw.byteLength).toBe(32)
    // The raw key wrapped in its SPKI prefix must import as an Ed25519 key.
    const spki = Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw])
    expect(createPublicKey({ key: spki, format: 'der', type: 'spki' }).asymmetricKeyType).toBe(
      'ed25519'
    )
  })

  test('the embedded keys are trusted by a real download once their validFrom has passed', () => {
    expect(
      resolveReleaseSigningKeys({
        loopbackDownload: false,
        now: Date.parse('2026-10-09T00:00:00.000Z'),
        env: {},
      }).map((key) => key.id)
    ).toContain('sovrium-release-2026-10')
  })
})

describe('resolveReleaseSigningKeys', () => {
  test('trusts an embedded key only from its validFrom on', () => {
    expect(
      resolveReleaseSigningKeys({ loopbackDownload: false, now: NOW, env: {}, embedded }).map(
        (key) => key.id
      )
    ).toEqual(['release-2026'])
    expect(
      resolveReleaseSigningKeys({
        loopbackDownload: false,
        now: Date.parse('2027-06-01T00:00:00.000Z'),
        env: {},
        embedded,
      }).map((key) => key.id)
    ).toEqual(['release-2026', 'release-2027'])
  })

  test('never trusts a key whose validFrom does not parse', () => {
    expect(
      resolveReleaseSigningKeys({
        loopbackDownload: false,
        now: NOW,
        env: {},
        embedded: [{ id: 'broken', publicKey: KEY_A, validFrom: 'soon' }],
      })
    ).toEqual([])
  })

  test('the override replaces the embedded keys for a loopback download', () => {
    expect(
      resolveReleaseSigningKeys({
        loopbackDownload: true,
        now: NOW,
        env: { [SOVRIUM_UPDATE_SIGNING_KEYS_VAR]: `spec:${KEY_B}` },
        embedded,
      })
    ).toEqual([{ id: 'spec', publicKey: KEY_B, validFrom: '1970-01-01T00:00:00.000Z' }])
  })

  test('the override is ignored for any other download host', () => {
    expect(
      resolveReleaseSigningKeys({
        loopbackDownload: false,
        now: NOW,
        env: { [SOVRIUM_UPDATE_SIGNING_KEYS_VAR]: `spec:${KEY_B}` },
        embedded,
      }).map((key) => key.id)
    ).toEqual(['release-2026'])
  })

  test('a malformed override is refused, naming the variable', () => {
    expect(() =>
      resolveReleaseSigningKeys({
        loopbackDownload: true,
        now: NOW,
        env: { [SOVRIUM_UPDATE_SIGNING_KEYS_VAR]: 'spec:aGk=' },
        embedded,
      })
    ).toThrow(/^SOVRIUM_UPDATE_SIGNING_KEYS must be/)
  })
})

/** A fresh Ed25519 public key, raw, in base64. */
const freshPublicKey = (): string => {
  const der = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' })
  return der.subarray(der.byteLength - 32).toString('base64')
}

describe('releaseKeysFor', () => {
  const override = freshPublicKey()
  const env = { SOVRIUM_UPDATE_SIGNING_KEYS: `spec:${override}` }
  const embeddedKeys = [
    { id: 'release', publicKey: freshPublicKey(), validFrom: '2026-01-01T00:00:00.000Z' },
  ]
  const now = Date.parse('2026-10-08T00:00:00.000Z')

  test('honours the override for a loopback download host', () => {
    expect(releaseKeysFor({ host: '127.0.0.1:4100', now, env, embedded: embeddedKeys })).toEqual([
      { id: 'spec', publicKey: override, validFrom: '1970-01-01T00:00:00.000Z' },
    ])
  })

  test('ignores the override for every other download host', () => {
    for (const host of [
      'github.com',
      '192.0.2.1',
      '127.0.0.1.evil.example',
      '127.0.0.1:1@evil.example',
    ]) {
      expect(releaseKeysFor({ host, now, env, embedded: embeddedKeys })).toEqual(embeddedKeys)
    }
  })
})

describe('resolveReleaseDownloadHost / releaseAssetUrl', () => {
  test('defaults to github.com over HTTPS', () => {
    expect(resolveReleaseDownloadHost({})).toBe('github.com')
    expect(releaseAssetUrl('1.2.3', 'a.tar.gz', {})).toBe(
      'https://github.com/sovrium/sovrium/releases/download/v1.2.3/a.tar.gz'
    )
  })

  test('reads the mirror from SOVRIUM_UPDATE_DOWNLOAD_HOST', () => {
    const env = { SOVRIUM_UPDATE_DOWNLOAD_HOST: 'mirror.example.com' }
    expect(releaseAssetUrl('1.2.3', 'a.sig', env)).toBe(
      'https://mirror.example.com/sovrium/sovrium/releases/download/v1.2.3/a.sig'
    )
  })
})

describe('the API host and its token', () => {
  test('the API host is SOVRIUM_UPDATE_API_HOST, else api.github.com', () => {
    expect(resolveReleaseApiHost({})).toBe('api.github.com')
    expect(resolveReleaseApiHost({ SOVRIUM_UPDATE_API_HOST: '' })).toBe('api.github.com')
    expect(resolveReleaseApiHost({ SOVRIUM_UPDATE_API_HOST: 'mirror.local' })).toBe('mirror.local')
  })

  const API = 'https://api.github.com/repos/sovrium/sovrium/releases/latest'

  test('the token is GH_TOKEN, then GITHUB_TOKEN, and an empty value is unset', () => {
    expect(githubTokenFor(API, { GITHUB_TOKEN: 'b' })).toBe('b')
    expect(githubTokenFor(API, { GH_TOKEN: 'a', GITHUB_TOKEN: 'b' })).toBe('a')
    expect(githubTokenFor(API, { GH_TOKEN: '', GITHUB_TOKEN: 'b' })).toBe('b')
    expect(githubTokenFor(API, { GH_TOKEN: '  ', GITHUB_TOKEN: '' })).toBeUndefined()
  })

  test('the token goes to https://api.github.com and to no other address', () => {
    const env = { GH_TOKEN: 'a' }
    expect(githubTokenFor('https://api.github.com:443/repos/x', env)).toBe('a')
    expect(githubTokenFor('https://API.GitHub.com/repos/x', env)).toBe('a')
    for (const url of [
      'https://mirror.example/repos/sovrium/sovrium/releases/latest',
      'https://api.github.com.evil.example/repos/x',
      'https://evil.example/api.github.com/repos/x',
      'https://evilapi.github.com/repos/x',
      'http://api.github.com/repos/x',
      'https://api.github.com:8443/repos/x',
      'http://127.0.0.1:4000/repos/sovrium/sovrium/releases/latest',
      'https://github.com/sovrium/sovrium/releases/latest/download/latest.json',
      'not a url',
    ]) {
      expect(githubTokenFor(url, env), url).toBeUndefined()
    }
  })
})
