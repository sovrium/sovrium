/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { bookingEventFile } from './booking-event-program'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const app = { name: 'clinic' } as unknown as App
const form = { name: 'consultation', title: 'Book a consultation' } as unknown as Form

/** The event file, the instance reached at `origin`, its mails sent from `sender`. */
const eventAt = (origin: string, sender: string, sequence: number, cancelled: boolean) =>
  Effect.runSync(
    bookingEventFile({
      ...{ app, form, recordId: '7', table: 'bookings', lang: undefined },
      ...{ start: Date.parse('2026-10-26T08:00:00Z'), end: Date.parse('2026-10-26T08:30:00Z') },
      ...{ sequence, cancelled, stampMs: 0 },
    }).pipe(
      Effect.provideService(ServerOrigin, {
        current: Effect.succeed(origin),
        listening: Effect.void,
      }),
      Effect.provideService(ProcessEnv, { SMTP_FROM: sender })
    )
  )

const uidOf = (ics: string) => ics.split('\r\n').find((line) => line.startsWith('UID:'))

describe('bookingEventFile', () => {
  test('gives one booking one UID on the public origin, its mail and its download alike', () => {
    const mailed = eventAt('https://book.example.org', 'noreply@example.org', 0, false)
    const downloaded = eventAt('https://book.example.org', 'noreply@example.org', 1, false)
    expect(uidOf(mailed)).toBe('UID:7.bookings.consultation@book.example.org')
    expect(uidOf(downloaded)).toBe(uidOf(mailed))
  })

  test('names the app as organizer at the sender’s address', () => {
    const lines = eventAt('https://book.example.org', 'desk@example.org', 1, true).split('\r\n')
    expect(lines.find((line) => line.startsWith('ORGANIZER'))).toBe(
      'ORGANIZER;CN="clinic":mailto:desk@example.org'
    )
    expect(lines).toContain('METHOD:CANCEL')
  })
})
