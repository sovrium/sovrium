/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { findFormByName } from '@/application/use-cases/forms/submit-form'
import { hashAccessToken, issueAccessToken } from '@/infrastructure/forms/access-token'
import { editPathOf, resumeTokenOf } from '@/presentation/api/forms/access-link-handlers'
import { quizResultPathOf } from '@/presentation/api/forms/quiz-result-handler'
import { bookingLinkToken } from './booking-paths'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * The private links a submission touches. A form with `editAfterSubmit` hands
 * each submission an edit link, and a released quiz (`quiz.release`) a link to
 * her own result page, both minted here; a submission sent from a resume
 * link (`?resume=`) consumes that draft. Only digests reach the program; the
 * edit token itself leaves only in the answer, as the link.
 */
export function submissionLinkTokens(c: Context, app: App, formName: string) {
  const form = findFormByName(app, formName)
  const editToken = form?.editAfterSubmit === undefined ? undefined : issueAccessToken()
  // A released quiz's result page: its own token, beside the edit link's.
  const resultToken = form?.quiz?.release === undefined ? undefined : issueAccessToken()
  const resumeToken = resumeTokenOf(c)
  // A booking's private link: its own token, kept as a digest once the row is written.
  const booking = bookingLinkToken(form, formName)
  return {
    hashes: {
      ...(editToken === undefined ? {} : { editTokenHash: editToken.hash }),
      ...(resumeToken === undefined ? {} : { resumeTokenHash: hashAccessToken(resumeToken) }),
      ...(resultToken === undefined ? {} : { resultTokenHash: resultToken.hash }),
      ...booking.hashes,
    },
    manageUrlFor: booking.manageUrlFor,
    editUrlFor: (submissionId: string | null): { readonly editUrl?: string } =>
      editToken === undefined || submissionId === null
        ? {}
        : { editUrl: editPathOf(formName, editToken.token) },
    resultUrlFor: (submissionId: string | null): { readonly resultUrl?: string } =>
      resultToken === undefined || submissionId === null
        ? {}
        : { resultUrl: quizResultPathOf(app, formName, resultToken.token, c.req.query('lang')) },
  }
}
