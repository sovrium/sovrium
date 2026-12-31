/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Result } from 'effect'
import { Hono } from 'hono'
import { FormClockRepository } from '@/application/ports/repositories/forms/form-clock-repository'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { settleSubmission } from './accepted-submission'
import { DRAFT_TOKEN_HEADER } from './step-draft-session'
import { draftTokenFor, generateDraftSessionId, sessionOfDraftToken } from './step-draft-store'
import type { Form } from '@/domain/models/app/forms'

/** The autumn survey, two steps, as a draft only its admin previews. */
const draftSurvey = {
  id: 1,
  name: 'autumn-survey',
  submitTo: { table: 'survey_answers' },
  availability: { draft: true },
  fields: [],
} as unknown as Form

/** Settle an accepted submission of `form` sent with the step draft `token`. */
const settle = async (form: Readonly<Form>, token: string) => {
  const app = new Hono().post('/', async (c) => {
    const answered = await Effect.runPromise(
      settleSubmission(
        c,
        { form, isJsonClient: true, submitterUserId: undefined },
        Result.succeed({})
      ).pipe(
        withinReach(NEUTRAL_REACH),
        // A preview reaches neither table: a call to either would fail the test.
        Effect.provideService(FormClockRepository, FormClockRepository.of({} as never)),
        Effect.provideService(FormSubmissionRepository, FormSubmissionRepository.of({} as never))
      )
    )
    return answered ?? c.json({ ok: true }, 201)
  })
  return app.request('/', { method: 'POST', headers: { [DRAFT_TOKEN_HEADER]: token } })
}

describe('settleSubmission', () => {
  test("a draft's accepted preview spends the step draft it carried", async () => {
    const session = generateDraftSessionId()
    const token = draftTokenFor(session, draftSurvey.name)
    expect(sessionOfDraftToken(token, draftSurvey.name)).toBe(session)

    const answer = await settle(draftSurvey, token)

    expect(answer.status).toBe(201)
    expect(sessionOfDraftToken(token, draftSurvey.name)).toBeUndefined()
  })

  test('a preview still leaves no one-answer mark in the browser', async () => {
    const token = draftTokenFor(generateDraftSessionId(), draftSurvey.name)
    const answer = await settle(draftSurvey, token)
    expect(answer.headers.get('set-cookie')).toBeNull()
  })
})
