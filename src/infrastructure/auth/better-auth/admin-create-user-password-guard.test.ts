/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { applyAdminCreateUserPasswordGuard } from './admin-create-user-password-guard'
import type { Auth } from '@/domain/models/app/auth'

type Ctx = Parameters<typeof applyAdminCreateUserPasswordGuard>[0]

/** The guard reads only `ctx.path` and `ctx.body`; a structural stand-in suffices. */
const run = (body: unknown, authConfig?: Auth, path = '/admin/create-user'): string | undefined => {
  try {
    applyAdminCreateUserPasswordGuard({ path, body } as unknown as Ctx, authConfig)
    return undefined
  } catch (error) {
    return (error as { message?: string }).message
  }
}

const twelve = { strategies: [{ type: 'emailAndPassword', minPasswordLength: 12 }] } as Auth

describe('applyAdminCreateUserPasswordGuard', () => {
  test('without a configured minimum, the default 8 applies', () => {
    expect(run({ password: 'short12' })).toContain('at least 8 characters')
    expect(run({ password: 'eight888' })).toBeUndefined()
  })

  test('the app-configured minimum binds the administrator', () => {
    expect(run({ password: 'Reception-1' }, twelve)).toContain('at least 12 characters')
    expect(run({ password: 'Reception-12' }, twelve)).toBeUndefined()
  })

  test('the ceiling stays 128', () => {
    expect(run({ password: 'a'.repeat(129) }, twelve)).toContain('not exceed 128 characters')
    expect(run({ password: 'a'.repeat(128) }, twelve)).toBeUndefined()
  })

  test('other paths and a body without a password are left alone', () => {
    expect(run({ password: 'x' }, twelve, '/sign-up/email')).toBeUndefined()
    expect(run({ email: 'a@b.example' }, twelve)).toBeUndefined()
  })
})
