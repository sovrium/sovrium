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
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  dateTimeQuestionsOf,
  dateTimeRefusalsOf,
  foldDateTimeAnswer,
} from '@/domain/models/app/forms/form-date-time-answer-service'
import { vouchedDurationValues } from './submit-form-kept-pins'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const form = {
  id: 1,
  name: 'stay-again',
  submitTo: { table: 'stays' },
  fields: [
    { kind: 'table-field', column: 'cleaning_time' },
    { kind: 'table-field', column: 'arrival_time' },
    { kind: 'standalone', name: 'quiet_from', inputType: 'time' },
  ],
} as unknown as Form
const columns = [
  { id: 1, name: 'cleaning_time', type: 'duration' },
  { id: 2, name: 'arrival_time', type: 'time' },
]

/** The app, with a page locking `cleaning_time` to `prefill` when one is given. */
const appWith = (prefill?: Readonly<Record<string, unknown>>) =>
  ({
    name: 'guest-house',
    tables: [{ id: 1, name: 'stays', fields: columns }],
    forms: [form],
    pages:
      prefill === undefined
        ? []
        : [
            {
              name: 'stay',
              path: '/stay',
              access: 'all',
              components: [
                {
                  type: 'form',
                  formRef: 'stay-again',
                  inlinePrefill: { prefill, lockPrefill: true },
                },
              ],
            },
          ],
  }) as unknown as App

/** The kept values vouched for, for a visitor no one has signed in as (no repository read). */
const vouched = (app: App, body: Readonly<Record<string, unknown>>) =>
  Effect.runPromise(
    vouchedDurationValues({ app, form, body, visitor: undefined, submitterUserId: undefined }).pipe(
      Effect.provideService(TableRepository, {} as never),
      Effect.provideService(DataSourceRepository, {} as never),
      Effect.provideService(AuthRepository, {} as never),
      withinReach(NEUTRAL_REACH)
    )
  )

const [duration] = dateTimeQuestionsOf(form.fields, columns)
const locked = {
  'cleaning_time[hours]': '0',
  'cleaning_time[minutes]': '1',
  'cleaning_time[kept]': '90',
}

describe('a locked duration that is not whole minutes', () => {
  test('is kept when a page could have given it, and never blocks the submission', async () => {
    const starting = await vouched(appWith({ cleaning_time: 90 }), locked)
    expect(starting).toEqual({ cleaning_time: 90 })
    const folded = foldDateTimeAnswer(duration!, locked, starting)
    expect(folded).toEqual({ cleaning_time: 90 })
    expect(dateTimeRefusalsOf([duration!], folded, starting)).toEqual([])
  })

  test('a tampered kept value no page gives is ignored: the boxes are the answer', async () => {
    const tampered = { ...locked, 'cleaning_time[kept]': '75' }
    const starting = await vouched(appWith({ cleaning_time: 90 }), tampered)
    expect(starting).toEqual({})
    expect(foldDateTimeAnswer(duration!, tampered, starting)).toEqual({ cleaning_time: 60 })
  })

  test('a kept value no page fills is not vouched for, and nothing is read', async () => {
    expect(await vouched(appWith(), locked)).toEqual({})
  })

  test('a query-string prefill vouches for any value, as it does for every pinned field', async () => {
    const tampered = { ...locked, 'cleaning_time[kept]': '75' }
    expect(await vouched(appWith({ cleaning_time: '$query.cleaning' }), tampered)).toEqual({
      cleaning_time: 75,
    })
  })
})

describe('a locked time with seconds', () => {
  const questions = dateTimeQuestionsOf(form.fields, columns)

  test('is accepted as stored on a question over a time column', () => {
    expect(dateTimeRefusalsOf(questions, { arrival_time: '08:15:30' })).toEqual([])
  })

  test('is refused on a standalone time question, which keeps the minute', () => {
    expect(dateTimeRefusalsOf(questions, { quiet_from: '08:15:30' })).toEqual([
      { name: 'quiet_from', key: 'form.invalidTimeNamed' },
    ])
  })
})
