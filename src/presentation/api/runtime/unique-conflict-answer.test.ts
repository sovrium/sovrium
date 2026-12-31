/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { UniqueConstraintViolationError } from '@/domain/errors/unique-constraint-violation-error'
import { getStatusCode, sanitizeError } from './error-sanitizer'
import { isUniqueConflictAnswer } from './unique-conflict-answer'

/** A write the database aborts because it lost a lock conflict: a 409 that is not a taken value. */
const abortedWrite = () =>
  Object.assign(new Error('Failed query: UPDATE "posts" SET "title" = $1'), {
    cause: Object.assign(new Error('could not complete the transaction'), {
      name: 'PostgresError',
      code: 'ERR_POSTGRES_SERVER_ERROR',
      errno: '40P01',
    }),
  })

const postgresUnique = () =>
  Object.assign(new Error('driver failure'), {
    name: 'PostgresError',
    code: 'ERR_POSTGRES_SERVER_ERROR',
    errno: '23505',
    constraint: 'idx_people_email',
  })
const sqliteUnique = () =>
  Object.assign(new Error('UNIQUE constraint failed: people.email'), {
    name: 'SQLiteError',
    code: 'SQLITE_CONSTRAINT_UNIQUE',
  })

/**
 * The conflict a taken `unique` value answers is recognised downstream — by the
 * records API's mask and the agent write tools — through `isUniqueConflictAnswer`.
 * Every producer of that answer must satisfy it: a producer worded on its own
 * would pass a conflict through unrecognised. Nothing else answering 409 may.
 */
describe('isUniqueConflictAnswer — every producer of the unique conflict', () => {
  test.each([
    [
      'the tagged unique error',
      () => new UniqueConstraintViolationError('Unique constraint violation', postgresUnique()),
    ],
    [
      'the tagged unique error naming its field',
      () =>
        new UniqueConstraintViolationError('Unique constraint violation', sqliteUnique(), 'email'),
    ],
    ['a PostgreSQL unique violation', postgresUnique],
    ['a SQLite unique violation', sqliteUnique],
    [
      'a unique violation wrapped by a write path',
      () =>
        Object.assign(new Error('Failed to update record'), {
          _tag: 'DatabaseError',
          cause: postgresUnique(),
        }),
    ],
  ])('recognises %s', (_producer, failure) => {
    const answer = sanitizeError(failure())

    expect(getStatusCode(answer.code)).toBe(409)
    expect(isUniqueConflictAnswer(answer)).toBe(true)
  })

  test('does not recognise a write that lost a lock conflict', () => {
    expect(isUniqueConflictAnswer(sanitizeError(abortedWrite()))).toBe(false)
  })

  test('does not recognise another refusal worded alike', () => {
    expect(
      isUniqueConflictAnswer({ code: 'VALIDATION_ERROR', message: 'Resource already exists' })
    ).toBe(false)
  })
})
