/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { UncompilableFilterOperatorError } from '@/domain/errors/uncompilable-filter-operator-error'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import { makeDbWrap, passingFilterRefusal } from '@/infrastructure/database/sql/db-effect'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { whereClauseOf } from './filter-clause-effect'

const failureOf = <E>(effect: Effect.Effect<unknown, E>): Promise<E | undefined> =>
  Effect.runPromise(
    effect.pipe(Effect.match({ onFailure: (failure) => failure, onSuccess: () => undefined }))
  )

describe('a filter refusal travels as itself', () => {
  test('a read whose filter names an unknown operator fails with the refusal, not a defect', async () => {
    const failure = await failureOf(
      whereClauseOf(beyondOrganizations(dialectOf('postgres')), 'tasks', {
        hasDeletedAt: false,
        includeDeleted: false,
        filter: { and: [{ field: 'status', operator: 'notEqual', value: 'archived' }] },
      })
    )
    expect(failure).toBeInstanceOf(UncompilableFilterOperatorError)
    expect((failure as UncompilableFilterOperatorError).operator).toBe('notEqual')
  })

  test('a known operator builds its clause', async () => {
    const failure = await failureOf(
      whereClauseOf(beyondOrganizations(dialectOf('postgres')), 'tasks', {
        hasDeletedAt: true,
        includeDeleted: false,
        filter: { and: [{ field: 'status', operator: 'equals', value: 'open' }] },
      })
    )
    expect(failure).toBeUndefined()
  })

  test("a repository's wrapper passes the refusal through and adapts every other cause", async () => {
    class RepositoryDatabaseError {
      readonly _tag = 'RepositoryDatabaseError'
      constructor(readonly cause: unknown) {}
    }
    const wrap = makeDbWrap(passingFilterRefusal((cause) => new RepositoryDatabaseError(cause)))
    const refusal = new UncompilableFilterOperatorError('no such operator', 'neq')
    expect(
      await failureOf(
        wrap(async () => {
          throw refusal
        })
      )
    ).toBe(refusal)
    const adapted = await failureOf(
      wrap(async () => {
        throw new Error('connection lost')
      })
    )
    expect(adapted).toBeInstanceOf(RepositoryDatabaseError)
  })
})
