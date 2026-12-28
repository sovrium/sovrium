/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `approval/request` action handler — PAUSE an automation and record a
 * pending human-approval request.
 *
 * When an automation step of `type: 'approval'` runs, this handler inserts
 * a row into `system.automation_approval_requests` with `status = 'pending'`
 * and the rendered approver-facing message, then PARKS the run (`run-park.ts`) so the
 * run loop SUSPENDS the run: the run row persists with the non-terminal
 * `waiting-approval` status and every subsequent action is withheld until an
 * out-of-band approver resolves the request via the run-scoped approve/reject
 * endpoint (mirroring the AI-agent approval surface in
 * `src/presentation/api/routes/agents/approval-*.ts`, which shares the same
 * table).
 *
 * The `run_id` column links the pending row to the paused run — the resolution endpoint locates the run via that link
 * and resumes it by re-running the actions AFTER `step_index`. `run_id` is
 * threaded through the handler's `AutomationContext.runId`; when the scheduler
 * could not persist a run row it stays null (the request is still recorded).
 *
 * `props.message`, `props.approvers`, and the rest were already
 * template-substituted by the run loop's `resolveActionPropsForDispatch`
 * pass, so `${{trigger.data.amount}}` is concrete by the time this handler
 * runs.
 *
 * The handler's `output` carries `status: 'pending'` plus the configured
 * `timeout` / `onTimeout`, which the run loop shallow-merges into
 * `lastOutput` and the manual-trigger response surfaces as
 * `body.output` (a webhook's default answer carries none of it).
 *
 * Wave: the automations actions approval requirement.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { parseDuration } from '@/domain/kernel/time/parse-duration'
import { requiredApprovalsOf } from '@/domain/models/app/automations/actions/approval/approval-quorum-service'
import {
  nextReminderAtMs,
  reminderPlanOf,
} from '@/domain/models/app/automations/actions/approval/approval-reminder-service'
import {
  approverAddresses,
  pinApprovers,
  toApproverList,
  type PinnedApprovers,
} from '@/domain/models/app/automations/actions/approval/approver-validation'
import { resolveAutomationApprovalEmailsPerHour } from '@/domain/models/process-env/automation-run-ceilings'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { logError } from '@/infrastructure/logging/logger'
import { electorateOf } from '../approval-electorate'
import { emailApprovalRequest } from '../approval-email'
import { emailedAtRaise } from '../request-message'
import { startInTrackedBackground } from '../tracked-background'
import {
  approvalRecordOf,
  approvalRecordGate,
  awaitingApprovalRefusal,
  type ApprovalRecordTarget,
} from './approval-record'
import {
  approvalTablesGate,
  approvalTablesOf,
  tableFrozenRefusal,
  type ApprovalTablesTarget,
} from './approval-tables'
import { actionAttributes, stringProp } from './shared'
import type { ActionHandler, ActionOutcome, ActionRunContext } from './shared'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

/** What the insert answers when another waiting request already locks the record. */
const RECORD_LOCKED = 'record-locked' as const

/** What the insert answers when another waiting request already freezes one of the tables. */
interface TableFrozen {
  readonly frozenTable: string
}

/**
 * Insert a pending approval row (best-effort) via
 * `AutomationApprovalRepository.insertPending`.
 *
 * A DB failure must not crash the automation run, so the port's typed error is
 * swallowed: on failure the handler still returns a `pending` outcome (the run
 * loop records the step as successful and the webhook response is unaffected).
 * The `Effect.catchAll` keeps the Effect total, replacing the `.catch` that used
 * to sit on the raw Drizzle promise.
 */
export const insertApprovalRequest = (input: {
  readonly message: string
  readonly timeoutSeconds: number | undefined
  readonly expiresAt: Date | undefined
  readonly runId: string | undefined
  readonly stepIndex: number
  readonly approvers: 'all-admins' | PinnedApprovers | undefined
  readonly nextReminderAt?: Date | undefined
  readonly quorum?: { readonly required: number; readonly electorate: readonly string[] }
  readonly record?: ApprovalRecordTarget
  readonly tables?: ApprovalTablesTarget
}): Effect.Effect<
  string | undefined | typeof RECORD_LOCKED | TableFrozen,
  never,
  AutomationApprovalRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const repo = yield* AutomationApprovalRepository
    return yield* repo.insertPending(input)
  }).pipe(
    // Another waiting request locks the record, or freezes one of the tables:
    // the step fails, saying so.
    Effect.catchTags({
      ApprovalRecordLockedError: () => Effect.succeed(RECORD_LOCKED),
      ApprovalTableFrozenError: (error) =>
        Effect.succeed<TableFrozen>({ frozenTable: error.table }),
    }),
    // The row is what the approval endpoint later reads to find this run. Losing
    // it silently leaves an automation paused with nothing for an operator to
    // approve and no record of why — so the write stays non-fatal, but never
    // silent.
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        logError('[automations] pending-approval row not written', cause, {
          'sovrium.automation.run': input.runId ?? 'unknown',
        })
      })
    ),
    // effect-swallow: logged above — the step still pauses its run, and an operator can resolve it.
    Effect.orElseSucceed(() => undefined),
    Effect.withSpan('automations.insert-approval-request')
  )

