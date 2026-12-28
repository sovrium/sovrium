/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Remind the approvers of the requests still waiting on them.
 *
 * An approval step with `reminders: { every, max }` emails its approvers again
 * once `every` has passed since the request was raised, then each `every`
 * after the last reminder, at most `max` times, never at or after its deadline
 * (`approval-reminder-service.ts`). The reminder goes to the accounts the first
 * email would reach NOW, in the same fixed order, and counts against
 * `SOVRIUM_AUTOMATION_APPROVAL_EMAILS_PER_HOUR` like the first email
 * (`approval-email.ts`). Its decision links are fresh; the first ones keep
 * working.
 *
 * Run every minute by `register-approval-reminders.ts`, and on demand by the
 * token-gated `POST /api/internal/automations/remind-approvals`. A request
 * records when its next reminder falls due (`next_reminder_at`, set when it is
 * raised, empty without reminders), so each pass reads only the requests due,
 * earliest first, at most {@link MAX_PAGES_PER_SWEEP} pages, and reminds at
 * most {@link MAX_REMINDED_PER_SWEEP}; the next minute takes the rest. A
 * reminder is CLAIMED before it is sent, by a conditional UPDATE on the count
 * the sweep read (`claimReminder`), which also sets when the next falls due:
 * of two sweeps that read the same row — two processes on one database, or the
 * route beside the timer — one claims it and sends, the other moves on. A
 * request reminds once per pass at most, so a server that was down sends one
 * reminder when it returns, never the ones it missed.
 *
 * A reminder the ceiling holds back is NOT claimed: it uses none of `max`,
 * leaves the interval where it was and is not reported, and the first pass the
 * ceiling allows sends it (the warning is the first email's). A request whose
 * automation or paused step can no longer be found is reminded no more: its
 * next reminder is cleared and it is logged once. One listed as due that its
 * step's plan no longer makes due (a lower `max`, a longer `every`) stores the
 * due time that plan gives now, or none once it is spent.
 *
 * Delivery is at most once: a crash between the claim and the send loses that
 * reminder, and a ceiling reservation whose claim is lost is not given back.
 */

import { Clock, Effect } from 'effect'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  reachOfNobody,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import {
  isReminderDue,
  nextReminderAtMs,
  reminderPlanOf,
  rescheduledReminderAtMs,
  type ApprovalReminderPlan,
  type ReminderStanding,
} from '@/domain/models/app/automations/actions/approval/approval-reminder-service'
import { resolveAutomationApprovalEmailsPerHour } from '@/domain/models/process-env/automation-run-ceilings'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { logError } from '@/infrastructure/logging/logger'
import {
  approvalRecipientsWithinCeiling,
  emailApprovalRecipients,
  type ApprovalEmailInput,
} from './approval-email'
import { loadApprovalRunTarget } from './approval-run-target'
import { pausedApprovalAction } from './approval-step-lookup'
import { emailedMessageOf, requestsAsTheirRunsRead } from './request-message'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type {
  AutomationApprovalDatabaseError,
  RemindableApprovalRow,
} from '@/application/ports/repositories/automations/automation-approval-repository'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { EmailLinkTokens } from '@/application/ports/services/email-link-tokens'
import type { EmailSender } from '@/application/ports/services/email-sender'
import type { HourlySendCounts } from '@/application/ports/services/hourly-send-counts'
import type { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import type { ServerOrigin } from '@/application/ports/services/server-origin'
import type { App } from '@/domain/models/app'
import type { PinnedApprovers } from '@/domain/models/app/automations/actions/approval/approver-validation'

/** Pending requests read per page. */
const PAGE_SIZE = 200

/** At most this many pages are read per pass. */
const MAX_PAGES_PER_SWEEP = 10

/** At most this many requests are reminded per pass. */
const MAX_REMINDED_PER_SWEEP = 100

/** What the sweep needs: the repositories it reads and what an email takes. */
export type RemindRequirements =
  | AutomationApprovalRepository
  | AutomationRunRepository
  | AuthRepository
  | EmailSender
  | EmailLinkTokens
  | ServerOrigin
  | HourlySendCounts
  | RunHistoryJudge

/** "This request was not reminded this pass" — the union member, not a throwaway void. */
const NOT_REMINDED: string | undefined = undefined

/** Where `row` stands, as the reminder rules read it. */
const standingOf = (row: RemindableApprovalRow): ReminderStanding => ({
  createdAtMs: row.createdAt.getTime(),
  lastRemindedAtMs: row.lastRemindedAt?.getTime(),
  remindersSent: row.remindersSent,
  expiresAtMs: row.expiresAt?.getTime(),
})

/**
 * A request listed as due that its step's plan no longer makes due (a lower
 * `max`, a longer `every`): store the due time the plan gives now, or none
 * once it is spent, so the request leaves the due read.
 */
const reschedule = (row: RemindableApprovalRow, plan: ApprovalReminderPlan) =>
  Effect.gen(function* () {
    const next = rescheduledReminderAtMs(plan, standingOf(row))
    yield* (yield* AutomationApprovalRepository).rescheduleReminder({
      id: row.id,
      remindersSent: row.remindersSent,
      next: next === undefined ? null : new Date(next),
    })
    return NOT_REMINDED
  })

/** Clear the next reminder of a request whose automation or step is gone, logging it once. */
const remindNoMore = (row: RemindableApprovalRow, reason: string) =>
  Effect.gen(function* () {
    yield* (yield* AutomationApprovalRepository).clearReminder(row.id)
    logError(
      `[approval-reminders] a pending approval request is reminded no more: ${reason}`,
      undefined,
      {
        'sovrium.automation.run': row.runId,
      }
    )
    return NOT_REMINDED
  })

/** The email a reminder of `row` sends. */
const reminderEmail = (
  row: RemindableApprovalRow,
  {
    app,
    automationName,
    props,
    env,
  }: {
    readonly app: App
    readonly automationName: string
    readonly props: Readonly<Record<string, unknown>>
    readonly env: Readonly<Record<string, string | undefined>>
  }
): ApprovalEmailInput => ({
  app,
  automationName,
  requestId: row.id,
  message: emailedMessageOf(row.message),
  approvers: (row.approvers ?? undefined) as 'all-admins' | PinnedApprovers | undefined,
  props,
  expiresAt: row.expiresAt ?? undefined,
  emailsPerHour: resolveAutomationApprovalEmailsPerHour(env),
  timeZone: instanceZoneId(env),
  reminder: true,
})

/** The organisation `row` was raised in, whose people it asks; staff alone for a run of none. */
const raisedIn = (app: App, { organizationId }: RemindableApprovalRow): OrganizationReach =>
  organizationId === null || organizationId === undefined
    ? reachOfNobody(app)
    : reachOfOrganization(app, { id: organizationId })

/**
 * Send `row`'s due reminder: answers its id when it was claimed and sent. The
 * ceiling is reserved first, so a reminder it holds back whole is not claimed.
 */
const sendDueReminder = (input: {
  readonly row: RemindableApprovalRow
  readonly plan: ApprovalReminderPlan
  readonly email: ApprovalEmailInput
  readonly nowMs: number
}) =>
  Effect.gen(function* () {
    const { row, plan, nowMs } = input
    // A reminder of a request requiring a quorum goes only to who has not answered.
    const answered = yield* (yield* AutomationApprovalRepository).listAnsweredVoters(row.id)
    const email = answered.size === 0 ? input.email : { ...input.email, answered }
    const { named, recipients } = yield* approvalRecipientsWithinCeiling(email).pipe(
      withinReach(raisedIn(email.app, row))
    )
    if (named > 0 && recipients.length === 0) return NOT_REMINDED
    const next = nextReminderAtMs(plan, {
      fromMs: nowMs,
      sent: row.remindersSent + 1,
      expiresAtMs: row.expiresAt?.getTime(),
    })
    const claimed = yield* (yield* AutomationApprovalRepository).claimReminder({
      id: row.id,
      remindersSent: row.remindersSent,
      at: new Date(nowMs),
      next: next === undefined ? null : new Date(next),
    })
    if (!claimed) return NOT_REMINDED
    yield* emailApprovalRecipients(email, recipients)
    return row.id
  })

/** Remind one request when its reminder is due; answers its id when it was claimed. */
const remindOne = (row: RemindableApprovalRow, app: App, nowMs: number) =>
  Effect.gen(function* () {
    const target = yield* Effect.result(
      loadApprovalRunTarget({ runId: row.runId, approval: row, app })
    )
    if (target._tag === 'Failure') {
      const gone = target.failure._tag === 'AutomationNotFound'
      if (!gone) return yield* Effect.fail(target.failure)
      return yield* remindNoMore(row, 'its automation left the config')
    }
    const step = pausedApprovalAction(target.success)
    const props = (step?.['props'] ?? {}) as Readonly<Record<string, unknown>>
    const plan = reminderPlanOf(props)
    if (step === undefined || plan === undefined) {
      return yield* remindNoMore(row, 'its paused step no longer reminds')
    }
    if (!isReminderDue(plan, standingOf(row), nowMs)) return yield* reschedule(row, plan)
    const env = yield* ProcessEnv
    const automationName = target.success.automation.name
    const [asked = row] = yield* requestsAsTheirRunsRead(app, [row])
    const email = reminderEmail(asked, { app, automationName, props, env })
    return yield* sendDueReminder({ row, plan, email, nowMs })
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[approval-reminders] a pending approval request was not reminded', cause, {
          'sovrium.automation.run': row.runId,
        })
      )
    ),
    // effect-swallow: logged above — one request that cannot be read must not keep the others from their reminders; it is read again next minute.
    Effect.catchCause(() => Effect.succeed(NOT_REMINDED))
  )

