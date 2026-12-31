/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  THROWAWAY_RUNTIME_MANIFEST_ENV,
  withoutThrowawayOptOut,
} from './throwaway-runtime-manifest'

const ROOT = resolve(import.meta.dir, '..', '..')

describe('withoutThrowawayOptOut', () => {
  test('drops the opt-out and nothing else', () => {
    expect(
      withoutThrowawayOptOut({ PATH: '/usr/bin', [THROWAWAY_RUNTIME_MANIFEST_ENV]: ROOT })
    ).toEqual({ PATH: '/usr/bin' })
  })

  test('drops undefined values, so the result is a spawnable env', () => {
    expect(withoutThrowawayOptOut({ A: 'a', B: undefined })).toEqual({ A: 'a' })
  })

  test('does not mutate its input', () => {
    const env = { [THROWAWAY_RUNTIME_MANIFEST_ENV]: ROOT }
    withoutThrowawayOptOut(env)
    expect(env).toEqual({ [THROWAWAY_RUNTIME_MANIFEST_ENV]: ROOT })
  })
})

/**
 * The scrub is a property of each ENTRY POINT, so a deleted line is silent: the
 * build keeps working and the opt-out quietly reaches it again. Each entry point
 * that can reach the runtime-manifest generator is pinned to the line that
 * keeps the opt-out out. A new build path belongs in this table.
 */
describe('every non-throwaway build entry point scrubs the opt-out', () => {
  const ENTRY_POINTS: readonly (readonly [string, RegExp])[] = [
    ['scripts/drift/check-generated-assets-drift.ts', /withoutThrowawayOptOut\(base\)/],
    ['scripts/build/ensure-binary.ts', /env: withoutThrowawayOptOut\(process\.env\)/],
    ['scripts/release/release-files.ts', /withoutThrowawayOptOut\(getExtendedEnv\(\)\)/],
    ['.github/workflows/ci.yml', /^ {2}SOVRIUM_THROWAWAY_RUNTIME_MANIFEST_ROOT: ''$/m],
    ['.github/workflows/release.yml', /^ {2}SOVRIUM_THROWAWAY_RUNTIME_MANIFEST_ROOT: ''$/m],
    ['.github/workflows/desktop-build.yml', /^ {2}SOVRIUM_THROWAWAY_RUNTIME_MANIFEST_ROOT: ''$/m],
  ]

  test.each(ENTRY_POINTS.map(([file, pattern]) => [file, pattern] as const))(
    '%s',
    (file, pattern) => {
      expect(readFileSync(join(ROOT, file), 'utf8')).toMatch(pattern)
    }
  )

  test('the variable name the shell and YAML lines spell is the constant', () => {
    expect(THROWAWAY_RUNTIME_MANIFEST_ENV).toBe('SOVRIUM_THROWAWAY_RUNTIME_MANIFEST_ROOT')
  })
})
