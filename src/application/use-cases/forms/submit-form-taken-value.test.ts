/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { UniqueConstraintViolationError } from '@/domain/errors'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { takenValueRefusal } from './submit-form-taken-value'
import type { App } from '@/domain/models/app'

/**
 * A sign-up list: anyone may add a handle, the site lists the confirmed ones,
 * and a handle must be unique. `handleRead` decides who reads the handle.
 */
const signUpApp = (
  extra: Readonly<Record<string, unknown>> = {},
  handleRead: 'all' | 'authenticated' = 'all'
): App =>
  ({
    name: 'sign-ups',
    tables: [
      {
        id: 1,
        name: 'sign_ups',
        fields: [
          { id: 1, name: 'handle', type: 'single-line-text', unique: true },
          { id: 2, name: 'state', type: 'single-line-text' },
        ],
        permissions: {
          read: 'all',
          create: 'all',
          fields: [{ field: 'handle', read: handleRead }],
        },
        rowLevelPermissions: {
          read: { when: { field: 'state', operator: 'eq', value: 'confirmed' } },
        },
      },
    ],
    forms: [
      {
        id: 1,
        name: 'join',
        submitTo: { table: 'sign_ups' },
        fields: [{ kind: 'table-field', column: 'handle' }],
      },
    ],
    ...extra,
  }) as unknown as App

/** The refusal a visitor with no session gets when `holder` already holds her handle. */
const refusalFor = async (app: App, holder: Readonly<Record<string, unknown>>) => {
  const unique = new UniqueConstraintViolationError('taken', undefined, 'handle')
  const tables = { listRecords: () => Effect.succeed([holder]) }
  const answer = await Effect.runPromise(
    takenValueRefusal({
      app,
      form: (app.forms ?? [])[0] as never,
      mapped: { handle: 'ada' },
      unique,
      submitterUserId: undefined,
      visitor: undefined,
      lang: undefined,
    }).pipe(
      Effect.provideService(TableRepository, tables as never),
      Effect.provideService(DataSourceRepository, {} as never),
      Effect.provideService(AuthRepository, {} as never),
      withinReach(NEUTRAL_REACH)
    )
  )
  return answer === unique ? 'generic' : 'named'
}

describe('takenValueRefusal with no auth block', () => {
  test('names the field when the record holding the value is one the visitor reads', async () => {
    const holder = { id: 1, handle: 'ada', state: 'confirmed' }
    expect(await refusalFor(signUpApp(), holder)).toBe('named')
  })

  test('names nothing when the read rule hides the record holding the value', async () => {
    const holder = { id: 1, handle: 'ada', state: 'pending' }
    expect(await refusalFor(signUpApp(), holder)).toBe('generic')
  })

  test('names nothing when the field is kept to signed-in readers', async () => {
    const holder = { id: 1, handle: 'ada', state: 'confirmed' }
    expect(await refusalFor(signUpApp({}, 'authenticated'), holder)).toBe('generic')
  })

  test('the operator console mounted into an app is told which field', async () => {
    const holder = { id: 1, handle: 'ada', state: 'pending' }
    expect(await refusalFor(signUpApp({ mountBasePath: '/_admin' }), holder)).toBe('named')
  })
})
