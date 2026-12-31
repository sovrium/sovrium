/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { describe, expect, test } from 'bun:test'
import { BINARY_PATH, PROJECT_ROOT } from '../../scripts/build/binary-build-stamp'
import {
  E2E_BINARY_ENV,
  E2E_BINARY_VERIFIED_ENV,
  SOURCE_CLI_ENTRY,
  binaryVerdict,
  e2eBinaryPath,
  pinServerRuntime,
  resolveServerCommand,
  sovriumArgv,
} from './spawn-sovrium'

const SOURCE = ['bun', 'run', SOURCE_CLI_ENTRY]

/** An env in which the binary counts as already verified by global setup. */
const verifiedEnv = (path: string): NodeJS.ProcessEnv => ({
  [E2E_BINARY_ENV]: path,
  [E2E_BINARY_VERIFIED_ENV]: path,
})

describe('e2eBinaryPath', () => {
  test('is undefined when the variable is unset or blank', () => {
    expect(e2eBinaryPath({})).toBeUndefined()
    expect(e2eBinaryPath({ [E2E_BINARY_ENV]: '  ' })).toBeUndefined()
  })

  test('resolves a relative value against the repository root', () => {
    expect(e2eBinaryPath({ [E2E_BINARY_ENV]: './sovrium' })).toBe(join(PROJECT_ROOT, 'sovrium'))
    expect(e2eBinaryPath({ [E2E_BINARY_ENV]: '/abs/sovrium' })).toBe('/abs/sovrium')
  })
})

describe('resolveServerCommand', () => {
  test('runs source, by absolute entry point, when no binary is named', () => {
    expect(resolveServerCommand({ env: {} })).toEqual(SOURCE)
  })

  test('runs the binary when one is named and verified', () => {
    expect(resolveServerCommand({ env: verifiedEnv('/abs/sovrium') })).toEqual(['/abs/sovrium'])
  })

  test("'source' wins over the environment", () => {
    expect(resolveServerCommand({ env: verifiedEnv('/abs/sovrium'), runtime: 'source' })).toEqual(
      SOURCE
    )
  })

  test('a pinned runtime applies until it is undone', () => {
    const undo = pinServerRuntime('source')
    try {
      expect(resolveServerCommand({ env: verifiedEnv('/abs/sovrium') })).toEqual(SOURCE)
    } finally {
      undo()
    }
    expect(resolveServerCommand({ env: verifiedEnv('/abs/sovrium') })).toEqual(['/abs/sovrium'])
  })

  test('refuses LOUDLY, never falling back to source, when the binary is unusable', () => {
    // Not verified by global setup, and the path does not exist: the run must
    // stop, because a quiet fallback makes "ran on the binary" unfalsifiable.
    expect(() =>
      resolveServerCommand({ env: { [E2E_BINARY_ENV]: '/nonexistent/sovrium' } })
    ).toThrow(/not an executable file/)
  })

  test("sovriumArgv is spawn()'s first two arguments, verb appended", () => {
    expect(sovriumArgv(['start', 'app.yaml'], { env: {} })).toEqual([
      'bun',
      ['run', SOURCE_CLI_ENTRY, 'start', 'app.yaml'],
    ])
    expect(sovriumArgv(['build'], { env: verifiedEnv('/abs/sovrium') })).toEqual([
      '/abs/sovrium',
      ['build'],
    ])
  })
})

const fresh = () => ({ current: true, reason: 'built from matching inputs' })
const stale = () => ({ current: false, reason: 'build inputs changed since then' })
const exploding = () => {
  throw new Error('freshness must not be computed')
}

describe('binaryVerdict', () => {
  test('accepts the stamped binary when it is fresh', () => {
    expect(
      binaryVerdict({ path: BINARY_PATH, executable: true, isStampedPath: true, freshness: fresh })
    ).toEqual({ ok: true, reason: 'built from matching inputs' })
  })

  test('refuses a stale binary and names the rebuild command', () => {
    const verdict = binaryVerdict({
      path: BINARY_PATH,
      executable: true,
      isStampedPath: true,
      freshness: stale,
    })
    expect(verdict.ok).toBe(false)
    expect(!verdict.ok && verdict.message).toContain('STALE')
    expect(!verdict.ok && verdict.message).toContain('bun run build:binary')
  })

  test('refuses before hashing when the file is missing or is not the stamped one', () => {
    expect(
      binaryVerdict({ path: '/x', executable: false, isStampedPath: true, freshness: exploding }).ok
    ).toBe(false)
    const unstamped = binaryVerdict({
      path: '/elsewhere/sovrium',
      executable: true,
      isStampedPath: false,
      freshness: exploding,
    })
    expect(!unstamped.ok && unstamped.message).toContain('cannot be checked for freshness')
  })
})
