/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Data, Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  NO_GRANT_ROLE,
  SIGNED_OUT_VISITOR_ROLE,
} from '@/domain/models/app/auth/permission-evaluation'
import { rulesWriterOf } from './run-starter'
import type { AutomationContext } from '../shared'
import type { App } from '@/domain/models/app'

const app = {
  name: 'studio',
  auth: {
    strategies: [{ type: 'emailAndPassword' }],
    roles: [{ name: 'bookkeeping', level: 85 }],
  },
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [{ id: 1, name: 'number', type: 'integer' }],
      rules: [
        {
          name: 'number-kept',
          kind: 'lock',
          when: { field: 'number', operator: 'isNotEmpty' },
          exemptRoles: ['bookkeeping'],
          message: 'The number stays.',
        },
      ],
    },
    { id: 2, name: 'notes', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
  ],
} as unknown as App

class RoleUnread extends Data.TaggedError('RoleUnread') {}

const run = { name: 'number', id: 'a1' } as const

/** The writer the rules of `tableName` judge the run as, and how often her role was read. */
const writerFor = async (
  automation: AutomationContext,
  tableName: string,
  storedRole: Effect.Effect<string, RoleUnread> = Effect.succeed('bookkeeping')
) => {
  let reads = 0
  const writer = await Effect.runPromise(
    rulesWriterOf(app, automation, tableName).pipe(
      Effect.provideService(AuthRepository, {
        getUserRole: () => {
          reads += 1
          return storedRole
        },
        getUserGroups: () => Effect.succeed(['accounting']),
      } as unknown as AuthRepository['Service']),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { writer, reads }
}

describe('rulesWriterOf', () => {
  const acting = { ...run, userId: 'u-books', startedByHand: true } as const

  test('a run acting for someone is judged with her role and groups', async () => {
    expect((await writerFor(acting, 'invoices')).writer).toEqual({
      role: 'bookkeeping',
      groups: ['accounting'],
    })
  })

  test('a run acting for nobody has no role, even when it knows who caused it', async () => {
    expect(await writerFor({ ...run, userId: 'u-books' }, 'invoices')).toEqual({
      writer: undefined,
      reads: 0,
    })
  })

  test('nothing is read for a table without rules', async () => {
    expect(await writerFor(acting, 'notes')).toEqual({ writer: undefined, reads: 0 })
  })

  test('a role the app no longer declares, or one that cannot be read, exempts nobody', async () => {
    const undeclared = await writerFor(acting, 'invoices', Effect.succeed('auditor'))
    expect(undeclared.writer?.role).toBe(NO_GRANT_ROLE)
    const unread = await writerFor(acting, 'invoices', Effect.fail(new RoleUnread()))
    expect(unread.writer?.role).toBe(NO_GRANT_ROLE)
  })

  test('a visitor is judged as a visitor, and a run that lost its starter as no one', async () => {
    const visitor = { ...run, startedByHand: true, startedAsGuest: true } as const
    expect((await writerFor(visitor, 'invoices')).writer).toEqual({
      role: SIGNED_OUT_VISITOR_ROLE,
      groups: [],
    })
    expect((await writerFor({ ...run, startedByHand: true }, 'invoices')).writer).toBeUndefined()
  })
})
