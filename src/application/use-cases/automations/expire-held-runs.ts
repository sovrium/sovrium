/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The hourly sweep of the runs flood protection held for longer than
 * `SOVRIUM_AUTOMATION_HELD_RUN_DAYS`: each is discarded as the shell's
 * `--discard` does (`cancelled`, its trigger data cleared), at most once by
 * compare-and-set, paged by cursor over the composite index on `status` and
 * `created_at`. One `automation.flood.expired` audit entry per sweep that
 * discarded any, with the number of runs.
 */

import { Effect } from 'effect'
import {
  AutomationRunRepository,
  type HeldRunRow,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { resolveAutomationHeldRunDays } from '@/domain/models/process-env/automations'

/** Held runs one page reads. */
const PAGE_SIZE = 200

const DAY_MS = 86_400_000

/** The error an expired held run records. */
const EXPIRED_UNRELEASED = 'Held longer than the release window and discarded'

/** Discard one page of runs; the ids it ended. */
const discardPage = (rows: readonly HeldRunRow[]) =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const ended = yield* Effect.forEach(rows, (row) =>
      Effect.map(repo.discardHeldRun({ id: row.id, error: EXPIRED_UNRELEASED }), (done) =>
        done ? 1 : 0
      )
    )
    return ended.reduce<number>((sum, one) => sum + one, 0)
  })

/** Sweep the pages past `after`, adding to `total`. */
const sweepFrom = (
  before: Readonly<Date>,
  after: { readonly createdAt: Date; readonly id: string } | undefined,
  total: number
): Effect.Effect<number, unknown, AutomationRunRepository> =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const rows = yield* repo.listHeldBefore({
      before: new Date(before.getTime()),
      limit: PAGE_SIZE,
      ...(after === undefined ? {} : { after }),
    })
    const discarded = total + (yield* discardPage(rows))
    const last = rows.at(-1)
    return rows.length < PAGE_SIZE || last === undefined
      ? discarded
      : yield* sweepFrom(before, { createdAt: last.createdAt, id: last.id }, discarded)
  })

/** Discard every run held longer than the window: how many it discarded. */
export const expireHeldRuns = Effect.fn('automations.expire-held-runs')(function* (
  nowMs: number = Date.now()
) {
  const days = resolveAutomationHeldRunDays(yield* ProcessEnv)
  const discarded = yield* sweepFrom(new Date(nowMs - days * DAY_MS), undefined, 0)
  if (discarded > 0) {
    yield* emitAuditEvent({
      action: AUDIT_ACTIONS.AUTOMATION_FLOOD_EXPIRED,
      actor: { id: null, type: 'system', role: 'system' },
      resourceId: 'held-runs',
      severity: 'warning',
      result: 'success',
      metadata: { runs: discarded, days },
    })
  }
  return discarded
})
