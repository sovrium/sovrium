/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The runs flood protection held: listed, released, discarded.
 *
 * A release claims each run from `held` to `running` by compare-and-set, in
 * creation order, one at a time, and runs it as the run would have run: its
 * automation's `runAs` account, otherwise the system, never whoever released
 * it, so a release grants nothing. A run already claimed is skipped. A discard
 * sets `cancelled` with the error `Discarded by an operator`, clears the
 * trigger data, and runs nothing. Each command writes one audit entry naming
 * the automation and how many runs it took, never trigger data.
 *
 * The roads in: the shell (`sovrium automations held`) and the approval a
 * burst opens under `floodProtection.approvers`. There is no HTTP route.
 */

import { Data, Effect } from 'effect'
import {
  AutomationRunRepository,
  type AutomationRunDatabaseError,
  type HeldRunRow,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { underMessageRun } from '@/application/ports/services/message-run'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import {
  reachOfNobody,
  reachOfOrganization,
} from '@/domain/models/app/auth/organization-reach-service'
import { triggerNamedOrFirst } from '@/domain/models/app/automations/trigger-entries-service'
import { defaultActionHandlers } from './action-handlers/registry'
import { inReachRunIdStartedIn } from './run/stored-run-reach'
import { createCalledWriteOnlyValues } from './run/write-only-values'
import {
  executeAutomationRun,
  resolveAutomationId,
  type ExecuteAutomationRunRequirements,
} from './run-automation'
import type { Actor } from '@/domain/models/api/admin/envelope/actor'
import type { App } from '@/domain/models/app'

/** The error a discarded run records. */
export const DISCARDED_BY_OPERATOR = 'Discarded by an operator'

/** The automation the command names is not declared, or its registry row could not be read. */
export class HeldRunsRefused extends Data.TaggedError('HeldRunsRefused')<{
  readonly message: string
}> {}

/**
 * Which held runs a command takes: the automation's, from `since` on, or the
 * one `runId` names. With `burst`, those held with a run of that organisation,
 * or with the runs working in none.
 */
export interface HeldRunsTarget {
  readonly app: App
  readonly automationName: string
  readonly runId?: string | undefined
  readonly since?: Date | undefined
  readonly burst?: { readonly organizationId: string | undefined }
}

type HeldRunsError = HeldRunsRefused | AutomationRunDatabaseError

/** The declared automation and its registry id. */
const automationOf = (target: HeldRunsTarget) =>
  Effect.gen(function* () {
    const automation = target.app.automations?.find(
      (candidate) => candidate.name === target.automationName
    )
    if (automation === undefined) {
      const declared = (target.app.automations ?? []).map((candidate) => candidate.name)
      return yield* new HeldRunsRefused({
        message: `The config declares no automation '${target.automationName}'${declared.length === 0 ? '' : ` (declared: ${declared.join(', ')})`}.`,
      })
    }
    const automationId = yield* resolveAutomationId(target.automationName, automation).pipe(
      Effect.mapError(
        () => new HeldRunsRefused({ message: 'The automation registry could not be read.' })
      )
    )
    return { automation, automationId }
  })

/** Held runs one read takes. */
const HELD_PAGE_SIZE = 200

/** The held runs of `automationId` past `after`, a page at a time, by cursor. */
const heldRunsFrom = (
  query: { readonly automationId: string; readonly runId?: string; readonly ofOneBurst?: true },
  after: { readonly createdAt: Date; readonly id: string } | undefined,
  found: readonly HeldRunRow[]
): Effect.Effect<
  readonly HeldRunRow[],
  AutomationRunDatabaseError,
  AutomationRunRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const page = yield* (yield* AutomationRunRepository).listHeldRuns({
      ...query,
      limit: HELD_PAGE_SIZE,
      ...(after === undefined ? {} : { after }),
    })
    const rows = [...found, ...page]
    const last = page.at(-1)
    return page.length < HELD_PAGE_SIZE || last === undefined
      ? rows
      : yield* heldRunsFrom(query, { createdAt: last.createdAt, id: last.id }, rows)
  })

