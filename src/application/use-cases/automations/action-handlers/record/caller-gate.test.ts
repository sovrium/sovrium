/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { NO_GRANT_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import {
  callerMayWrite,
  callerRefusal,
  deletesOf,
  engineKeptPayloadRefusal,
  engineKeptRefusal,
  updatesOf,
} from './caller-gate'
import { callerLinkReader } from './run-starter'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

const app = {
  name: 'desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'tasks',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: ['member'], update: ['member'], delete: ['member'] },
    },
    {
      id: 2,
      name: 'notes',
      fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
      permissions: { read: ['member'], update: ['member'], delete: ['member'] },
    },
  ],
} as unknown as App

/** Counts every load of the caller's identity: her standing, role, groups and access roles. */
const probe = () => {
  const calls = { standing: 0, role: 0, groups: 0, accessRoles: 0 }
  const layer = Layer.mergeAll(
    Layer.succeed(AuthRepository, {
      isActiveUser: () => {
        calls.standing += 1
        return Effect.succeed(true)
      },
      getUserRole: () => {
        calls.role += 1
        return Effect.succeed('member')
      },
      getUserGroups: () => {
        calls.groups += 1
        return Effect.succeed([])
      },
      findUserEmailById: () => Effect.void,
    } as unknown as AuthRepository['Service']),
    Layer.succeed(DataSourceRepository, {
      fetchUserAccessRoles: () => {
        calls.accessRoles += 1
        return Effect.succeed([])
      },
      fetchUserAssignments: () => Effect.succeed([]),
    } as unknown as DataSourceRepository['Service']),
    Layer.succeed(TableRepository, {
      getRecord: (_session: unknown, _table: string, id: string) =>
        Effect.succeed({ id, title: `Row ${id}` }),
    } as unknown as TableRepository['Service'])
  )
  return { calls, layer }
}

/** A step's refusal, judged with a probe counting every identity load. */
const judged = async <A>(
  program: Effect.Effect<
    A,
    never,
    AuthRepository | DataSourceRepository | TableRepository | OrganizationBoundary
  >
) => {
  const { calls, layer } = probe()
  return {
    answer: await Effect.runPromise(
      program.pipe(Effect.provide(layer), withinReach(NEUTRAL_REACH))
    ),
    calls,
  }
}

const ids = (count: number) => Array.from({ length: count }, (_, index) => String(index + 1))

const startedByAna = { name: 'tidy', id: 'a1', userId: 'u-ana', startedByHand: true } as const

