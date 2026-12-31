/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  EMBEDDED_RELEASE_SIGNING_KEYS,
  isLoopbackHost,
  isSignedByTrustedKey,
  isTrustedFinalUrl,
  originFor,
  parsePublishedSha256,
  releaseAssetUrlOn,
  releaseTargetFor,
  startedReleaseKeys,
  versionFromReleaseUrl,
} from './release-signature'

/** A fresh Ed25519 key: its raw public key in base64 and a signer. */
const freshKey = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const der = publicKey.export({ format: 'der', type: 'spki' })
  return {
    publicKey: der.subarray(der.byteLength - 32).toString('base64'),
    sign: (data: Uint8Array) => sign(null, data, privateKey).toString('base64'),
  }
}

const SHA = 'a'.repeat(64)

describe('isLoopbackHost', () => {
  test('recognises this machine, with or without a port', () => {
    for (const host of ['127.0.0.1', '127.0.0.1:4100', '127.8.9.10', 'localhost:80', '[::1]:9']) {
      expect(isLoopbackHost(host)).toBe(true)
    }
  })

  test('refuses everything else, including look-alikes', () => {
    for (const host of [
      'github.com',
      '192.0.2.1',
      '127.0.0.1.evil.example',
      'localhost.evil.example',
      '127.0.0.1:1@evil.example',
      '[::1]:9@evil.example',
      'localhost@evil.example',
      '127.0.0.1/evil',
      '127.0.0.1:80/@evil.example',
      '',
    ]) {
      expect(isLoopbackHost(host)).toBe(false)
    }
  })
})

describe('originFor', () => {
  test('is HTTPS for every real host and HTTP only for loopback', () => {
    expect(originFor('github.com')).toBe('https://github.com')
    expect(originFor('192.0.2.1')).toBe('https://192.0.2.1')
    expect(originFor('127.0.0.1:4100')).toBe('http://127.0.0.1:4100')
    expect(originFor('127.0.0.1:1@evil.example')).toBe('https://127.0.0.1:1@evil.example')
  })
})

describe('isTrustedFinalUrl', () => {
  test('accepts HTTPS and the loopback test host', () => {
    expect(isTrustedFinalUrl('https://objects.githubusercontent.com/x')).toBe(true)
    expect(isTrustedFinalUrl('http://127.0.0.1:4100/x')).toBe(true)
  })

  test('refuses a downgrade to HTTP and anything unparseable', () => {
    expect(isTrustedFinalUrl('http://objects.githubusercontent.com/x')).toBe(false)
    expect(isTrustedFinalUrl('ftp://example.com/x')).toBe(false)
    expect(isTrustedFinalUrl('not a url')).toBe(false)
  })
})

describe('parsePublishedSha256', () => {
  test('reads the first token of a sha256sum line, case-insensitively', () => {
    expect(parsePublishedSha256(`${SHA}  sovrium-1.0.0-linux-x64.tar.gz\n`)).toBe(SHA)
    expect(parsePublishedSha256(SHA.toUpperCase())).toBe(SHA)
  })

  test('refuses anything that is not a 64-hex digest', () => {
    expect(parsePublishedSha256('')).toBeUndefined()
    expect(parsePublishedSha256('<html>Not Found</html>')).toBeUndefined()
    expect(parsePublishedSha256('deadbeef  file')).toBeUndefined()
  })
})

describe('isSignedByTrustedKey', () => {
  const archive = new Uint8Array(Buffer.from('sovrium-1.0.0 archive bytes'))
  const trusted = freshKey()
  const stranger = freshKey()

  test('accepts a signature over these bytes by any trusted key', () => {
    const keys = [{ publicKey: stranger.publicKey }, { publicKey: trusted.publicKey }]
    expect(isSignedByTrustedKey(archive, trusted.sign(archive), keys)).toBe(true)
  })

  test('refuses other bytes, an untrusted key, an empty keyring and an unreadable key', () => {
    const keys = [{ publicKey: trusted.publicKey }]
    const other = new Uint8Array(Buffer.from('other bytes'))
    expect(isSignedByTrustedKey(archive, trusted.sign(other), keys)).toBe(false)
    expect(isSignedByTrustedKey(archive, stranger.sign(archive), keys)).toBe(false)
    expect(isSignedByTrustedKey(archive, trusted.sign(archive), [])).toBe(false)
    expect(isSignedByTrustedKey(archive, trusted.sign(archive), [{ publicKey: 'x' }])).toBe(false)
    expect(isSignedByTrustedKey(archive, 'not base64!', keys)).toBe(false)
  })
})

