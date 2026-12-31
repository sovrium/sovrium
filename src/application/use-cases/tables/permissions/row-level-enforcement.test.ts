/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { rowPassesRule } from '@/domain/models/app/tables/row-level-write-decision-service'
import { loadContextWithKnownEmail, loadCurrentUserContext } from './row-level-enforcement'
import type { RowLevelPermissions } from '@/domain/models/app/tables/permissions'

/** Counts every read the context makes of the reader's account. */
const probe = (options: { readonly emailFault?: boolean } = {}) => {
  const calls = { email: 0, assignments: 0 }
  const layer = Layer.mergeAll(
    Layer.succeed(AuthRepository, {
      findUserEmailById: (userId: string) => {
        calls.email += 1
        return options.emailFault === true
          ? Effect.fail(new AuthDatabaseError({ cause: 'connection lost' }))
          : Effect.succeed(`${userId}@example.com`)
      },
    } as unknown as AuthRepository['Service']),
    Layer.succeed(DataSourceRepository, {
      fetchUserAssignments: (_userId: string, slug: string) => {
        calls.assignments += 1
        return Effect.succeed(slug === 'clients' ? ['c1'] : [])
      },
    } as unknown as DataSourceRepository['Service'])
  )
  return { calls, layer }
}

const member = { userId: 'u1', role: 'member', isUnrestricted: false }

const byOwner: RowLevelPermissions = {
  read: { when: { field: 'owner', operator: 'eq', value: '$currentUser.id' } },
}
const byEmail: RowLevelPermissions = {
  read: { when: { field: 'requester', operator: 'eq', value: '$currentUser.email' } },
}
const byClientOrEmail: RowLevelPermissions = {
  read: { when: { field: 'client', operator: 'in', value: '$currentUser.assignments.clients' } },
  write: { when: { field: 'requester', operator: 'eq', value: '$currentUser.email' } },
}

