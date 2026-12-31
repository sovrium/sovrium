/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DatabaseError } from '@/domain/errors/database-error'
import { seatClaimFailure } from './form-booking-seat-failure-service'

const index = { table: 'bookings', start: 'starts_at', seat: 'seat' }

/** A database error wrapping a driver's error, as the update path throws it. */
const wrapped = (cause: object) =>
  new DatabaseError('Failed to update record', { message: 'Failed query', cause })

describe('seatClaimFailure', () => {
  test('reads a PostgreSQL 23505 on the seat index as a seat taken, on another index as not', () => {
    const onSeat = { errno: '23505', constraint: 'uq_bookings_starts_at_seat__0', message: 'dup' }
    expect(seatClaimFailure(wrapped(onSeat), index)).toBe('seat-taken')
    const onEmail = { errno: '23505', constraint: 'bookings_email_key', message: 'dup' }
    expect(seatClaimFailure(wrapped(onEmail), index)).toBe('other')
  })

  test('reads the SQLite forms by the columns they name', () => {
    const seat = {
      code: 'SQLITE_CONSTRAINT_UNIQUE',
      message: 'UNIQUE constraint failed: bookings.starts_at, bookings.seat',
    }
    expect(seatClaimFailure(wrapped(seat), index)).toBe('seat-taken')
    const email = {
      code: 'SQLITE_CONSTRAINT_UNIQUE',
      message: 'UNIQUE constraint failed: bookings.email',
    }
    expect(seatClaimFailure(wrapped(email), index)).toBe('other')
  })

  test('reads a deadlock and a serialisation failure as a retry', () => {
    expect(seatClaimFailure(wrapped({ errno: '40P01', message: 'deadlock detected' }), index)).toBe(
      'retry'
    )
    expect(
      seatClaimFailure(wrapped({ errno: '40001', message: 'could not serialize' }), index)
    ).toBe('retry')
    expect(seatClaimFailure(new Error('boom'), index)).toBe('other')
  })
})
