/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A duration the app supplies (a hidden field's default or prefill, a page's
 * locked prefill, a prefetch) is kept as stored on the final submit and on a
 * step's advance alike, and a tampered hidden value is handled as any hidden
 * value is: dropped, its default then applying.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AiComputeStatusRepository } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { AiService } from '@/application/ports/services/ai-service'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  dateTimeQuestionsOf,
  dateTimeRefusalsOf,
} from '@/domain/models/app/forms/form-date-time-answer-service'
import { applyFieldDefaults } from './submit-form-field-shaping'
import { withoutUnrenderedHiddenValues } from './submit-form-hidden-defaults'
import { foldedAnswers } from './submit-form-kept-pins'
import { startingValuesFor } from './submit-form-prefetch-pins'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** A form with one duration `cleaning_time` over a duration column, as `field` declares it. */
const appOf = (
  field: Readonly<Record<string, unknown>>,
  form: Readonly<Record<string, unknown>> = {}
) => {
  const declared = {
    id: 1,
    name: 'stay',
    submitTo: { table: 'stays' },
    fields: [{ kind: 'table-field', column: 'cleaning_time', ...field }],
    ...form,
  } as unknown as Form
  const app = {
    name: 'guest-house',
    tables: [
      { id: 1, name: 'stays', fields: [{ id: 1, name: 'cleaning_time', type: 'duration' }] },
    ],
    forms: [declared],
  } as unknown as App
  return { app, form: declared }
}

/** Her earlier submission `7` holds 90 seconds; any other id finds nothing. */
const earlier = {
  findSubmitterSubmission: (input: { readonly id: string }) =>
    Effect.succeed(
      input.id === '7'
        ? { id: '7', data: { cleaning_time: 90 }, submittedAt: new Date(0) }
        : undefined
    ),
}

/**
 * The stored duration, or the refusal, for a post read as the final submit and
 * a step's advance read it: an unvouched hidden value dropped, the default
 * overlaid, the boxes or the one value folded against the vouched starting values.
 */
const judged = async (
  setup: ReturnType<typeof appOf>,
  body: Readonly<Record<string, unknown>>,
  query: Readonly<Record<string, string>> = {}
) => {
  const { app, form } = setup
  // Signed in only where a prefetch reads for her; no page source then needs her account.
  const who =
    query['from'] === undefined
      ? { visitor: undefined, submitterUserId: undefined }
      : { visitor: { role: 'member' }, submitterUserId: 'ines' }
  const program = Effect.gen(function* () {
    const kept = yield* withoutUnrenderedHiddenValues({
      app,
      form,
      body,
      visitor: undefined,
      submitterUserId: undefined,
    })
    const starting = yield* startingValuesFor({ app, form, body: kept, query, ...who })
    const overlaid = applyFieldDefaults(kept, form, {
      query,
      clocks: [],
      moment: { now: new Date('2026-09-24T22:30:00.000Z'), zone: 'UTC', columns: {} },
      hiddenOverlay: 'when-absent',
    })
    const folded = foldedAnswers(app, form, overlaid, starting)
    const refused = dateTimeRefusalsOf(
      dateTimeQuestionsOf(form.fields, app.tables![0]!.fields),
      folded,
      starting
    )
    return refused.length > 0 ? refused[0]!.key : folded['cleaning_time']
  })
  return Effect.runPromise(
    program.pipe(
      Effect.provideService(FormSubmissionRepository, earlier as never),
      Effect.provideService(TableRepository, {} as never),
      Effect.provideService(DataSourceRepository, {} as never),
      Effect.provideService(AuthRepository, {} as never),
      Effect.provideService(AiComputeStatusRepository, {} as never),
      Effect.provideService(AiService, {} as never),
      withinReach(NEUTRAL_REACH)
    )
  )
}

describe('a hidden duration with a default', () => {
  test('a whole-minute default posted as text is kept as stored', async () => {
    const setup = appOf({ hidden: true, defaultValue: 5400 })
    expect(await judged(setup, { cleaning_time: '5400' })).toBe(5400)
    expect(await judged(setup, {})).toBe(5400)
  })

  test('a default that is not whole minutes is kept as stored', async () => {
    const setup = appOf({ hidden: true, defaultValue: 90 })
    expect(await judged(setup, { cleaning_time: '90' })).toBe(90)
    expect(await judged(setup, {})).toBe(90)
  })

  test('a tampered value is dropped and the default applies, as for any hidden value', async () => {
    expect(await judged(appOf({ hidden: true, defaultValue: 90 }), { cleaning_time: '75' })).toBe(
      90
    )
    expect(await judged(appOf({ hidden: true, defaultValue: 5400 }), { cleaning_time: '60' })).toBe(
      5400
    )
  })
})

describe('a hidden duration filled by a prefill', () => {
  test('a query-string prefill vouches for its value, whole minutes or not', async () => {
    const setup = appOf({ hidden: true }, { prefill: { cleaning_time: '$query.cleaning' } })
    expect(await judged(setup, { cleaning_time: '90' })).toBe(90)
    expect(await judged(setup, { cleaning_time: '5400' })).toBe(5400)
  })

  test('the earlier submission a page was opened from vouches for its value', async () => {
    const setup = appOf({ hidden: true }, { prefetch: { earlierSubmission: { list: true } } })
    expect(await judged(setup, { cleaning_time: '90' }, { from: '7' })).toBe(90)
    // An id that is not hers vouches for nothing: the hidden value is dropped, as with none.
    expect(await judged(setup, { cleaning_time: '90' }, { from: '8' })).toBeUndefined()
  })

  test('a hidden value nothing vouches for any more is dropped, never refused', async () => {
    const setup = appOf({ hidden: true })
    expect(await judged(setup, { cleaning_time: '90' })).toBeUndefined()
    expect(await judged(setup, { cleaning_time: 5400 })).toBe(5400)
  })

  test('a visible value nothing vouches for is judged as typed', async () => {
    const setup = appOf({})
    expect(await judged(setup, { cleaning_time: '90' })).toBe('form.invalidDurationNamed')
    expect(await judged(setup, { cleaning_time: 90 })).toBe('form.invalidDurationNamed')
  })
})