/** One page, then the next past its last row, until a short page, the budget or the page cap. */
const sweepPages = (input: {
  readonly app: App
  readonly nowMs: number
  readonly after: { readonly nextReminderAt: Date; readonly id: string } | undefined
  readonly pagesLeft: number
  readonly reminded: readonly string[]
}): Effect.Effect<readonly string[], AutomationApprovalDatabaseError, RemindRequirements> =>
  Effect.gen(function* () {
    const { app, nowMs, after } = input
    const rows = yield* (yield* AutomationApprovalRepository).listRemindable({
      now: new Date(nowMs),
      limit: PAGE_SIZE,
      ...(after === undefined ? {} : { after }),
    })
    const reminded = yield* Effect.reduce(
      rows,
      () => input.reminded,
      (done, row) =>
        done.length >= MAX_REMINDED_PER_SWEEP
          ? Effect.succeed(done)
          : remindOne(row, app, nowMs).pipe(
              Effect.map((id) => (id === undefined ? done : [...done, id]))
            )
    )
    const last = rows.at(-1)
    const more =
      rows.length === PAGE_SIZE &&
      last !== undefined &&
      input.pagesLeft > 1 &&
      reminded.length < MAX_REMINDED_PER_SWEEP
    if (!more) return reminded
    return yield* sweepPages({
      app,
      nowMs,
      after: { nextReminderAt: last.nextReminderAt, id: last.id },
      pagesLeft: input.pagesLeft - 1,
      reminded,
    })
  })

/** Send every reminder due now (see the module header); answers the ids of the requests reminded. */
export const remindAutomationApprovals = (
  app: App
): Effect.Effect<readonly string[], AutomationApprovalDatabaseError, RemindRequirements> =>
  Effect.gen(function* () {
    if ((app.automations ?? []).length === 0) return []
    const nowMs = yield* Clock.currentTimeMillis
    return yield* sweepPages({
      app,
      nowMs,
      after: undefined,
      pagesLeft: MAX_PAGES_PER_SWEEP,
      reminded: [],
    })
  }).pipe(Effect.withSpan('automations.remind-approvals'))
