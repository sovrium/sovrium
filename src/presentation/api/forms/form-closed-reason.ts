/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { evaluateAvailabilityWindow } from '@/domain/models/app/forms/form-availability-flow'
import { answeredByCaller } from './one-response-gate'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/**
 * Why the form's page shows its closed notice instead of the form, or nothing:
 * its availability window has not opened or has closed — a page the visitor is
 * meant to read, so a 200; only the submission endpoint answers 403 — or, for
 * a form taking one answer per respondent, this caller has answered. `at`
 * carries what the notice is drawn with: when it opens, and who reads it.
 */
export const closedReasonFor = (
  c: Context,
  form: Readonly<Form>,
  session: Parameters<typeof answeredByCaller>[2]
) =>
  Effect.gen(function* () {
    // Who reads the notice: a signed-in reader outside a frame gets her way back and Sign out.
    const reader = { signedIn: session !== undefined, framed: c.req.query('embed') === 'true' }
    const windowState = evaluateAvailabilityWindow(form.availability, Date.now())
    if (windowState.kind === 'not-yet-open') {
      return { reason: 'not-yet-open' as const, at: { ...reader, opensAt: windowState.opensAt } }
    }
    if (windowState.kind === 'closed') return { reason: 'closed' as const, at: reader }
    if (yield* answeredByCaller(c, form, session))
      return { reason: 'answered' as const, at: reader }
    return undefined
  })