/** The held runs `target` takes, oldest first, read a page at a time. */
export const listHeldRuns = Effect.fn('automations.list-held-runs')(function* (
  target: HeldRunsTarget
) {
  const { automationId } = yield* automationOf(target)
  const { since, burst } = target
  const query = { automationId, ...(target.runId === undefined ? {} : { runId: target.runId }) }
  const rows = yield* burst === undefined
    ? heldRunsFrom(query, undefined, [])
    : heldRunsFrom({ ...query, ofOneBurst: true }, undefined, []).pipe(
        withinReach(
          burst.organizationId === undefined
            ? reachOfNobody(target.app)
            : reachOfOrganization(target.app, { id: burst.organizationId })
        )
      )
  return since === undefined ? rows : rows.filter((row) => row.createdAt >= since)
})

/** The audit entry of one release or discard, naming how many runs it took. */
const auditCommand = (
  action: string,
  input: { readonly automationName: string; readonly runs: number; readonly actor: Actor }
) =>
  emitAuditEvent({
    action,
    actor: input.actor,
    resourceId: input.automationName,
    severity: 'info',
    result: 'success',
    metadata: { automation: input.automationName, runs: input.runs },
  })

/**
 * Release the held runs `target` takes, in creation order, each once: the ids
 * of the runs this release ran.
 */
export const releaseHeldRuns = (
  target: HeldRunsTarget,
  actor: Actor
): Effect.Effect<readonly string[], HeldRunsError, ExecuteAutomationRunRequirements> =>
  Effect.gen(function* () {
    const { automation, automationId } = yield* automationOf(target)
    const rows = yield* listHeldRuns(target)
    const repo = yield* AutomationRunRepository
    const released = yield* Effect.forEach(rows, (row) =>
      Effect.gen(function* () {
        if (!(yield* repo.claimHeldRun(row.id))) return []
        yield* executeAutomationRun({
          name: target.automationName,
          automation,
          trigger: triggerNamedOrFirst(automation, row.triggerName),
          automationId,
          app: target.app,
          triggerData: (row.triggerData ?? {}) as Parameters<
            typeof executeAutomationRun
          >[0]['triggerData'],
          handlers: defaultActionHandlers,
          userId: undefined,
          persistedRunId: row.id,
          // Its configuration may have changed since: what it said as it was held stands.
          writeOnly: { blind: false, called: createCalledWriteOnlyValues(), before: row.word },
        }).pipe(
          inReachRunIdStartedIn(target.app, row.id),
          underMessageRun(row.messageRunId ?? undefined)
        )
        return [row.id]
      })
    )
    const ran = released.flat()
    if (ran.length > 0) {
      yield* auditCommand(AUDIT_ACTIONS.AUTOMATION_FLOOD_RELEASED, {
        automationName: target.automationName,
        runs: ran.length,
        actor,
      })
    }
    return ran
  }).pipe(Effect.withSpan('automations.release-held-runs'))

/** Discard the held runs `target` takes: the ids of the runs this discard ended. */
export const discardHeldRuns = (
  target: HeldRunsTarget,
  actor: Actor,
  action: string = AUDIT_ACTIONS.AUTOMATION_FLOOD_DISCARDED
): Effect.Effect<readonly string[], HeldRunsError, ExecuteAutomationRunRequirements> =>
  Effect.gen(function* () {
    const rows = yield* listHeldRuns(target)
    const repo = yield* AutomationRunRepository
    const discarded = yield* Effect.forEach(rows, (row) =>
      Effect.map(repo.discardHeldRun({ id: row.id, error: DISCARDED_BY_OPERATOR }), (ended) =>
        ended ? [row.id] : []
      )
    )
    const ended = discarded.flat()
    if (ended.length > 0) {
      yield* auditCommand(action, {
        automationName: target.automationName,
        runs: ended.length,
        actor,
      })
    }
    return ended
  }).pipe(Effect.withSpan('automations.discard-held-runs'))
