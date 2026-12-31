/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { CONSTRAINT_MESSAGES } from './constraint-violation-error'
import { classifyDriverFailure, findConstraintFieldName } from './driver-failure'
import { linkCapacityRefusalMessage } from './link-capacity-error'

/** A real `bun:sqlite` trigger abort, raised with `message`. */
const sqliteTriggerAbort = (message: string): unknown => {
  const db = new Database(':memory:')
  db.run('CREATE TABLE t (id INTEGER PRIMARY KEY, e INTEGER)')
  db.run(`CREATE TRIGGER x BEFORE INSERT ON t BEGIN SELECT RAISE(ABORT, '${message}'); END`)
  try {
    db.run('INSERT INTO t (e) VALUES (1)')
    return undefined
  } catch (error) {
    return error
  } finally {
    db.close()
  }
}

describe('CONSTRAINT_MESSAGES', () => {
  test('a link-capacity refusal has client-safe wording of its own', () => {
    expect(CONSTRAINT_MESSAGES['link-capacity']).toBe(
      'The linked record has no room left for another link'
    )
  })
})

describe('link-capacity refusals', () => {
  test('a SQLite maxPerTarget trigger abort is a link-capacity constraint naming its column', () => {
    const error = {
      message: 'wrapped',
      cause: sqliteTriggerAbort(linkCapacityRefusalMessage('event', 3)),
    }
    expect(classifyDriverFailure(error)).toEqual({
      origin: 'constraint',
      violation: 'link-capacity',
    })
    expect(findConstraintFieldName(error, ['attendee', 'event'])).toBe('event')
  })

  test('another SQLite trigger abort stays an operator fault', () => {
    const error = sqliteTriggerAbort('cannot insert into view "v"')
    expect(classifyDriverFailure(error)).toEqual({ origin: 'operator' })
  })

  test('the PostgreSQL SQLSTATE of the trigger is a link-capacity constraint', () => {
    const error = {
      name: 'PostgresError',
      errno: 'SV409',
      message: linkCapacityRefusalMessage('event', 3),
    }
    expect(classifyDriverFailure(error)).toEqual({
      origin: 'constraint',
      violation: 'link-capacity',
    })
    expect(findConstraintFieldName(error, ['event_id', 'event'])).toBe('event')
  })
})
