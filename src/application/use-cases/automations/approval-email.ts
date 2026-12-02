/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The email an approval request sends its approvers when it is created.
 *
 * Under `notifyVia: email` (the default) or `both`, each account the request
 * names is emailed its message, at that moment: the account that held a
 * listed address, each holder of a listed role, every admin for `all-admins`.
 * An address no account holds receives nothing. The message is written as
 * escaped text, never as markup, whatever the run put in it.
 *
 * With `decideByEmail: true` the email also carries an Approve and a Reject
 * link. Each holds a token sealed with a key derived from the instance secret
 * and bound to the request, the recipient's account, the decision and an
 * expiry (the request's deadline, else 72 hours). Opening a link decides
 * nothing; the confirmation it shows does (`decide-approval-by-email.ts`).
 *
 * At most {@link MAX_APPROVAL_RECIPIENTS} accounts are emailed per request,
 * and one automation sends at most `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR`
 * approval emails over any hour (`approval-email-ceiling.ts`): the recipients
 * past it are not emailed, then or later, and a warning names the automation,
 * the request, how many were held back and the variable, never the message, at
 * most once a minute per automation (the quiet ones are counted in the next). A
 * send that fails is logged, never the token, and the run waits regardless:
 * the request stays answerable in the app.
 */

import { Clock, Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { EmailLinkTokens } from '@/application/ports/services/email-link-tokens'
import { EmailSender } from '@/application/ports/services/email-sender'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { assignableRoleNames } from '@/domain/models/app/auth/roles/role'
import { mustEnrol } from '@/domain/models/app/auth/two-factor-requirement-service'
import { answerByLine } from '@/domain/models/app/automations/actions/approval/approval-reminder-service'
import {
  isApprovalAdmin,
  toApproverAccounts,
  toApproverList,
  type PinnedApprovers,
} from '@/domain/models/app/automations/actions/approval/approver-validation'
import { mailDisplayNameOf } from '@/domain/models/app/display-name-service'
import { SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR_VAR } from '@/domain/models/process-env/automation-run-ceilings'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { heldBackToWarn, reserveApprovalEmails } from './approval-email-ceiling'
import type { HourlySendCounts } from '@/application/ports/services/hourly-send-counts'
import type { App } from '@/domain/models/app'

/** The most accounts one request emails; the rest still answer it in the app. */
export const MAX_APPROVAL_RECIPIENTS = 50

/** How long a decision link works for a request with no deadline. */
export const APPROVAL_LINK_LIFETIME_MS = 72 * 60 * 60 * 1000

/** The path a decision link opens, and the confirmation it shows posts to. */
export const APPROVAL_EMAIL_PATH = '/api/automations/approvals/email'

/** One account a request is emailed to. */
export interface Recipient {
  readonly id: string
  readonly email: string
}

/** What the email is about. */
export interface ApprovalEmailInput {
  readonly app: App
  readonly automationName: string
  readonly requestId: string
  readonly message: string
  readonly approvers: 'all-admins' | PinnedApprovers | undefined
  readonly props: Readonly<Record<string, unknown>>
  readonly expiresAt: Date | undefined
  /** The automation's approval-email ceiling (`SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR`). */
  readonly emailsPerHour: number
  /** The instance timezone (`SOVRIUM_TIMEZONE`) a timed request states its deadline in. */
  readonly timeZone: string
  /**
   * A reminder of a request already emailed: its subject says so, the accounts
   * it reaches are re-chosen now (a banned or erased listed account dropped
   * too), and a recipient held for compulsory enrolment gets no decision link.
   */
  readonly reminder?: true
  /** The accounts that already answered a request requiring a quorum: a reminder skips them. */
  readonly answered?: ReadonlySet<string>
}

/** Whether the request is emailed at all: `notifyVia` is `email` (the default) or `both`. */
const emailsApprovers = (props: Readonly<Record<string, unknown>>): boolean =>
  props['notifyVia'] === undefined ||
  props['notifyVia'] === 'email' ||
  props['notifyVia'] === 'both'

/**
 * The accounts the request names, each once, at most {@link MAX_APPROVAL_RECIPIENTS},
 * in their fixed order. Read when a request requiring a quorum is raised, it
 * is that request's electorate: the same accounts its email reaches.
 */
export const approverAccountsOf = Effect.fn('automations.approver-accounts')(function* (
  input: Pick<ApprovalEmailInput, 'app' | 'approvers' | 'reminder'>
) {
  const list = toApproverList(input.approvers)
  const auth = yield* AuthRepository
  const listed: readonly Recipient[] = Object.entries(
    toApproverAccounts(input.approvers) ?? {}
  ).map(([email, id]) => ({ id, email }))
  // A reminder reaches only who would be emailed now: a listed account since banned or erased is not.
  const pinned =
    input.reminder === true
      ? yield* Effect.filter(listed, (recipient) => auth.isActiveUser(recipient.id))
      : listed
  const roles =
    list === 'all-admins'
      ? [...assignableRoleNames(input.app)].filter((role) => isApprovalAdmin(role, input.app))
      : list.filter((entry) => !entry.includes('@')).map((entry) => entry.trim())
  const holders = yield* auth.findActiveAccountsWithRoles({
    roles,
    limit: MAX_APPROVAL_RECIPIENTS + 1,
  })
  const unique = [...pinned, ...holders].filter(
    (recipient, index, all) => all.findIndex((other) => other.id === recipient.id) === index
  )
  if (unique.length > MAX_APPROVAL_RECIPIENTS) {
    logWarning(
      `[automations] an approval request names more than ${String(MAX_APPROVAL_RECIPIENTS)} accounts: only the first ${String(MAX_APPROVAL_RECIPIENTS)} are emailed`
    )
  }
  return unique.slice(0, MAX_APPROVAL_RECIPIENTS)
})

/** Whether compulsory two-factor enrolment holds `recipient` back: her links would answer 404. */
const heldForEnrolment = (app: App, recipient: Recipient) =>
  Effect.gen(function* () {
    const standing = yield* (yield* AuthRepository).findUserRole(recipient.id)
    return standing === undefined || mustEnrol(app.auth, standing)
  })

/** The Approve and Reject links for one recipient, or none without `decideByEmail`. */
const decisionLinksFor = (input: ApprovalEmailInput, recipient: Recipient) =>
  Effect.gen(function* () {
    if (input.props['decideByEmail'] !== true) return undefined
    if (input.reminder === true && (yield* heldForEnrolment(input.app, recipient))) return undefined
    const tokens = yield* EmailLinkTokens
    const base = yield* (yield* ServerOrigin).current
    const now = yield* Clock.currentTimeMillis
    const expiresAt = input.expiresAt?.getTime() ?? now + APPROVAL_LINK_LIFETIME_MS
    const link = (decision: 'approve' | 'reject') =>
      `${base}${APPROVAL_EMAIL_PATH}?token=${encodeURIComponent(
        tokens.sealApprovalDecision({
          request: input.requestId,
          recipient: recipient.id,
          decision,
          expiresAt,
        })
      )}`
    return { approve: link('approve'), reject: link('reject'), expiresAt }
  })

/** The message as the email shows it: text, every markup character escaped. */
const htmlOf = (
  message: string,
  links:
    { readonly approve: string; readonly reject: string; readonly expiresAt: number } | undefined,
  deadline: string | undefined
): string => {
  const body = `<p>${escapeHtmlAttribute(message)}</p>${deadline === undefined ? '' : `<p>${escapeHtmlAttribute(deadline)}</p>`}`
  if (links === undefined) {
    return `${body}<p>Answer this request on the approvals page of the app.</p>`
  }
  const until = new Date(links.expiresAt).toISOString()
  return `${body}<p><a href="${escapeHtmlAttribute(links.approve)}">Approve</a> &nbsp; <a href="${escapeHtmlAttribute(links.reject)}">Reject</a></p><p>These links work for you alone, for one decision, until ${until}. Opening one asks you to confirm; nothing is decided before you do. Do not forward this email.</p>`
}

/** The plain-text part, the same words. */
const textOf = (
  message: string,
  links: { readonly approve: string; readonly reject: string } | undefined,
  deadline: string | undefined
): string => {
  const said = deadline === undefined ? message : `${message}\n\n${deadline}`
  return links === undefined
    ? `${said}\n\nAnswer this request on the approvals page of the app.`
    : `${said}\n\nApprove: ${links.approve}\nReject: ${links.reject}\n\nThese links work for you alone, for one decision. Do not forward this email.`
}

/** Email one recipient; a failed send is logged and does not stop the others. */
const emailOne = (input: ApprovalEmailInput, recipient: Recipient) =>
  Effect.gen(function* () {
    const links = yield* decisionLinksFor(input, recipient)
    const deadline =
      input.expiresAt === undefined
        ? undefined
        : answerByLine(input.expiresAt.getTime(), input.timeZone)
    const sender = yield* EmailSender
    const sent = yield* Effect.result(
      sender.send({
        to: recipient.email,
        subject: `${input.reminder === true ? 'Reminder: approval requested' : 'Approval requested'}: ${input.automationName}`,
        html: htmlOf(input.message, links, deadline),
        text: textOf(input.message, links, deadline),
        fromName: mailDisplayNameOf(input.app),
      })
    )
    if (sent._tag === 'Failure') {
      // The error names the transport's refusal, never the message or a link.
      logError('[automations] an approval email could not be sent', sent.failure.message, {
        'sovrium.automation.approval': input.requestId,
      })
    }
  })

/**
 * The recipients the automation's hourly ceiling leaves room for, in their
 * fixed order; the ones past it are logged as held back, by count.
 */
const withinHourlyCeiling = (input: ApprovalEmailInput, recipients: readonly Recipient[]) =>
  Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis
    const automation = input.automationName
    const granted = yield* reserveApprovalEmails({
      automation,
      wanted: recipients.length,
      ceiling: input.emailsPerHour,
      nowMs,
    })
    const heldBack = recipients.length - granted
    // One warning per automation per minute, counting what the quiet ones held back.
    const toWarn = heldBack > 0 ? yield* heldBackToWarn({ automation, heldBack, nowMs }) : undefined
    if (toWarn !== undefined) {
      logWarning(
        `[automations] automation '${automation}' reached ${SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR_VAR}: ${String(toWarn)} approval email(s) not sent, the last of request ${input.requestId}; the requests are answered in the app`
      )
    }
    return recipients.slice(0, granted)
  })

