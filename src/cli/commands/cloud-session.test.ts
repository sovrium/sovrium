/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Result } from 'effect'
import { isOwnerOnly, resolveCloudOrigin } from './cloud-session'

/**
 * The two rules every `login` / `deploy` call passes through before the
 * network: who may read the sign-in file, and which address a key may be
 * sent to. The E2E specs cover each refusal through the CLI; these pin the
 * boundaries a spec cannot enumerate.
 */

describe('isOwnerOnly', () => {
  test('accepts a file only its owner can read or write', () => {
    expect(isOwnerOnly(0o600, 'darwin')).toBe(true)
    expect(isOwnerOnly(0o400, 'linux')).toBe(true)
  })

  test('refuses any bit for the group or for others', () => {
    expect(isOwnerOnly(0o644, 'darwin')).toBe(false)
    expect(isOwnerOnly(0o640, 'linux')).toBe(false)
    expect(isOwnerOnly(0o604, 'linux')).toBe(false)
  })

  test('has nothing to check on Windows, where every file reads as 0666', () => {
    expect(isOwnerOnly(0o666, 'win32')).toBe(true)
  })
})

const resolve = (raw: string) => Effect.runSync(Effect.result(resolveCloudOrigin(raw)))

describe('resolveCloudOrigin', () => {
  test('keeps the origin of an https address and drops any path', () => {
    const resolved = resolve('https://cloud.example.com/some/page?x=1')
    expect(Result.isSuccess(resolved) && resolved.success.href).toBe('https://cloud.example.com/')
  })

  test('refuses plain http to a public host, naming https://', () => {
    const resolved = resolve('http://cloud.example.com')
    expect(Result.isFailure(resolved)).toBe(true)
    expect(Result.isFailure(resolved) && resolved.failure.headline).toContain('https://')
  })

  test('refuses something that is not an http(s) address', () => {
    expect(Result.isFailure(resolve('cloud.example.com'))).toBe(true)
    expect(Result.isFailure(resolve('ftp://cloud.example.com'))).toBe(true)
  })
})
