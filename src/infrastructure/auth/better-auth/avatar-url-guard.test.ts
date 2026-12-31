/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { applyAvatarUrlGuard } from './avatar-url-guard'

/**
 * The guard reads only `ctx.path` and `ctx.body`, so a structural stand-in is
 * enough — and is deliberately used INSTEAD of `mock.module()`, which
 * contaminates Bun's process-global module cache for every other test file in
 * the run (see the same note on `admin-role-guards`' injectable deps).
 */
const ctx = (path: string, body?: unknown) =>
  ({ path, body }) as unknown as Parameters<typeof applyAvatarUrlGuard>[0]

/** Assert the guard refuses, and that it refuses with a 400 specifically. */
const expectRefused = (path: string, body: unknown) => {
  expect(() => applyAvatarUrlGuard(ctx(path, body))).toThrow(APIError)
  try {
    applyAvatarUrlGuard(ctx(path, body))
    throw new Error('guard did not throw')
  } catch (error) {
    expect(error).toBeInstanceOf(APIError)
    expect((error as APIError).status).toBe('BAD_REQUEST')
  }
}

/** The four endpoints a client can reach the column through, and where it sits. */
const BODY_PATHS = ['/sign-up/email', '/update-user']
const DATA_PATHS = ['/admin/create-user', '/admin/update-user']

/** `test.each` tables. Rows must be tuples, so a bare string list will not do. */
const rows = (paths: readonly string[]): [string][] => paths.map((path) => [path])
const cross = (paths: readonly string[], images: readonly string[]): [string, string][] =>
  paths.flatMap((path) => images.map((image): [string, string] => [path, image]))

describe('applyAvatarUrlGuard', () => {
  describe('refuses a client-supplied image on every path that writes the column', () => {
    // None of these is an address of this instance's own files, so none may
    // reach a column other users' browsers render.
    const hostile = [
      'https://evil.example/track.gif',
      'javascript:alert(1)',
      '//evil.example/track.gif',
      'data:image/png;base64,AAAA',
      // Correctly SHAPED but not necessarily the caller's object: shape is not
      // consent, so this is refused too.
      '/api/buckets/avatars/files/not-mine.png',
    ]

    test.each(cross(BODY_PATHS, hostile))('%s refuses body.image=%s', (path, image) => {
      expectRefused(path, { image })
    })

    test.each(cross(DATA_PATHS, hostile))('%s refuses body.data.image=%s', (path, image) => {
      expectRefused(path, { data: { image } })
    })

    test('/sign-up/email is guarded even though it is UNAUTHENTICATED', () => {
      // No session is needed to sign up, so the guard covers this road too.
      expectRefused('/sign-up/email', {
        email: 'a@example.com',
        password: 'Passw0rd!',
        name: 'A',
        image: 'https://evil.example/track.gif',
      })
    })
  })

  describe('lets legitimate traffic through', () => {
    test.each(rows(BODY_PATHS))('%s allows an explicit null — clearing the avatar', (path) => {
      expect(() => applyAvatarUrlGuard(ctx(path, { image: null }))).not.toThrow()
    })

    test.each(rows(DATA_PATHS))('%s allows an explicit null under data', (path) => {
      expect(() => applyAvatarUrlGuard(ctx(path, { data: { image: null } }))).not.toThrow()
    })

    test.each(rows([...BODY_PATHS, ...DATA_PATHS]))(
      '%s allows a request that does not mention image at all',
      (path) => {
        // A plain name change must keep working; absent is not the same as null.
        expect(() => applyAvatarUrlGuard(ctx(path, { name: 'New Name' }))).not.toThrow()
        expect(() => applyAvatarUrlGuard(ctx(path, { data: { name: 'New Name' } }))).not.toThrow()
      }
    )

    test('an unrelated path is untouched even when its body carries an image', () => {
      // The guard is path-scoped: it must not police endpoints that never
      // write the column.
      expect(() =>
        applyAvatarUrlGuard(ctx('/sign-in/email', { image: 'https://evil.example/x.gif' }))
      ).not.toThrow()
    })

    test.each(rows([...BODY_PATHS, ...DATA_PATHS]))('%s tolerates a missing body', (path) => {
      expect(() => applyAvatarUrlGuard(ctx(path, undefined))).not.toThrow()
    })

    test('a non-object data field does not crash the guard', () => {
      expect(() => applyAvatarUrlGuard(ctx('/admin/update-user', { data: 'nope' }))).not.toThrow()
      expect(() => applyAvatarUrlGuard(ctx('/admin/update-user', { data: null }))).not.toThrow()
    })
  })

  describe('reads the field from the right place per path', () => {
    test('a data-path is NOT fooled by a top-level image', () => {
      // `/admin/update-user` nests its mutation under `data`, so a top-level
      // `image` is not what Better Auth writes — refusing it would reject a
      // request that was never dangerous.
      expect(() =>
        applyAvatarUrlGuard(ctx('/admin/update-user', { image: 'https://evil.example/x.gif' }))
      ).not.toThrow()
    })

    test('a body-path is NOT fooled by a nested image', () => {
      expect(() =>
        applyAvatarUrlGuard(ctx('/update-user', { data: { image: 'https://evil.example/x.gif' } }))
      ).not.toThrow()
    })
  })
})
