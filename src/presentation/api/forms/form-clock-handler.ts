/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { formClockResponseSchema } from '@/domain/models/api/forms/submissions'
import { shapedJson } from '@/presentation/api/runtime/run-effect'
import { denyFormAccess, evaluateFormAccessForRequest } from './access-gate'
import { servedFormOf } from './draft-form-gate'
import { closedReasonFor } from './form-closed-reason'
import { awaitForm, runFormProgram } from './form-program'
import { formClockForPage } from './form-time-limit-gate'
import { formNotFound } from './submission-refusals'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * `GET /api/forms/:name/clock` — the signed start of a timed form, for a page
 * that places it with `formRef` (whose render signs nothing): `{ started,
 * remainingMs }`, exactly what the form's own page carries. Behind the same
 * gates as the form (a draft, a role, a password), and answered as an unknown
 * form for an untimed one, and for a form the caller cannot answer (closed, not
 * yet open, or already answered under `oneResponsePer`), which keeps no clock.
 * It gives a visitor who is not signed in nothing a reload of the form's page
 * would not, a signed-in respondent the clock already kept for her, and an
 * admin's preview of a draft a clock for this request alone. Never cached.
 */
export const handleGetFormClock = (c: Context, app: App): Promise<Response> =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const form = yield* servedFormOf(c, app, c.req.param('name') ?? '')
      if (form === undefined) return formNotFound(c)
      const { decision, session } = yield* evaluateFormAccessForRequest(c, form, app)
      const denied = denyFormAccess(c, form.name, decision, 'json')
      if (denied !== undefined) return yield* awaitForm(() => denied)
      if ((yield* closedReasonFor(c, form, session)) !== undefined) return formNotFound(c)
      const clock = yield* formClockForPage(form, session)
      if (clock === undefined) return formNotFound(c)
      c.header('Cache-Control', 'no-store')
      return shapedJson(c, clock, formClockResponseSchema)
    })
  )
