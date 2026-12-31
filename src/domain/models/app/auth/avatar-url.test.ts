/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  AVATAR_BUCKET_NAME,
  avatarStorageKeyFromUrl,
  buildIssuedAvatarUrl,
  isIssuedAvatarUrl,
  resolveAvatarBucket,
} from './avatar-url'
import type { Bucket } from '@/domain/models/app/buckets'

describe('resolveAvatarBucket', () => {
  test('answers the engine-owned bucket when the app declares none', () => {
    // An app with no `buckets[]` must not 404 every avatar upload. The operator
    // console ships inside every binary, so it cannot require its host to have
    // declared a bucket on its behalf.
    expect(resolveAvatarBucket(undefined)).toEqual({ name: AVATAR_BUCKET_NAME, public: false })
    expect(resolveAvatarBucket([])).toEqual({ name: AVATAR_BUCKET_NAME, public: false })
  })

  test('the engine-owned bucket is PRIVATE and declares no permissions', () => {
    // Both halves are deliberate. Private means the download gate
    // runs at all; no declared `permissions` means that gate reads an
    // undeclared `download` as "a session is required" — readable to any
    // signed-in user, 404 (never 403) to an anonymous one.
    const engineOwned = resolveAvatarBucket(undefined)

    expect(engineOwned.public).toBe(false)
    expect(engineOwned.permissions).toBeUndefined()
  })

  test('a host that declares the bucket keeps it, rules and all — THE FENCE', () => {
    // An app whose own `avatars` bucket is public keeps serving it to
    // logged-out visitors: the signed-in-only fallback is for apps that declare
    // nothing.
    const declared: Bucket = {
      name: AVATAR_BUCKET_NAME,
      public: true,
      permissions: { download: ['member'] },
    }

    expect(resolveAvatarBucket([declared])).toBe(declared)
  })

  test('ignores a bucket with any other name', () => {
    const other: Bucket = { name: 'documents', public: true }

    expect(resolveAvatarBucket([other])).toEqual({ name: AVATAR_BUCKET_NAME, public: false })
  })
})

describe('isIssuedAvatarUrl', () => {
  describe('accepts the shape this instance issues', () => {
    test.each([
      ['/api/buckets/avatars/files/me.png', 'a plain object key'],
      ['/api/buckets/avatars/files/2026/08/me.png', 'a key containing slashes'],
      ['/api/buckets/my-bucket_1.x/files/me.png', 'a bucket name with . _ - and digits'],
      ['/api/buckets/avatars/files/a', 'a single-character key'],
    ])('%s — %s', (value) => {
      expect(isIssuedAvatarUrl(value)).toBe(true)
    })
  })

  describe('refuses off-origin values — the rendering vector', () => {
    test.each([
      ['https://evil.example/track.gif', 'an absolute https URL'],
      ['http://evil.example/track.gif', 'an absolute http URL'],
      // The bypass a `startsWith('/')` check misses: the browser resolves this
      // against the page scheme and fetches it off-origin.
      ['//evil.example/api/buckets/avatars/files/x.png', 'a protocol-relative URL'],
      ['javascript:alert(1)', 'a javascript: URI'],
      ['data:image/png;base64,AAAA', 'a data: URI'],
      ['vbscript:msgbox(1)', 'a vbscript: URI'],
    ])('%s — %s', (value) => {
      expect(isIssuedAvatarUrl(value)).toBe(false)
    })
  })

  describe('refuses same-origin values that are not bucket objects', () => {
    test.each([
      ['/api/tables/contacts/records', 'another API route'],
      ['/logos/wordmark.svg', 'a public-directory asset'],
      ['/api/buckets/avatars/files', 'the collection, with no key'],
      ['/api/buckets/avatars/files/', 'a trailing slash and no key'],
      ['/api/buckets//files/me.png', 'an empty bucket name'],
      ['/api/buckets/avatars/me.png', 'a missing /files/ segment'],
      ['api/buckets/avatars/files/me.png', 'a bare relative path'],
    ])('%s — %s', (value) => {
      expect(isIssuedAvatarUrl(value)).toBe(false)
    })

    test('refuses a .. segment that walks out of the bucket prefix', () => {
      expect(isIssuedAvatarUrl('/api/buckets/avatars/files/../../../etc/passwd')).toBe(false)
    })

    test('accepts a key that merely CONTAINS dots without being a .. segment', () => {
      expect(isIssuedAvatarUrl('/api/buckets/avatars/files/my..photo.png')).toBe(true)
    })
  })

  describe('refuses whitespace and control characters', () => {
    test.each([
      ['/api/buckets/avatars/files/me .png', 'an embedded space'],
      ['/api/buckets/avatars/files/me.png\n', 'a trailing newline'],
      // A line-anchored reader elsewhere could treat only the first line as the
      // value; `\S` makes the whole string fail rather than half of it pass.
      ['/api/buckets/avatars/files/ok.png\nhttps://evil.example/x.gif', 'a smuggled second line'],
      ['/api/buckets/avatars/files/me.png\t', 'a trailing tab'],
    ])('%j — %s', (value) => {
      expect(isIssuedAvatarUrl(value)).toBe(false)
    })
  })

  describe('refuses non-string input rather than coercing it', () => {
    test.each([
      [null, 'null'],
      [undefined, 'undefined'],
      [42, 'a number'],
      [{ toString: () => '/api/buckets/avatars/files/me.png' }, 'an object that stringifies well'],
      [['/api/buckets/avatars/files/me.png'], 'an array wrapping a valid value'],
    ])('%p — %s', (value) => {
      expect(isIssuedAvatarUrl(value)).toBe(false)
    })

    test('the empty string is not an avatar', () => {
      expect(isIssuedAvatarUrl('')).toBe(false)
    })
  })
})