/**
 * Derive the `{ timeoutSeconds, expiresAt }` pair from the raw `timeout`
 * duration string (e.g. `'24h'`). An absent / unparseable / non-positive
 * timeout yields both fields undefined (the row is recorded without expiry).
 * Extracted so the handler generator stays under the complexity cap.
 */
const deriveTimeout = (
  timeout: unknown
): { readonly timeoutSeconds: number | undefined; readonly expiresAt: Date | undefined } => {
  const timeoutMs =
    typeof timeout === 'string' && timeout.trim() !== '' ? parseDuration(timeout) : NaN
  const hasTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0
  return {
    timeoutSeconds: hasTimeout ? Math.floor(timeoutMs / 1000) : undefined,
    expiresAt: hasTimeout ? new Date(Date.now() + timeoutMs) : undefined,
  }
}

/** When a request's first reminder falls due: none for a step without `reminders`. */
const firstReminderAt = (
  props: Readonly<Record<string, unknown>>,
  expiresAt: Readonly<Date> | undefined
): Readonly<Date> | undefined => {
  const plan = reminderPlanOf(props)
  const expiresAtMs = expiresAt?.getTime()
  const at =
    plan === undefined
      ? undefined
      : nextReminderAtMs(plan, { fromMs: Date.now(), sent: 0, expiresAtMs })
  return at === undefined ? undefined : new Date(at)
}

/**
 * The approvers a request persists: `all-admins` as it is, and a list pinned —
 * every address in it bound to the account that holds it NOW, so an account
 * registered later with that address never becomes an approver. A failed
 * lookup pins no account, and those addresses then name nobody: the request
 * can still be resolved by the roles it names, or by an admin re-running it.
 */
export const pinRequestApprovers = (
  raw: unknown
): Effect.Effect<'all-admins' | PinnedApprovers | undefined, never, AuthRepository> =>
  Effect.gen(function* () {
    if (raw === undefined) return undefined
    const list = toApproverList(raw)
    if (list === 'all-admins') return list
    const auth = yield* AuthRepository
    const holders = yield* auth.findUserIdsByEmails(approverAddresses(list)).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[automations] approver addresses not resolved', cause))
      ),
      // effect-swallow: logged above — an address left unpinned names nobody, so a failed lookup can only NARROW who may approve.
      Effect.orElseSucceed(() => new Map<string, string>())
    )
    return pinApprovers(list, holders)
  }).pipe(Effect.withSpan('automations.pin-request-approvers'))

