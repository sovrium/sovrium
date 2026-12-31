/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit } from 'effect'
import { branchOf, isPlainBranchName } from './preview-branch'
import type { FlagOccurrence } from '@/cli/runtime/flag-schema'

const bare = (next: string | undefined): FlagOccurrence => ({
  given: true,
  bare: true,
  joined: false,
  first: '--branch',
  next,
})

describe('isPlainBranchName', () => {
  test.each(['main', 'feature/invoice-pdf', 'fix_2.1', 'a'.repeat(100)])('accepts %p', (name) => {
    expect(isPlainBranchName(name)).toBe(true)
  })

  test.each(['', '-rf', '/main', 'feature/../main', 'fix login form', 'a;b', 'a'.repeat(101)])(
    'refuses %p',
    (name) => {
      expect(isPlainBranchName(name)).toBe(false)
    }
  )
})

describe('branchOf', () => {
  test('reads the token after --branch as given, and refuses one that is not plain', () => {
    expect(Effect.runSync(branchOf(bare('feature/a')))).toBe('feature/a')
    const refused = Effect.runSyncExit(branchOf(bare('-rf')))
    expect(Exit.isFailure(refused)).toBe(true)
    expect(JSON.stringify(refused)).toContain('-rf')
  })

  test('reads --branch=<name>, and is absent when the flag is', () => {
    const joined: FlagOccurrence = {
      given: true,
      bare: false,
      joined: true,
      first: '--branch=release/1.2',
      next: undefined,
    }
    expect(Effect.runSync(branchOf(joined))).toBe('release/1.2')
    const absent: FlagOccurrence = {
      given: false,
      bare: false,
      joined: false,
      first: undefined,
      next: undefined,
    }
    expect(Effect.runSync(branchOf(absent))).toBeUndefined()
  })

  test('refuses a --branch given no name', () => {
    expect(Exit.isFailure(Effect.runSyncExit(branchOf(bare(undefined))))).toBe(true)
  })
})
