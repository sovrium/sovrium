/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The mail an access request sends: to each approver when it is made, with an
 * Approve and a Decline link, and to the requester once it is decided.
 *
 * Every mail goes out under the app's display name. The requester's note and
 * the address she typed are shown as TEXT: every markup character is escaped in
 * the HTML part. An approver's links are sealed for her alone, bound to the
 * request, to her account and to the one decision, and expire with the
 * request; they are built on the configured origin (`ServerOrigin`), never on
 * anything the request carried. The mail to the requester says "approved" or
 * "declined" and nothing else: never whether an address had an account.
 *
 * A failed send is logged, naming nobody, and never raised: the request stands
 * and is answered through the API whether or not its mail left.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { EmailLinkTokens } from '@/application/ports/services/email-link-tokens'
import { EmailSender } from '@/application/ports/services/email-sender'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import {
  ACCESS_REQUEST_EMAIL_PATH,
  ACCESS_REQUEST_LIFETIME_MS,
  MAX_ACCESS_REQUEST_APPROVERS_MAILED,
  type AccessRequestPolicy,
} from '@/domain/models/app/auth/access-requests-service'
import { mailDisplayNameOf } from '@/domain/models/app/display-name-service'
import { logError } from '@/infrastructure/logging/logger'
import type { AccessRequestRow } from '@/application/ports/repositories/auth/access-request-repository'
import type { App } from '@/domain/models/app'

/** What the approvers' mail says about the request. */
interface RequestSummary {
  readonly request: AccessRequestRow
  readonly requesterName: string
}

/** The request in one sentence, its address and role named, plain text. */
const describe = ({ request, requesterName }: RequestSummary): string =>
  request.kind === 'invite'
    ? `${requesterName} asks that ${request.email ?? ''} be invited as ${request.role}.`
    : `${requesterName} asks to be given the role ${request.role}.`

const sendOne = (
  app: App,
  message: {
    readonly to: string
    readonly subject: string
    readonly html: string
    readonly text: string
  }
) =>
  Effect.gen(function* () {
    const sent = yield* Effect.result(
      (yield* EmailSender).send({ ...message, fromName: mailDisplayNameOf(app) })
    )
    if (sent._tag === 'Failure') {
      // The error names the transport's refusal, never the recipient, the note or a link.
      logError('[auth] an access-request email could not be sent', sent.failure.message)
    }
  })

/** The two decision links of one approver. */
const linksFor = (request: AccessRequestRow, recipient: string) =>
  Effect.gen(function* () {
    const tokens = yield* EmailLinkTokens
    const base = yield* (yield* ServerOrigin).current
    const expiresAt = request.createdAt.getTime() + ACCESS_REQUEST_LIFETIME_MS
    const link = (decision: 'approve' | 'decline') =>
      `${base}${ACCESS_REQUEST_EMAIL_PATH}?token=${encodeURIComponent(
        tokens.sealAccessRequestDecision({ request: request.id, recipient, decision, expiresAt })
      )}`
    return { approve: link('approve'), decline: link('decline') }
  })

/** One approver's mail. */
const approverMail = (
  summary: RequestSummary,
  links: { readonly approve: string; readonly decline: string }
) => {
  const said = describe(summary)
  const { note } = summary.request
  const html = `<p>${escapeHtmlAttribute(said)}</p>${
    note === null ? '' : `<p>Their note: ${escapeHtmlAttribute(note)}</p>`
  }<p><a href="${escapeHtmlAttribute(links.approve)}">Approve</a> &nbsp; <a href="${escapeHtmlAttribute(links.decline)}">Decline</a></p><p>These links work for you alone, for one decision, until the request expires in 30 days. Opening one asks you to confirm; nothing is decided before you do. Do not forward this email.</p>`
  const text = `${said}${note === null ? '' : `\n\nTheir note: ${note}`}\n\nApprove: ${links.approve}\nDecline: ${links.decline}\n\nThese links work for you alone, for one decision. Do not forward this email.`
  return { subject: 'Access request', html, text }
}

/**
 * Email the request to the accounts holding an approver role, the oldest
 * first, at most {@link MAX_ACCESS_REQUEST_APPROVERS_MAILED}. Never fails.
 */
export const emailApprovers = (
  app: App,
  policy: AccessRequestPolicy,
  summary: RequestSummary
): Effect.Effect<void, never, AuthRepository | EmailSender | EmailLinkTokens | ServerOrigin> =>
  Effect.gen(function* () {
    const approvers = yield* (yield* AuthRepository).findActiveAccountsWithRoles({
      roles: policy.approvers,
      limit: MAX_ACCESS_REQUEST_APPROVERS_MAILED,
    })
    yield* Effect.forEach(
      approvers.filter((approver) => approver.id !== summary.request.requesterId),
      (approver) =>
        Effect.gen(function* () {
          const mail = approverMail(summary, yield* linksFor(summary.request, approver.id))
          yield* sendOne(app, { to: approver.email, ...mail })
        }),
      { concurrency: 4, discard: true }
    )
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[auth] access-request emails not sent', cause))
    ),
    // effect-swallow: logged above; the request stands and is answered through the API whether or not its mail left.
    Effect.orElseSucceed(() => undefined),
    Effect.withSpan('auth.email-access-request-approvers')
  )

/** Tell the requester her request was approved or declined, and nothing more. Never fails. */
export const emailRequester = (
  app: App,
  requesterEmail: string | undefined,
  outcome: 'approved' | 'declined'
): Effect.Effect<void, never, EmailSender> =>
  requesterEmail === undefined
    ? Effect.void
    : sendOne(app, {
        to: requesterEmail,
        subject: `Your access request was ${outcome}`,
        html: `<p>Your access request was ${outcome}.</p>`,
        text: `Your access request was ${outcome}.`,
      }).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => logError('[auth] an access-request outcome was not sent', cause))
        ),
        // effect-swallow: logged above; the decision stands whether or not the requester's mail left.
        Effect.orElseSucceed(() => undefined),
        Effect.withSpan('auth.email-access-request-outcome')
      )
