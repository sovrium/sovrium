/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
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
import { findStepRefusal, stepAnswersOf, stepRefusalOf } from './step-refusal'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

const form = {
  id: 1,
  name: 'stay',
  submitTo: { table: 'stays' },
  layout: 'multi-step',
  steps: [
    { id: 'house', fields: ['cleaning_time', 'check_in'] },
    { id: 'contact', fields: ['guest_email'] },
  ],
  fields: [
    { kind: 'table-field', column: 'cleaning_time', label: 'Cleaning time' },
    { kind: 'table-field', column: 'check_in', rangeEnd: 'check_out', label: 'Your stay' },
    { kind: 'table-field', column: 'guest_email', label: 'Email' },
  ],
} as unknown as Form
const app = {
  name: 'guest-house',
  tables: [
    {
      id: 1,
      name: 'stays',
      fields: [
        { id: 1, name: 'cleaning_time', type: 'duration' },
        { id: 2, name: 'check_in', type: 'date' },
        { id: 3, name: 'check_out', type: 'date' },
        { id: 4, name: 'guest_email', type: 'email' },
      ],
    },
  ],
  forms: [form],
} as unknown as App

/** The refusal of the first step for `posted`, read against `starting`. */
const refusalOf = (
  posted: Readonly<Record<string, unknown>>,
  starting?: Readonly<Record<string, unknown>>
) =>
  findStepRefusal(
    { app, lang: undefined, ...(starting === undefined ? {} : { starting }) },
    form,
    ['cleaning_time', 'check_in'],
    posted
  )?.name

const range = { 'check_in[start]': '2027-05-02', 'check_in[end]': '2027-05-04' }

describe('a step reads an app-supplied duration as the final submit does', () => {
  test('a hidden 90 s the submission vouches for passes the step', () => {
    expect(refusalOf({ cleaning_time: '90', ...range }, { cleaning_time: 90 })).toBeUndefined()
    expect(refusalOf({ cleaning_time: '5400', ...range }, { cleaning_time: 5400 })).toBeUndefined()
  })

  test('a locked 90 s posted as its boxes and kept part passes the step', () => {
    const locked = {
      'cleaning_time[hours]': '0',
      'cleaning_time[minutes]': '1',
      'cleaning_time[kept]': '90',
      ...range,
    }
    expect(refusalOf(locked, { cleaning_time: 90 })).toBeUndefined()
  })

  test('a value nothing vouches for is refused on the step, as on the final submit', () => {
    expect(refusalOf({ cleaning_time: '90', ...range })).toBe('cleaning_time')
    expect(refusalOf({ cleaning_time: '75', ...range }, { cleaning_time: 90 })).toBe(
      'cleaning_time'
    )
  })

  test('a locked range posted as its two dates passes the step', () => {
    expect(refusalOf({ cleaning_time: 5400, ...range })).toBeUndefined()
  })
})

describe("a step reads the page's earlier submission (`?from=`) as the submission does", () => {
  const fromForm = {
    ...form,
    prefetch: { earlierSubmission: { list: true } },
    fields: [
      { kind: 'table-field', column: 'cleaning_time', label: 'Cleaning time', hidden: true },
      ...form.fields.slice(1),
    ],
  } as unknown as Form
  const fromApp = { ...app, forms: [fromForm] } as unknown as App
  const posted = { cleaning_time: '90', ...range }

  /** The step's refusal, and the starting values it read, for a request whose query is `query`. */
  const readWith = (query: Readonly<Record<string, string>>) => {
    const c = {
      req: { query: (key?: string) => (key === undefined ? query : query[key]) },
    } as unknown as Context
    const earlier = {
      findSubmitterSubmission: (input: { readonly id: string }) =>
        Effect.succeed(
          input.id === '7'
            ? { id: '7', data: { cleaning_time: 90 }, submittedAt: new Date(0) }
            : undefined
        ),
    }
    const auth = {
      findUserEmailById: () => Effect.succeed('ines@example.org'),
      findUserAttributesById: undefined,
    }
    const session = { userId: 'ines', role: 'member', groups: [] }
    const program = Effect.all({
      refused: Effect.map(
        stepRefusalOf(c, { app: fromApp, session }, fromForm, {
          fields: ['cleaning_time', 'check_in'],
          merged: posted,
        }),
        (refused) => refused?.name
      ),
      starting: Effect.map(
        stepAnswersOf({ app: fromApp, form: fromForm, merged: posted, query, session }),
        (answers) => answers.starting
      ),
    })
    return Effect.runPromise(
      program.pipe(
        Effect.provideService(FormSubmissionRepository, earlier as never),
        Effect.provideService(AuthRepository, auth as never),
        Effect.provideService(TableRepository, {} as never),
        Effect.provideService(DataSourceRepository, {} as never),
        Effect.provideService(AiComputeStatusRepository, {} as never),
        Effect.provideService(AiService, {} as never),
        withinReach(NEUTRAL_REACH)
      )
    )
  }

  test('a hidden 90 s from her earlier submission is vouched for on the step', async () => {
    expect(await readWith({ from: '7' })).toEqual({
      refused: undefined,
      starting: { cleaning_time: 90 },
    })
  })

  test('without the query, or with a submission that is not hers, nothing vouches for it', async () => {
    // The hidden value is then dropped, as the submission drops it: never a refusal she cannot answer.
    expect(await readWith({})).toEqual({ refused: undefined, starting: {} })
    expect(await readWith({ from: '8' })).toEqual({ refused: undefined, starting: {} })
  })
})
