/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { describe, expect, test } from 'bun:test'
import {
  CHECKSUM_NOT_AVAILABLE,
  ReleaseIntegrityError,
  assertNoUnresolvedChecksums,
  fetchChecksum,
  releaseArchiveName,
} from './release-checksums'

const HASH = 'a'.repeat(64)

/** A throwaway release key: its raw base64 public half, as the binary embeds one. */
const releaseKey = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const spki = publicKey.export({ format: 'der', type: 'spki' })
  return { privateKey, trusted: { publicKey: spki.subarray(12).toString('base64') } }
}

const KEY = releaseKey()
const OTHER_KEY = releaseKey()
const ARCHIVE = new TextEncoder().encode('the archive bytes')
const ARCHIVE_SHA = createHash('sha256').update(ARCHIVE).digest('hex')
const signWith = (key: ReturnType<typeof releaseKey>, bytes: Uint8Array): string =>
  sign(null, bytes, key.privateKey).toString('base64')

interface ReleaseShape {
  readonly sha256?: string
  readonly archive?: Uint8Array
  readonly sig?: string
}

/** A fetchFn serving one release by URL suffix; `failures` first calls answer 503. */
const releaseFetch = (shape: ReleaseShape = {}, failures = 0) => {
  const urls: string[] = []
  let calls = 0
  const fetchFn = (async (input: string | URL | Request) => {
    const url = String(input)
    urls.push(url)
    calls += 1
    if (calls <= failures) return new Response('', { status: 503 })
    if (url.endsWith('.sha256')) {
      return new Response(`${shape.sha256 ?? ARCHIVE_SHA}  file`, { status: 200 })
    }
    if (url.endsWith('.sig')) {
      return shape.sig === ''
        ? new Response('', { status: 404 })
        : new Response(`${shape.sig ?? signWith(KEY, ARCHIVE)}\n`, { status: 200 })
    }
    return new Response((shape.archive ?? ARCHIVE).slice(), { status: 200 })
  }) as unknown as typeof fetch
  return { fetchFn, urls, callCount: () => calls }
}

const noSleep = async (): Promise<void> => {}
const base = { sleep: noSleep, retryDelayMs: 0, keys: [KEY.trusted] }

describe('releaseArchiveName', () => {
  test('a zip on Windows, a tarball elsewhere', () => {
    expect(releaseArchiveName('1.0.0', 'windows-x64')).toBe('sovrium-1.0.0-windows-x64.zip')
    expect(releaseArchiveName('1.0.0', 'linux-arm64')).toBe('sovrium-1.0.0-linux-arm64.tar.gz')
  })
})