/** What sending the request's emails needs. */
type ApprovalEmailRequirements =
  AuthRepository | EmailSender | EmailLinkTokens | ServerOrigin | HourlySendCounts

/**
 * The accounts the request is emailed to now, within the automation's hourly
 * ceiling (counted as reserved), and how many it names: a request that emails
 * nobody (`notifyVia` without email) names none. Fails as its reads fail.
 */
export const approvalRecipientsWithinCeiling = Effect.fn(
  'automations.approval-recipients-within-ceiling'
)(function* (input: ApprovalEmailInput) {
  if (!emailsApprovers(input.props)) return { named: 0, recipients: [] as readonly Recipient[] }
  const named = (yield* approverAccountsOf(input)).filter(
    (recipient) => input.answered?.has(recipient.id) !== true
  )
  return { named: named.length, recipients: yield* withinHourlyCeiling(input, named) }
})

/** Email `recipients` the request, four at a time; a failed send is logged, never raised. */
export const emailApprovalRecipients = (
  input: ApprovalEmailInput,
  recipients: readonly Recipient[]
): Effect.Effect<void, never, ApprovalEmailRequirements> =>
  Effect.forEach(recipients, (recipient) => emailOne(input, recipient), {
    concurrency: 4,
    discard: true,
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automations] approval emails not sent', cause))
    ),
    // effect-swallow: logged above — the request stands and is answerable in the app whether or not its email left.
    Effect.orElseSucceed(() => undefined),
    Effect.withSpan('automations.email-approval-recipients')
  )

/** Email the request to every account it names (see the module header). Never fails. */
export const emailApprovalRequest = (
  input: ApprovalEmailInput
): Effect.Effect<void, never, ApprovalEmailRequirements> =>
  Effect.gen(function* () {
    const { recipients } = yield* approvalRecipientsWithinCeiling(input)
    yield* emailApprovalRecipients(input, recipients)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automations] approval emails not sent', cause))
    ),
    // effect-swallow: logged above — the request stands and is answerable in the app whether or not its email left.
    Effect.orElseSucceed(() => undefined),
    Effect.withSpan('automations.email-approval-request')
  )
