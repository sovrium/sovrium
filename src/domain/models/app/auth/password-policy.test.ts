/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEFAULT_PASSWORD_MIN_LENGTH, resolvePasswordPolicy } from './password-policy'
import { MAX_PASSWORD_LENGTH } from './strategies/strategy'
import type { Auth } from '@/domain/models/app/auth'

describe('resolvePasswordPolicy', () => {
  test('returns defaults when authConfig is undefined', () => {
    expect(resolvePasswordPolicy(undefined)).toEqual({
      minLength: DEFAULT_PASSWORD_MIN_LENGTH,
      maxLength: MAX_PASSWORD_LENGTH,
    })
  })

  test('returns defaults when strategies array is missing', () => {
    expect(resolvePasswordPolicy({} as Auth)).toEqual({
      minLength: DEFAULT_PASSWORD_MIN_LENGTH,
      maxLength: MAX_PASSWORD_LENGTH,
    })
  })

  test('returns defaults when emailAndPassword strategy is absent', () => {
    const authConfig = {
      strategies: [{ type: 'magicLink' as const }],
    } as Auth
    expect(resolvePasswordPolicy(authConfig)).toEqual({
      minLength: DEFAULT_PASSWORD_MIN_LENGTH,
      maxLength: MAX_PASSWORD_LENGTH,
    })
  })

  test('returns defaults when strategy is present without overrides', () => {
    const authConfig = {
      strategies: [{ type: 'emailAndPassword' as const }],
    } as Auth
    expect(resolvePasswordPolicy(authConfig)).toEqual({
      minLength: DEFAULT_PASSWORD_MIN_LENGTH,
      maxLength: MAX_PASSWORD_LENGTH,
    })
  })

  test('returns configured minPasswordLength', () => {
    const authConfig = {
      strategies: [{ type: 'emailAndPassword' as const, minPasswordLength: 12 }],
    } as Auth
    expect(resolvePasswordPolicy(authConfig)).toEqual({
      minLength: 12,
      maxLength: MAX_PASSWORD_LENGTH,
    })
  })

  test('the maximum is 128 whatever the strategy says', () => {
    const authConfig = {
      strategies: [
        { type: 'oauth' as const, providers: ['google'] as const },
        { type: 'emailAndPassword' as const, minPasswordLength: 10 },
      ],
    } as Auth
    expect(resolvePasswordPolicy(authConfig)).toEqual({ minLength: 10, maxLength: 128 })
  })

  test('a removed maxPasswordLength left on an untyped config does not move the maximum', () => {
    const authConfig = {
      strategies: [{ type: 'emailAndPassword', maxPasswordLength: 256 }],
    } as unknown as Auth
    expect(resolvePasswordPolicy(authConfig).maxLength).toBe(128)
  })

  test('a minimum below the floor is raised to 8', () => {
    const authConfig = {
      strategies: [{ type: 'emailAndPassword', minPasswordLength: 4 }],
    } as unknown as Auth
    expect(resolvePasswordPolicy(authConfig)).toEqual({ minLength: 8, maxLength: 128 })
  })

  test('a minimum above the maximum is lowered to 128', () => {
    const authConfig = {
      strategies: [{ type: 'emailAndPassword', minPasswordLength: 200 }],
    } as unknown as Auth
    expect(resolvePasswordPolicy(authConfig)).toEqual({ minLength: 128, maxLength: 128 })
  })

  test('default constants match documented values (8 / 128)', () => {
    expect(DEFAULT_PASSWORD_MIN_LENGTH).toBe(8)
    expect(MAX_PASSWORD_LENGTH).toBe(128)
  })
})