describe('a hand-started batch checks its caller once', () => {
  test('a batch of 50 rows on one table loads her identity once', async () => {
    const { calls, layer } = probe()
    const allowed = await Effect.runPromise(
      callerMayWrite(app, startedByAna, updatesOf('tasks', ids(50), { title: 'Done' })).pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(allowed).toBe(true)
    expect(calls).toEqual({ standing: 1, role: 1, groups: 1, accessRoles: 1 })
  })

  test('a batch over two tables loads her identity once per table', async () => {
    const { calls, layer } = probe()
    const requests = [
      ...updatesOf('tasks', ids(30), { title: 'Done' }),
      ...deletesOf('notes', ids(20)),
      ...updatesOf('tasks', ['31'], { title: 'Done' }),
    ]
    const allowed = await Effect.runPromise(
      callerMayWrite(app, startedByAna, requests).pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(allowed).toBe(true)
    expect(calls).toEqual({ standing: 2, role: 2, groups: 2, accessRoles: 2 })
  })

  test('one refused row refuses the batch', async () => {
    const { layer } = probe()
    const allowed = await Effect.runPromise(
      callerMayWrite(app, startedByAna, [
        ...updatesOf('tasks', ids(5), { title: 'Done' }),
        ...deletesOf('missing_table', ['1']),
      ]).pipe(Effect.provide(layer), withinReach(NEUTRAL_REACH))
    )
    expect(allowed).toBe(false)
  })

  test('a run nobody started reads no identity at all', async () => {
    const { calls, layer } = probe()
    const allowed = await Effect.runPromise(
      callerMayWrite(app, { name: 'tidy', id: 'a1' }, updatesOf('tasks', ids(5), {})).pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(allowed).toBe(true)
    expect(calls).toEqual({ standing: 0, role: 0, groups: 0, accessRoles: 0 })
  })
})

/** Tasks declaring a trash date and a second created-at field, `logged_on` under `loggedOnRule`. */
const stampedTasks = (loggedOnRule: readonly string[] | undefined) =>
  ({
    ...app,
    tables: [
      {
        id: 1,
        name: 'tasks',
        fields: [
          { id: 1, name: 'title', type: 'single-line-text' },
          { id: 2, name: 'deleted_at', type: 'deleted-at' },
          { id: 3, name: 'logged_on', type: 'created-at' },
        ],
        permissions: {
          read: ['member'],
          create: ['member'],
          update: ['member'],
          fields:
            loggedOnRule === undefined
              ? []
              : [{ field: 'logged_on', read: loggedOnRule, write: loggedOnRule }],
        },
      },
    ],
  }) as unknown as App

describe('a record step never sets a column the engine keeps, in every run', () => {
  const nobody = { name: 'sync', id: 'a2' } as const

  test('a templated key naming one fails the step with the records API sentence, before any identity is read', async () => {
    // A batch update whose items were filled from a webhook body.
    const requests = [
      ...updatesOf('tasks', ['1'], { title: 'Done' }),
      ...updatesOf('tasks', ['2'], { deleted_at: '2020-01-01T00:00:00.000Z' }),
    ]
    const { layer: unread } = probe()
    expect(
      await Effect.runPromise(
        engineKeptRefusal(app, nobody, requests).pipe(
          Effect.provide(unread),
          withinReach(NEUTRAL_REACH)
        )
      )
    ).toBe("Cannot write to readonly field 'deleted_at'")
    for (const automation of [startedByAna, nobody]) {
      const { calls, layer } = probe()
      const refused = await Effect.runPromise(
        callerRefusal(app, automation, requests, 'batch').pipe(
          Effect.provide(layer),
          withinReach(NEUTRAL_REACH)
        )
      )
      expect(refused).toEqual({
        status: 'failure',
        error: "Cannot write to readonly field 'deleted_at'",
      })
      expect(calls).toEqual({ standing: 0, role: 0, groups: 0, accessRoles: 0 })
    }
  })

  test('a run nobody started is refused the same as one started by hand, and a whole batch payload is judged at once', async () => {
    const payloads = [{ title: 'A' }, { title: 'B', created_by: 'x' }]
    for (const automation of [startedByAna, nobody]) {
      const { answer } = await judged(
        engineKeptPayloadRefusal({ app, automation, tableName: 'tasks' }, payloads, 'create')
      )
      expect(answer).toBe("Cannot write to readonly field 'created_by'")
    }
    const { answer } = await judged(
      engineKeptPayloadRefusal(
        { app, automation: startedByAna, tableName: 'tasks' },
        [{ title: 'A' }],
        'update'
      )
    )
    expect(answer).toBeUndefined()
  })

  test('a declared authorship field its starter may not use is refused as an undeclared one; the system keeps its rule', async () => {
    const authored = {
      ...app,
      tables: [
        {
          id: 1,
          name: 'tasks',
          fields: [
            { id: 1, name: 'title', type: 'single-line-text' },
            { id: 2, name: 'created_by', type: 'created-by' },
          ],
          permissions: {
            read: ['member'],
            create: ['member'],
            fields: [{ field: 'created_by', read: ['admin'], write: ['admin'] }],
          },
        },
      ],
    } as unknown as App
    const payloads = [{ title: 'A', created_by: 'x' }]
    const asAna = await judged(
      engineKeptPayloadRefusal(
        { app: authored, automation: startedByAna, tableName: 'tasks' },
        payloads,
        'create'
      )
    )
    expect(asAna.answer).toBe("Cannot write to readonly field 'created_by'")
    const asSystem = await judged(
      engineKeptPayloadRefusal(
        { app: authored, automation: nobody, tableName: 'tasks' },
        payloads,
        'create'
      )
    )
    expect(asSystem.answer).toBeUndefined()
    expect(asSystem.calls).toEqual({ standing: 0, role: 0, groups: 0, accessRoles: 0 })
  })

  test('a declared created-at, updated-at or deleted-at field is left to the engine in every run, whatever its name: the step is not refused over it', async () => {
    for (const automation of [startedByAna, nobody]) {
      for (const name of ['deleted_at', 'logged_on']) {
        const { answer } = await judged(
          engineKeptPayloadRefusal(
            { app: stampedTasks(undefined), automation, tableName: 'tasks' },
            [{ title: 'A', [name]: null }],
            'update'
          )
        )
        expect(answer).toBeUndefined()
      }
    }
    const hidden = { app: stampedTasks(['admin']), tableName: 'tasks' }
    const payloads = [{ title: 'A', logged_on: '2020-01-01' }]
    for (const automation of [startedByAna, nobody]) {
      const { answer } = await judged(
        engineKeptPayloadRefusal({ ...hidden, automation }, payloads, 'create')
      )
      expect(answer).toBeUndefined()
    }
  })

  test('a write naming none of them passes without reading its starter, and a delete writes no value', async () => {
    const updated = await judged(
      engineKeptRefusal(app, startedByAna, updatesOf('tasks', ['1'], { title: 'Done' }))
    )
    expect(updated.answer).toBeUndefined()
    expect(updated.calls).toEqual({ standing: 0, role: 0, groups: 0, accessRoles: 0 })
    expect(
      (await judged(engineKeptRefusal(app, startedByAna, deletesOf('tasks', ['1'])))).answer
    ).toBeUndefined()
  })
})

describe('the reader a run links and reads as', () => {
  /** The role `callerLinkReader` judges an account stored as `stored` on, in `judging`. */
  const linkReaderRole = (judging: App, stored: string): Promise<string> =>
    Effect.runPromise(
      callerLinkReader(judging, 'user-1').pipe(
        Effect.map((reader) => reader.role),
        Effect.provideService(AuthRepository, {
          getUserRole: () => Effect.succeed(stored),
          getUserGroups: () => Effect.succeed([]),
        } as unknown as AuthRepository['Service']),
        withinReach(NEUTRAL_REACH)
      )
    )
  const declaring = { ...app, auth: { ...app.auth, roles: [{ name: 'editor' }] } } as App

  test('keeps a role the app declares', async () => {
    expect(await linkReaderRole(declaring, 'editor')).toBe('editor')
  })

  test('grants nothing on a role the app no longer declares', async () => {
    expect(await linkReaderRole(app, 'editor')).toBe(NO_GRANT_ROLE)
  })
})
