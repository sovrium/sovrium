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
import {
  dateTimeQuestionsOf,
  foldDateTimeAnswer,
} from '@/domain/models/app/forms/form-date-time-answer-service'
import { prefetchedStartingValues } from './submit-form-prefetch-pins'
import type { SubmitFormConfig } from './submit-form-body'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const form = {
  id: 1,
  name: 'book-again',
  submitTo: { table: 'stays' },
  prefetch: { earlierSubmission: { list: true } },
  fields: [{ kind: 'standalone', name: 'cleaning', inputType: 'duration' }],
} as unknown as Form
const app = { name: 'guest-house', forms: [form] } as unknown as App
const [duration] = dateTimeQuestionsOf(form.fields)

/** Her own earlier submission `7` holds 90 seconds; any other id or person finds nothing. */
const repository = (reads: string[]) => ({
  findSubmitterSubmission: (input: { readonly submitterUserId: string; readonly id: string }) => {
    reads.push(input.id)
    return Effect.succeed(
      input.submitterUserId === 'ines' && input.id === '7'
        ? { id: '7', data: { cleaning: 90 }, submittedAt: new Date(0) }
        : undefined
    )
  },
})

/** The starting values the submission reads again, and the ids it read. */
const startingOf = async (body: Readonly<Record<string, unknown>>, from: string | undefined) => {
  const reads: string[] = []
  const config = {
    app,
    formName: form.name,
    body,
    submitterUserId: 'ines',
    visitor: { role: 'member' },
    query: from === undefined ? {} : { from },
  } as unknown as SubmitFormConfig
  const starting = await Effect.runPromise(
    prefetchedStartingValues(config, form, body).pipe(
      Effect.provideService(FormSubmissionRepository, repository(reads) as never),
      // Her record (`prefetch.record`) is read by none of these posts.
      Effect.provideService(TableRepository, {} as never),
      Effect.provideService(DataSourceRepository, {} as never),
      Effect.provideService(AuthRepository, {} as never),
      Effect.provideService(AiComputeStatusRepository, {} as never),
      Effect.provideService(AiService, {} as never),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { starting, reads }
}

const untouched = { 'cleaning[hours]': '0', 'cleaning[minutes]': '1', 'cleaning[kept]': '90' }

describe('a duration kept untouched on a page started from an earlier submission', () => {
  test('is saved unchanged when the submission is one of her own', async () => {
    const { starting } = await startingOf(untouched, '7')
    expect(starting).toEqual({ cleaning: 90 })
    expect(foldDateTimeAnswer(duration!, untouched, starting)).toEqual({ cleaning: 90 })
  })

  test('a forged kept part that is not her stored value is ignored', async () => {
    const forged = { ...untouched, 'cleaning[kept]': '75' }
    const { starting } = await startingOf(forged, '7')
    expect(foldDateTimeAnswer(duration!, forged, starting)).toEqual({ cleaning: 60 })
  })

  test('an id she may not read gives the same answer as none', async () => {
    const someoneElse = await startingOf(untouched, '8')
    const none = await startingOf(untouched, undefined)
    expect(someoneElse.starting).toEqual({})
    expect(foldDateTimeAnswer(duration!, untouched, someoneElse.starting)).toEqual(
      foldDateTimeAnswer(duration!, untouched, none.starting)
    )
    expect(foldDateTimeAnswer(duration!, untouched, none.starting)).toEqual({ cleaning: 60 })
  })

  test('reads nothing for a post without a kept part', async () => {
    const { starting, reads } = await startingOf({ 'cleaning[hours]': '1' }, '7')
    expect(starting).toEqual({})
    expect(reads).toEqual([])
  })
})