describe('releaseAssetUrlOn', () => {
  test('names the asset of a version on its host, HTTPS unless loopback', () => {
    expect(releaseAssetUrlOn('github.com', '1.2.3', 'sovrium-1.2.3-linux-x64.tar.gz')).toBe(
      'https://github.com/sovrium/sovrium/releases/download/v1.2.3/sovrium-1.2.3-linux-x64.tar.gz'
    )
    expect(releaseAssetUrlOn('127.0.0.1:9', '1.2.3', 'a.sig')).toBe(
      'http://127.0.0.1:9/sovrium/sovrium/releases/download/v1.2.3/a.sig'
    )
  })
})

describe('versionFromReleaseUrl', () => {
  test('reads the version back from a release download URL', () => {
    expect(versionFromReleaseUrl(releaseAssetUrlOn('github.com', '0.38.0', 'latest.json'))).toBe(
      '0.38.0'
    )
    expect(versionFromReleaseUrl('/sovrium/sovrium/releases/latest/download/x')).toBeUndefined()
  })
})

describe('startedReleaseKeys', () => {
  test('keeps the keys whose validFrom has passed and parses', () => {
    const keys = [
      { id: 'old', publicKey: 'a', validFrom: '2026-01-01' },
      { id: 'next', publicKey: 'b', validFrom: '2027-01-01' },
      { id: 'broken', publicKey: 'c', validFrom: 'soon' },
    ]
    expect(startedReleaseKeys(keys, Date.parse('2026-06-01')).map((key) => key.id)).toEqual(['old'])
  })
})

describe('releaseTargetFor', () => {
  test('names the asset built for a platform and an architecture', () => {
    expect(releaseTargetFor('darwin', 'arm64')).toBe('darwin-arm64')
    expect(releaseTargetFor('linux', 'x64')).toBe('linux-x64')
    expect(releaseTargetFor('linux', 'arm64')).toBe('linux-arm64')
  })
})

describe('install.ps1 release keys', () => {
  test('trusts exactly the keys the binary embeds, as install.sh does', () => {
    const script = readFileSync(join(import.meta.dir, '../../../../install.ps1'), 'utf8')
    const block = script.match(/^\$SovriumReleaseSigningKeys = @\(([^)]*)\)$/m)
    expect(block).not.toBeNull()
    const listed = [...(block?.[1] ?? '').matchAll(/'([^']+)'/g)].map((match) => match[1])
    const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex')
    const expected = EMBEDDED_RELEASE_SIGNING_KEYS.map((key) =>
      Buffer.concat([spkiPrefix, Buffer.from(key.publicKey, 'base64')]).toString('base64')
    )
    expect(listed).toEqual(expected)
  })
})

describe('install.sh release keys', () => {
  test('trusts exactly the keys the binary embeds, so the installer and `sovrium update` agree', () => {
    const script = readFileSync(join(import.meta.dir, '../../../../install.sh'), 'utf8')
    const line = script.match(/^RELEASE_SIGNING_KEYS="([^"]*)"$/m)
    expect(line).not.toBeNull()
    const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex')
    const expected = EMBEDDED_RELEASE_SIGNING_KEYS.map((key) =>
      Buffer.concat([spkiPrefix, Buffer.from(key.publicKey, 'base64')]).toString('base64')
    )
    expect(line?.[1]?.split(/\s+/).filter(Boolean)).toEqual(expected)
  })
})