/**
 * The quorum a request is raised with under `require`: `undefined` under
 * `any` (the first answer decides), else the approvals it needs and its
 * electorate, the accounts that may answer it now and are not banned, in their
 * fixed order (at most 50), or why it cannot be raised.
 * A failed read of the approvers raises no request: its electorate could not
 * be fixed.
 */
const quorumOf = (
  require: unknown,
  app: Parameters<ActionHandler>[1],
  approvers: 'all-admins' | PinnedApprovers | undefined
): Effect.Effect<
  | { readonly quorum?: { readonly required: number; readonly electorate: readonly string[] } }
  | { readonly refused: string },
  never,
  AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    if (require === undefined || require === 'any') return {}
    const accounts = yield* electorateOf(app, approvers)
    // A banned account cannot answer: it is no voter, and `all` does not wait on it.
    const auth = yield* AuthRepository
    const active = yield* Effect.filter(accounts, (account) => auth.isActiveUser(account.id))
    const electorate = active.map((account) => account.id)
    const required = requiredApprovalsOf(require, electorate.length)
    if (required === undefined) return {}
    return required.ok
      ? { quorum: { required: required.required, electorate } }
      : { refused: required.reason }
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automations] approvers of a quorum not read', cause))
    ),
    // effect-swallow: logged above — the step fails instead of raising a request whose electorate is unknown.
    Effect.orElseSucceed(() => ({ refused: 'the approvers could not be read' })),
    Effect.withSpan('automations.approval-quorum')
  )

/** A request's message as it is kept: no secret the run knows of in it. Each reader judges it again. */
export const messageAsRead = (
  runContext: Pick<ActionRunContext, 'maskForReaders'> | undefined,
  message: string
): string => runContext?.maskForReaders?.(message) ?? message

/**
 * The request's `message` as it is stored: masked as the run history masks the
 * step that raised it (`maskForReaders`). The approvals lists, the email and
 * every reminder show no more than it, and hide in it what the page of its run
 * hides (`request-message.ts`). A handler run outside a run loop has no run to
 * mask against.
 */
const approvalMessageOf = (
  props: Readonly<Record<string, unknown>>,
  runContext: Parameters<ActionHandler>[3]
): string => {
  // Rendered from listed values already `***`, then masked as the step's record is.
  const message = stringProp(runContext?.recordedProps ?? props, 'message')
  return messageAsRead(runContext, message)
}

/**
 * What a request is raised with, or why it cannot be: on a record, the record
 * must exist, be readable by the run, and, for a locking request, not be
 * frozen by another; on whole tables, each must be readable by the run and,
 * for a locking request, not frozen by another; then the quorum it needs, if
 * any.
 */
const raiseGateOf = (input: {
  readonly props: Readonly<Record<string, unknown>>
  readonly app: Parameters<ActionHandler>[1]
  readonly automation: Parameters<ActionHandler>[2]
  readonly approvers: 'all-admins' | PinnedApprovers | undefined
}) =>
  Effect.gen(function* () {
    const { props, app, automation, approvers } = input
    const target = approvalRecordOf(props)
    const gate =
      target === undefined ? undefined : yield* approvalRecordGate(app, automation, target)
    if (gate !== undefined && 'refused' in gate) return gate
    const tablesTarget = approvalTablesOf(props)
    const tablesGate =
      tablesTarget === undefined
        ? undefined
        : yield* approvalTablesGate(app, automation, tablesTarget)
    if (tablesGate !== undefined && 'refused' in tablesGate) return tablesGate
    const raised = yield* quorumOf(props['require'], app, approvers)
    if ('refused' in raised) return raised
    return {
      ...raised,
      ...(gate === undefined ? {} : { record: gate.record }),
      ...(tablesGate === undefined ? {} : { tables: tablesGate.tables }),
    }
  })

/** The step's failure when its request cannot be raised (a quorum it cannot reach). */
const refusedRequest = (action: Readonly<Record<string, unknown>>, reason: string) =>
  ({
    status: 'failure',
    error: `approval/request '${String(action['name'] ?? '')}': ${reason}`,
  }) as const satisfies ActionOutcome