describe('fetchChecksum', () => {
  test('returns the published hash once the archive matches it and its signature verifies', async () => {
    const { fetchFn, urls } = releaseFetch()
    const result = await fetchChecksum('1.0.0', 'darwin-arm64', { ...base, fetchFn })
    expect(result).toBe(ARCHIVE_SHA)
    expect(urls.sort()).toEqual([
      'https://github.com/sovrium/sovrium/releases/download/v1.0.0/sovrium-1.0.0-darwin-arm64.sha256',
      'https://github.com/sovrium/sovrium/releases/download/v1.0.0/sovrium-1.0.0-darwin-arm64.tar.gz',
      'https://github.com/sovrium/sovrium/releases/download/v1.0.0/sovrium-1.0.0-darwin-arm64.tar.gz.sig',
    ])
  })

  test('verifies the Windows zip, not a tarball', async () => {
    const { fetchFn, urls } = releaseFetch()
    expect(await fetchChecksum('1.0.0', 'windows-x64', { ...base, fetchFn })).toBe(ARCHIVE_SHA)
    expect(urls.some((url) => url.endsWith('sovrium-1.0.0-windows-x64.zip.sig'))).toBe(true)
  })

  test('accepts an upper-case published hash and returns it lower-cased', async () => {
    const { fetchFn } = releaseFetch({ sha256: ARCHIVE_SHA.toUpperCase() })
    expect(await fetchChecksum('1.0.0', 'linux-x64', { ...base, fetchFn })).toBe(ARCHIVE_SHA)
  })

  test('refuses a published hash that is not 64 hex characters, without retrying', async () => {
    for (const sha256 of ['not-a-hash', 'a'.repeat(63), `${'g'.repeat(64)}`, '"; system "id"; "']) {
      const { fetchFn, callCount } = releaseFetch({ sha256 })
      const run = fetchChecksum('1.0.0', 'linux-x64', { ...base, fetchFn, retries: 3 })
      await expect(run).rejects.toBeInstanceOf(ReleaseIntegrityError)
      expect(callCount()).toBe(3) // one attempt: three downloads, no retry
    }
  })

  test("refuses a published hash that is not the archive's", async () => {
    const { fetchFn } = releaseFetch({ sha256: HASH })
    await expect(fetchChecksum('1.0.0', 'linux-x64', { ...base, fetchFn })).rejects.toThrow(
      /hashes to .* but the release publishes/
    )
  })

  test('refuses an archive signed by another key', async () => {
    const { fetchFn } = releaseFetch({ sig: signWith(OTHER_KEY, ARCHIVE) })
    await expect(fetchChecksum('1.0.0', 'linux-x64', { ...base, fetchFn })).rejects.toThrow(
      /does not verify against any trusted Sovrium release key/
    )
  })

  test('refuses a tampered archive whose published hash was edited to match', async () => {
    const tampered = new TextEncoder().encode('other bytes')
    const { fetchFn } = releaseFetch({
      archive: tampered,
      sha256: createHash('sha256').update(tampered).digest('hex'),
    })
    await expect(fetchChecksum('1.0.0', 'linux-x64', { ...base, fetchFn })).rejects.toBeInstanceOf(
      ReleaseIntegrityError
    )
  })

  test('refuses outright when no release key is in force', async () => {
    const { fetchFn, callCount } = releaseFetch()
    await expect(
      fetchChecksum('1.0.0', 'linux-x64', { ...base, fetchFn, keys: [] })
    ).rejects.toBeInstanceOf(ReleaseIntegrityError)
    expect(callCount()).toBe(0)
  })

  test('trusts by default only the embedded keys already in force', async () => {
    // Signed by a throwaway key, so the embedded release key cannot verify it.
    const { fetchFn } = releaseFetch()
    await expect(
      fetchChecksum('1.0.0', 'linux-x64', { sleep: noSleep, retryDelayMs: 0, fetchFn })
    ).rejects.toBeInstanceOf(ReleaseIntegrityError)
    // Before the first embedded key's validFrom, nothing is in force.
    await expect(
      fetchChecksum('1.0.0', 'linux-x64', {
        sleep: noSleep,
        fetchFn,
        now: Date.parse('2020-01-01'),
      })
    ).rejects.toThrow(/no trusted release key/)
  })

  test('refuses a download redirected to plain HTTP', async () => {
    const fetchFn = (async (input: string | URL | Request) => {
      const response = new Response(ARCHIVE.slice(), { status: 200 })
      Object.defineProperty(response, 'url', { value: `http://evil.example/${String(input)}` })
      return response
    }) as unknown as typeof fetch
    await expect(fetchChecksum('1.0.0', 'linux-x64', { ...base, fetchFn })).rejects.toThrow(
      /untrusted location/
    )
  })

  test('retries transient failures, then succeeds within the attempt budget', async () => {
    const { fetchFn } = releaseFetch({}, 2)
    const result = await fetchChecksum('1.0.0', 'linux-x64', { ...base, fetchFn, retries: 3 })
    expect(result).toBe(ARCHIVE_SHA)
  })

  test('falls back to the sentinel when the signature is never served', async () => {
    const { fetchFn } = releaseFetch({ sig: '' })
    const result = await fetchChecksum('9.9.9', 'darwin-x64', { ...base, fetchFn, retries: 2 })
    expect(result).toBe(CHECKSUM_NOT_AVAILABLE)
  })

  test('treats a thrown network error as a failed attempt', async () => {
    const fetchFn = (async () => {
      throw new Error('ECONNREFUSED')
    }) as unknown as typeof fetch
    const result = await fetchChecksum('1.0.0', 'linux-arm64', { ...base, fetchFn, retries: 1 })
    expect(result).toBe(CHECKSUM_NOT_AVAILABLE)
  })
})

describe('assertNoUnresolvedChecksums', () => {
  test('throws when an unresolved checksum placeholder remains', () => {
    const rendered = `version "1.0.0"\n  sha256 "${CHECKSUM_NOT_AVAILABLE}"`
    expect(() => assertNoUnresolvedChecksums(rendered, 'Homebrew formula v1.0.0')).toThrow()
  })

  test('names the artifact label in the thrown error', () => {
    const rendered = `sha256 "${CHECKSUM_NOT_AVAILABLE}"`
    expect(() => assertNoUnresolvedChecksums(rendered, 'Scoop manifest v1.0.0')).toThrow(
      /Scoop manifest v1\.0\.0/
    )
  })

  test('passes silently when every checksum is resolved', () => {
    const rendered = `version "1.0.0"\n  sha256 "${HASH}"`
    expect(() => assertNoUnresolvedChecksums(rendered, 'Homebrew formula v1.0.0')).not.toThrow()
  })
})
