/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `forms[].prefetch` fetches for a signed-in respondent: the earlier
 * submission she chose (`?from=`), else her own record. Read by the form page
 * (`form-prefetch-page.ts`) and by a multi-step form's step fragments, which
 * a form open to signed-in accounts alone serves `private, no-store`.
 */

import { Effect } from 'effect'
import {
  EARLIER_SUBMISSION_PARAM,
  readEarlierAnswers,
  readPrefetchedRecord,
  type PrefetchReader,
} from '@/application/use-cases/forms/read-form-prefetch'
import type { FormRequestSession } from './access-gate'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/** The query parameter naming the earlier submission a new one starts from. */
export const FROM_PARAM = EARLIER_SUBMISSION_PARAM

/** The respondent a prefetch reads for, or nothing for a visitor or a form without one. */
export const prefetchReaderOf = (
  form: Readonly<Form>,
  session: FormRequestSession | undefined,
  visitor: Readonly<Record<string, unknown>> | undefined
): PrefetchReader | undefined =>
  form.prefetch === undefined || session === undefined || visitor === undefined
    ? undefined
    : { userId: session.userId, role: session.role, account: visitor }

/**
 * The answers the page opens with: the earlier submission `?from=` names when
 * the form lists them (nothing for an id not her own), else her own record.
 * `undefined` when nothing is filled. A page opened from an earlier submission
 * posts its id back (`from`), so the submission reads the same starting values.
 */
export const prefetchedPageLink = (
  c: Context,
  app: App,
  form: Readonly<Form>,
  who: {
    readonly session: FormRequestSession | undefined
    readonly visitor: Readonly<Record<string, unknown>> | undefined
  }
) =>
  Effect.gen(function* () {
    const reader = prefetchReaderOf(form, who.session, who.visitor)
    if (reader === undefined) return undefined
    const from = c.req.query(FROM_PARAM)
    if (from !== undefined && form.prefetch?.earlierSubmission !== undefined) {
      const earlier = yield* readEarlierAnswers({ app, form, reader, id: from })
      return Object.keys(earlier).length === 0 ? undefined : { answers: earlier, from }
    }
    const answers = yield* readPrefetchedRecord({ app, form, reader })
    return Object.keys(answers).length === 0 ? undefined : { answers }
  })
