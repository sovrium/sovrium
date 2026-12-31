/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  AccountProvisioner,
  type PasswordReset,
} from '@/application/ports/services/account-provisioner'
import { resolvePasswordPolicy } from '@/domain/models/app/auth/password-policy'
import { resetAccountPasswords } from './reset-account-password'
import type { Auth } from '@/domain/models/app/auth'

/** Run the resets against a provisioner that records what reached it and finds every account. */
const runResets = async (resets: readonly PasswordReset[], authConfig?: Auth) => {
  const reached: string[] = []
  const provisioner = {
    resetPassword: (reset: Readonly<PasswordReset>) => {
      reached.push(reset.email)
      return Effect.succeed({ found: true })
    },
  } as unknown as AccountProvisioner['Service']
  const outcomes = await Effect.runPromise(
    resetAccountPasswords(resets, resolvePasswordPolicy(authConfig)).pipe(
      Effect.provideService(AccountProvisioner, provisioner)
    )
  )
  return { outcomes, reached }
}

const minimumTwelve = {
  strategies: [{ type: 'emailAndPassword' as const, minPasswordLength: 12 }],
} as Auth

describe('resetAccountPasswords', () => {
  test('a password within the default bounds reaches the provisioner', async () => {
    const { outcomes, reached } = await runResets([
      { email: 'ada@example.com', password: 'a'.repeat(8) },
    ])
    expect(outcomes).toEqual([{ ok: true, email: 'ada@example.com' }])
    expect(reached).toEqual(['ada@example.com'])
  })

  test('a password shorter than 8 is refused before anything is stored', async () => {
    const { outcomes, reached } = await runResets([
      { email: 'ada@example.com', password: 'a'.repeat(7) },
    ])
    expect(outcomes).toEqual([
      {
        ok: false,
        email: 'ada@example.com',
        message: 'Password must be at least 8 characters',
      },
    ])
    expect(reached).toEqual([])
  })

  test('a password longer than 128 is refused, so the account is never locked out', async () => {
    const { outcomes, reached } = await runResets([
      { email: 'ada@example.com', password: 'a'.repeat(129) },
    ])
    expect(outcomes).toEqual([
      {
        ok: false,
        email: 'ada@example.com',
        message: 'Password must not exceed 128 characters',
      },
    ])
    expect(reached).toEqual([])
  })

  test('exactly 128 characters is accepted', async () => {
    const { outcomes } = await runResets([{ email: 'ada@example.com', password: 'a'.repeat(128) }])
    expect(outcomes).toEqual([{ ok: true, email: 'ada@example.com' }])
  })

  test("the app's higher minimum is enforced", async () => {
    const { outcomes, reached } = await runResets(
      [
        { email: 'ada@example.com', password: 'a'.repeat(11) },
        { email: 'bob@example.com', password: 'a'.repeat(12) },
      ],
      minimumTwelve
    )
    expect(outcomes).toEqual([
      {
        ok: false,
        email: 'ada@example.com',
        message: 'Password must be at least 12 characters',
      },
      { ok: true, email: 'bob@example.com' },
    ])
    expect(reached).toEqual(['bob@example.com'])
  })
})