/** The step's failure when another waiting request already locks its record. */
const lockedRequest = (
  action: Readonly<Record<string, unknown>>,
  record: ApprovalRecordTarget | undefined
) => refusedRequest(action, awaitingApprovalRefusal(record?.table ?? ''))

/**
 * The step's failure when its insert was refused, another waiting request
 * locking its record or freezing one of its tables; `undefined` otherwise.
 */
const insertRefusal = (
  action: Readonly<Record<string, unknown>>,
  requestId: string | undefined | typeof RECORD_LOCKED | TableFrozen,
  record: ApprovalRecordTarget | undefined
) => {
  if (requestId === RECORD_LOCKED) return lockedRequest(action, record)
  return typeof requestId === 'object'
    ? refusedRequest(action, tableFrozenRefusal(requestId.frozenTable))
    : undefined
}

/**
 * Each account the request names is emailed, with the decision links it asks
 * for: in the background, so the run parks at once and nobody waits on a mail
 * server.
 */
const emailInBackground = (
  email: Omit<Parameters<typeof emailApprovalRequest>[0], 'emailsPerHour' | 'timeZone'>,
  env: Readonly<Record<string, string | undefined>> | undefined
) =>
  startInTrackedBackground(
    'approval',
    emailApprovalRequest({
      ...email,
      emailsPerHour: resolveAutomationApprovalEmailsPerHour(env ?? {}),
      timeZone: instanceZoneId(env ?? {}),
    })
  )

/**
 * `approval/request` — record a pending approval request and surface the
 * approval configuration on the step output.
 */
export const handleApprovalRequest: ActionHandler = (action, app, automation, runContext) =>
  Effect.gen(function* () {
    const props = (action['props'] as Record<string, unknown> | undefined) ?? {}
    const message = approvalMessageOf(props, runContext)
    const { timeout, onTimeout } = props
    const { timeoutSeconds, expiresAt } = deriveTimeout(timeout)
    const nextReminderAt = firstReminderAt(props, expiresAt)

    // Persisted as rendered for THIS run, so the resolution gate checks the
    // caller against who this run named; omitted stays null (all-admins).
    const approvers = yield* pinRequestApprovers(props['approvers'])
    const raised = yield* raiseGateOf({ props, app, automation, approvers })
    if ('refused' in raised) return refusedRequest(action, raised.refused)
    const requestId = yield* insertApprovalRequest({
      message,
      timeoutSeconds,
      expiresAt,
      runId: automation.runId,
      stepIndex: runContext?.stepIndex ?? 0,
      approvers,
      nextReminderAt,
      ...raised,
    })
    const insertRefused = insertRefusal(action, requestId, raised.record)
    if (insertRefused !== undefined) return insertRefused
    if (typeof requestId === 'string') {
      const { name: automationName, runId } = automation
      const told = yield* emailedAtRaise(app, { runId, message, runContext })
      const email = { app, automationName, requestId, message: told, approvers, props, expiresAt }
      yield* emailInBackground(email, runContext?.env)
    }

    return {
      // An approval PARKS the run on its request, wherever it sits: the step
      // records as a success (surfacing `output.status: 'pending'`), every later
      // action is withheld, and the run waits `waiting-approval` with a resume
      // cursor, so its resolution resumes this same run from this very step,
      // inside any path or loop around it (`resume-approval.ts`).
      status: 'success',
      park: { resumeAt: 0, frames: [], awaits: 'approval' },
      output: {
        status: 'pending',
        ...(typeof timeout === 'string' ? { timeout } : {}),
        ...(typeof onTimeout === 'string' ? { onTimeout } : {}),
      },
    } as const satisfies ActionOutcome
  }).pipe(
    Effect.withSpan('automations.handle-approval-request', { attributes: actionAttributes(action) })
  )
