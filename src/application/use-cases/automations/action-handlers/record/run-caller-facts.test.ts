/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Duration, Effect } from 'effect'
import { TestClock } from 'effect/testing'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { createRunCallerFacts, RUN_CALLER_REUSE_MS, withRunCallerFacts } from './run-caller-facts'

/** Repositories that count each read of a caller fact, by user. */
const countingRepositories = () => {
  const reads: string[] = []
  const note = <A>(what: string, value: A) =>
    Effect.sync(() => {
      reads.push(what)
      return value
    })
  const auth = {
    isActiveUser: (userId: string) => note(`active:${userId}`, true),
    getUserRole: (userId: string) => note(`role:${userId}`, 'member'),
    getUserGroups: (userId: string) => note(`groups:${userId}`, ['sales']),
  } as unknown as AuthRepository['Service']
  const source = {
    fetchUserAccessRoles: (userId: string) => note(`access:${userId}`, ['reviewer']),
    fetchUserAssignments: (userId: string, table: string, role?: string) =>
      note(`assignments:${userId}:${table}:${role ?? ''}`, ['7']),
  } as unknown as DataSourceRepository['Service']
  return { reads, auth, source }
}

/** One record call: the four facts about `userId`, as a record handler reads them. */
const readCaller = (userId: string) =>
  Effect.gen(function* () {
    const auth = yield* AuthRepository
    const source = yield* DataSourceRepository
    return {
      active: yield* auth.isActiveUser(userId),
      role: yield* auth.getUserRole(userId),
      groups: yield* auth.getUserGroups(userId),
      access: yield* source.fetchUserAccessRoles(userId),
      tickets: yield* source.fetchUserAssignments(userId, 'tickets', 'reviewer'),
      invoices: yield* source.fetchUserAssignments(userId, 'invoices', 'reviewer'),
    }
  })

describe('withRunCallerFacts', () => {
  test('a run reads its caller once, however many record calls it makes', async () => {
    const { reads, auth, source } = countingRepositories()
    const cell = createRunCallerFacts()
    const answers = await Effect.runPromise(
      Effect.forEach([1, 2, 3], () => withRunCallerFacts(cell, 'clara', readCaller('clara'))).pipe(
        Effect.provideService(AuthRepository, auth),
        Effect.provideService(DataSourceRepository, source),
        Effect.provide(TestClock.layer()),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(reads).toEqual([
      'active:clara',
      'role:clara',
      'groups:clara',
      'access:clara',
      'assignments:clara:tickets:reviewer',
      'assignments:clara:invoices:reviewer',
    ])
    expect(answers[2]).toEqual({
      active: true,
      role: 'member',
      groups: ['sales'],
      access: ['reviewer'],
      tickets: ['7'],
      invoices: ['7'],
    })
  })

  test('a run still working after the reuse window reads its caller again', async () => {
    const { reads, auth, source } = countingRepositories()
    const cell = createRunCallerFacts()
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* withRunCallerFacts(cell, 'clara', readCaller('clara'))
        yield* TestClock.adjust(Duration.millis(RUN_CALLER_REUSE_MS - 1))
        yield* withRunCallerFacts(cell, 'clara', readCaller('clara'))
        yield* TestClock.adjust(Duration.millis(1))
        yield* withRunCallerFacts(cell, 'clara', readCaller('clara'))
      }).pipe(
        Effect.provideService(AuthRepository, auth),
        Effect.provideService(DataSourceRepository, source),
        Effect.provide(TestClock.layer()),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(reads.filter((read) => read === 'role:clara')).toHaveLength(2)
  })

  test('another run, with its own cell, reads the caller afresh', async () => {
    const { reads, auth, source } = countingRepositories()
    await Effect.runPromise(
      Effect.forEach([createRunCallerFacts(), createRunCallerFacts()], (cell) =>
        withRunCallerFacts(cell, 'clara', readCaller('clara'))
      ).pipe(
        Effect.provideService(AuthRepository, auth),
        Effect.provideService(DataSourceRepository, source),
        Effect.provide(TestClock.layer()),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(reads.filter((read) => read === 'role:clara')).toHaveLength(2)
  })

  test('anyone else a step names is read every time', async () => {
    const { reads, auth, source } = countingRepositories()
    const cell = createRunCallerFacts()
    await Effect.runPromise(
      Effect.forEach([1, 2], () => withRunCallerFacts(cell, 'clara', readCaller('paul'))).pipe(
        Effect.provideService(AuthRepository, auth),
        Effect.provideService(DataSourceRepository, source),
        Effect.provide(TestClock.layer()),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(reads.filter((read) => read === 'role:paul')).toHaveLength(2)
  })

  test('a failed reading is not kept', async () => {
    const { auth, source } = countingRepositories()
    let attempts = 0
    const flaky = {
      ...auth,
      getUserRole: () =>
        Effect.suspend(() => {
          attempts += 1
          return attempts === 1 ? Effect.fail('offline') : Effect.succeed('member')
        }),
    } as unknown as AuthRepository['Service']
    const cell = createRunCallerFacts()
    const roleOf = Effect.flatMap(AuthRepository, (repo) => repo.getUserRole('clara'))
    const results = await Effect.runPromise(
      Effect.forEach([1, 2, 3], () =>
        Effect.result(withRunCallerFacts(cell, 'clara', roleOf))
      ).pipe(
        Effect.provideService(AuthRepository, flaky),
        Effect.provideService(DataSourceRepository, source),
        Effect.provide(TestClock.layer()),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(results.map((result) => result._tag)).toEqual(['Failure', 'Success', 'Success'])
    expect(attempts).toBe(2)
  })
})