describe('loadCurrentUserContext reads the email only when a rule names it', () => {
  test('a rule that never names the email reads no email', async () => {
    const { calls, layer } = probe()
    const ctx = await Effect.runPromise(
      loadCurrentUserContext(member, byOwner).pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(calls.email).toBe(0)
    expect(ctx.email).toBeUndefined()
  })

  test('no rules at all read no email and no assignment', async () => {
    const { calls, layer } = probe()
    await Effect.runPromise(
      loadCurrentUserContext(member, undefined).pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(calls).toEqual({ email: 0, assignments: 0 })
  })

  test('a rule naming the email reads it once', async () => {
    const { calls, layer } = probe()
    const ctx = await Effect.runPromise(
      loadCurrentUserContext(member, byEmail).pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(calls.email).toBe(1)
    expect(ctx.email).toBe('u1@example.com')
  })

  test('a write rule naming the email counts too, beside the assignments the read rule reads', async () => {
    const { calls, layer } = probe()
    const ctx = await Effect.runPromise(
      loadCurrentUserContext(member, byClientOrEmail).pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(calls).toEqual({ email: 1, assignments: 1 })
    expect(ctx.assignments.get('clients')).toEqual(['c1'])
  })

  test('an email the door already knows is not read again', async () => {
    const { calls, layer } = probe()
    const ctx = await Effect.runPromise(
      loadCurrentUserContext({ ...member, email: 'known@example.com' }, byEmail).pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(calls.email).toBe(0)
    expect(ctx.email).toBe('known@example.com')
  })

  test('a failed lookup reads as no email, and never fails the request', async () => {
    const { calls, layer } = probe({ emailFault: true })
    const ctx = await Effect.runPromise(
      loadCurrentUserContext(member, byEmail).pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(calls.email).toBe(1)
    expect(ctx.email).toBeUndefined()
  })

  test('a visitor with no session is read nothing about, and gets the signed-out context', async () => {
    const { calls, layer } = probe()
    const ctx = await Effect.runPromise(
      loadCurrentUserContext(
        { userId: 'guest', role: 'guest', isUnrestricted: false },
        byClientOrEmail
      ).pipe(Effect.provide(layer), withinReach(NEUTRAL_REACH))
    )
    expect(calls).toEqual({ email: 0, assignments: 0 })
    expect(ctx.signedOut).toBe(true)
  })
})

describe('loadContextWithKnownEmail', () => {
  test('never reads the email, even under a rule naming it', async () => {
    const { calls, layer } = probe()
    const ctx = await Effect.runPromise(
      loadContextWithKnownEmail({ ...member, email: undefined }, byEmail).pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(calls.email).toBe(0)
    expect(ctx.email).toBeUndefined()
  })
})

describe('loadCurrentUserContext — a rule on a field holding several values', () => {
  const labels = {
    id: 1,
    name: 'labels',
    fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
  }
  const projects = {
    id: 2,
    name: 'projects',
    fields: [{ id: 1, name: 'managers', type: 'user', allowMultiple: true }],
  }
  const entries = {
    id: 3,
    name: 'entries',
    fields: [
      { id: 1, name: 'reviewers', type: 'user', allowMultiple: true },
      {
        id: 2,
        name: 'labels',
        type: 'relationship',
        relatedTable: 'labels',
        relationType: 'many-to-many',
      },
      {
        id: 3,
        name: 'project',
        type: 'relationship',
        relatedTable: 'projects',
        relationType: 'many-to-one',
      },
    ],
  }
  const scope = {
    table: entries,
    tables: [labels, projects, entries],
  } as unknown as NonNullable<Parameters<typeof loadCurrentUserContext>[2]>

  /** The context under one read rule, and every read it made for it. */
  const loadedUnder = async (when: Record<string, unknown>) => {
    const reads: unknown[] = []
    const layer = Layer.mergeAll(
      Layer.succeed(AuthRepository, {} as unknown as AuthRepository['Service']),
      Layer.succeed(DataSourceRepository, {
        fetchRecords: (table: string, options: { readonly filter: readonly unknown[] }) => {
          reads.push([table, ...options.filter])
          return Effect.succeed([{ id: 5 }])
        },
      } as unknown as DataSourceRepository['Service'])
    )
    const rlp = { read: { when } } as unknown as RowLevelPermissions
    const ctx = await Effect.runPromise(
      loadCurrentUserContext(member, rlp, scope).pipe(
        Effect.provide(layer),
        withinReach(NEUTRAL_REACH)
      )
    )
    return { ctx, reads, rlp }
  }

  test('a list of people is judged on the record itself, with no read', async () => {
    const when = { field: 'reviewers', operator: 'neq', value: '$currentUser.id' }
    const { ctx, reads, rlp } = await loadedUnder(when)
    expect(reads).toEqual([])
    expect(rowPassesRule(rlp, 'read', { id: 1, reviewers: ['u2'] }, ctx)).toBe(true)
    expect(rowPassesRule(rlp, 'read', { id: 1, reviewers: ['u2', 'u1'] }, ctx)).toBe(false)
  })

  test('a many-to-many reads the records its links admit', async () => {
    const { ctx, reads, rlp } = await loadedUnder({ field: 'labels', operator: 'neq', value: 1 })
    expect(reads).toEqual([
      [
        'entries',
        {
          field: 'labels',
          operator: 'matchesLinkedRecords',
          value: {
            operator: 'notIn',
            sourceTable: 'entries',
            relatedTable: 'labels',
            linkTable: 'entries_labels',
            ids: ['1'],
            stored: true,
          },
        },
      ],
    ])
    expect(rowPassesRule(rlp, 'read', { id: '5' }, ctx)).toBe(true)
    expect(rowPassesRule(rlp, 'read', { id: '6' }, ctx)).toBe(false)
  })

  test('one relationship away, the related list is compared by the people it holds', async () => {
    const when = { field: 'project.managers', operator: 'neq', value: '$currentUser.id' }
    const { ctx, reads, rlp } = await loadedUnder(when)
    expect(reads).toEqual([
      ['projects', { field: 'managers', operator: 'holdsNoListMember', value: ['u1'] }],
    ])
    expect(rowPassesRule(rlp, 'read', { id: 1, project: 5 }, ctx)).toBe(true)
    expect(rowPassesRule(rlp, 'read', { id: 1, project: 6 }, ctx)).toBe(false)
  })
})
