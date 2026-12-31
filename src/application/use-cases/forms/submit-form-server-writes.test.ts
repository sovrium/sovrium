/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import {
  makePasswordHasher,
  PasswordHasher,
  PasswordHashError,
} from '@/application/ports/services/password-hasher'
import { ledgerAnswersOf } from '@/domain/models/app/app-form-ledger-answers-service'
import { serverWritesOf } from './submit-form-server-writes'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const app = {
  name: 'bakery-club',
  tables: [
    {
      id: 1,
      name: 'members',
      fields: [
        { id: 1, name: 'email', type: 'email' },
        { id: 2, name: 'portal_pin', type: 'single-line-text', writeOnly: true },
      ],
    },
  ],
} as unknown as App

const form = {
  id: 1,
  name: 'join-the-club',
  title: 'Join',
  submitTo: { table: 'members' },
  fields: [
    { kind: 'table-field', column: 'email' },
    { kind: 'standalone', name: 'portal_pin', inputType: 'password' },
  ],
} as unknown as Form

describe('serverWritesOf: a password answer', () => {
  test('is stored as an Argon2id hash that verifies, and the ledger keeps ***', async () => {
    const typed = ['Croissant', 'Beurre', String(Date.now())].join('-')
    const writes = await Effect.runPromise(
      serverWritesOf(app, form, { email: 'a@example.org', portal_pin: typed })
    )
    const hash = String(writes.columns['portal_pin'])
    expect(hash).toMatch(/^\$argon2id\$/)
    expect(await Bun.password.verify(typed, hash)).toBe(true)
    expect(writes.mapped).toEqual({ email: 'a@example.org', portal_pin: '***' })
    expect(ledgerAnswersOf(app, form, writes.mapped)).toEqual({
      email: 'a@example.org',
      portal_pin: '***',
    })
  })

  test('an empty answer writes nothing', async () => {
    const writes = await Effect.runPromise(
      serverWritesOf(app, form, { email: 'a@example.org', portal_pin: '' })
    )
    expect(writes.columns).toEqual({})
    expect(writes.mapped).toEqual({ email: 'a@example.org' })
  })
})

describe('serverWritesOf: a hash that cannot be computed', () => {
  test('fails as PasswordHashError and hands back no column to write', async () => {
    const typed = ['Croissant', String(Date.now())].join('-')
    const failure = await Effect.runPromise(
      Effect.flip(
        serverWritesOf(app, form, { email: 'a@example.org', portal_pin: typed }).pipe(
          Effect.provideService(
            PasswordHasher,
            makePasswordHasher(() => Promise.reject(new Error('allocation failed')))
          )
        )
      )
    )
    expect(failure).toBeInstanceOf(PasswordHashError)
    expect(JSON.stringify(failure)).not.toContain(typed)
  })
})