describe('buildIssuedAvatarUrl', () => {
  test('mints a URL in the avatars bucket', () => {
    expect(buildIssuedAvatarUrl('abc-avatar.png')).toBe('/api/buckets/avatars/files/abc-avatar.png')
  })

  test('everything it mints is accepted by the read-side predicate', () => {
    // The two halves of the contract have to agree, or the upload route would
    // store a URL that `accountExportProfileSchema` then silently reads as
    // `null` — an avatar that vanishes on the way out of the API.
    const keys = ['a', 'abc-avatar.png', '9f1c-avatar.webp', 'nested/key-avatar.jpg', 'my..x.png']
    for (const key of keys) {
      expect(isIssuedAvatarUrl(buildIssuedAvatarUrl(key))).toBe(true)
    }
  })

  test('names the bucket the upload route requires the app to declare', () => {
    expect(buildIssuedAvatarUrl('x.png')).toContain(`/${AVATAR_BUCKET_NAME}/`)
  })
})

describe('avatarStorageKeyFromUrl', () => {
  test('round-trips a minted URL back to its key', () => {
    expect(avatarStorageKeyFromUrl(buildIssuedAvatarUrl('abc-avatar.png'))).toBe('abc-avatar.png')
  })

  test('keeps a key that itself contains slashes whole', () => {
    expect(avatarStorageKeyFromUrl('/api/buckets/avatars/files/2026/08/me.png')).toBe(
      '2026/08/me.png'
    )
  })

  test('keeps a key that contains a literal /files/ segment whole', () => {
    // The split is on the FIRST `/files/`, so a key that repeats the marker
    // must not be truncated at the second one.
    expect(avatarStorageKeyFromUrl('/api/buckets/avatars/files/a/files/b.png')).toBe(
      'a/files/b.png'
    )
  })

  test('reads a key out of a non-avatars bucket too', () => {
    // The predicate accepts any bucket this instance serves, so the extractor
    // must not silently assume `avatars` and mis-slice the rest.
    expect(avatarStorageKeyFromUrl('/api/buckets/other/files/me.png')).toBe('me.png')
  })

  describe('refuses to name an object for a value the instance did not issue', () => {
    // Each of these reaches `StorageService.delete` if it yields a key. An
    // external URL names no local object, so the only correct answer is
    // "delete nothing" — never a best-effort slice of somebody else's path.
    test.each([
      ['https://evil.example/track.gif', 'an absolute URL'],
      ['//evil.example/api/buckets/avatars/files/x.png', 'a protocol-relative URL'],
      ['javascript:alert(1)', 'a javascript: URI'],
      ['/api/buckets/avatars/files/../../../etc/passwd', 'a traversal key'],
      ['/api/tables/contacts/records', 'another API route'],
      ['/api/buckets/avatars/files/', 'an empty key'],
      ['', 'the empty string'],
    ])('%j — %s', (value) => {
      expect(avatarStorageKeyFromUrl(value)).toBeUndefined()
    })

    test.each([
      [null, 'null — the column\'s own "no avatar" value'],
      [undefined, 'undefined'],
      [42, 'a number'],
    ])('%p — %s', (value) => {
      expect(avatarStorageKeyFromUrl(value)).toBeUndefined()
    })
  })
})
