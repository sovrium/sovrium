/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A manual trigger's `revealWriteOnly`: the write-only fields a maintenance
 * run its starter started reads as stored.
 *
 * The grant is POSITIVE and given in one place only: the start road that has
 * just checked the starter's role against the trigger's declared
 * `requiredRole` (`run-manual-automation.ts`, which the trigger route, the MCP
 * tool, a table button and the agent chat all go through, and the page press,
 * admitted by `page-action-gate.ts`) hands the run a fresh
 * {@link WriteOnlyInheritance} carrying it. Nothing else carries it: a called
 * automation inherits a new one without it (`automation-call-invoker.ts`), and
 * a run resumed after a pause, or replayed, is built without it. So the named
 * columns are read as stored only by the run a person started by hand, under
 * its own manual trigger, from its first step.
 *
 * The reveal is recorded before any step runs ({@link auditedReveal}): the
 * starter as the actor, the run as the resource, and the automation and the
 * `table.field` NAMES as metadata, never a value. A starter the audit trail
 * cannot name, or an entry the trail does not store, gets no reveal: the run
 * reads the mask, as without the option. The entry is written through the
 * one emit that FAILS when the row is not stored, never the best-effort one.
 */

import { Effect } from 'effect'
import { emitAuditEventOrFail } from '@/application/use-cases/admin/audit-log-emit'
import { resolveActor } from '@/application/use-cases/admin/resolve-actor'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { logError } from '@/infrastructure/logging/logger'
import { createCalledWriteOnlyValues, type WriteOnlyInheritance } from './write-only-values'
import type { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/**
 * The inheritance a run started by hand under `trigger` begins with when that
 * trigger reveals write-only fields: `{ writeOnly }` to spread into the run's
 * input, or nothing. Only a manual trigger declaring both `requiredRole` and a
 * non-empty `revealWriteOnly`, started by a signed-in person (`userId`).
 * Call it only once the starter's role has been checked against the trigger.
 */
export const manualRevealOf = (
  trigger: Trigger,
  userId: string | undefined,
  revealedOver?: 'mcp'
): { readonly writeOnly?: WriteOnlyInheritance } => {
  if (trigger.type !== 'manual' || userId === undefined) return {}
  const { revealWriteOnly, requiredRole } = trigger
  if (requiredRole === undefined || revealWriteOnly === undefined) return {}
  if (revealWriteOnly.length === 0) return {}
  return {
    writeOnly: {
      blind: false,
      called: createCalledWriteOnlyValues(),
      reveal: new Set(revealWriteOnly),
      ...(revealedOver === undefined ? {} : { revealedOver }),
    },
  }
}

/**
 * A hand start's write-only inheritance once a request the app sent to itself
 * asked for it: the asking chain's ledger (`inherited.called`) is shared, so a
 * value the started run reads is masked in the asking run's history, as on the
 * webhook road, and the values the asking run handed it are masked in its own;
 * a reveal the start was granted is kept. Unchanged from outside.
 */
export const withCallerLedger = (
  start: { readonly writeOnly?: WriteOnlyInheritance },
  inherited: WriteOnlyInheritance | undefined
): { readonly writeOnly?: WriteOnlyInheritance } => {
  if (inherited === undefined) return start
  if (start.writeOnly === undefined) return { writeOnly: inherited }
  return {
    writeOnly: {
      ...start.writeOnly,
      called: inherited.called,
      ...(inherited.handed === undefined ? {} : { handed: inherited.handed }),
    },
  }
}

/** What {@link auditedReveal} reads of a run's input. */
interface RevealingRun {
  readonly name: string
  readonly userId: string | undefined
  readonly writeOnly?: WriteOnlyInheritance | undefined
}

/**
 * `input` as the run starts with it, once its reveal is recorded in the audit
 * trail under `runId`. Unchanged when it reveals nothing; without the reveal
 * when its starter cannot be named or the entry is not stored, so no value is
 * read that nobody answers for.
 */
export const auditedReveal = <T extends RevealingRun>(
  input: T,
  runId: string
): Effect.Effect<T, never, AuditLogRepository | AuthRepository> => {
  const { writeOnly } = input
  const reveal = writeOnly?.reveal
  if (writeOnly === undefined || reveal === undefined || reveal.size === 0) {
    return Effect.succeed(input)
  }
  const withoutReveal: T = {
    ...input,
    writeOnly: {
      blind: false,
      called: writeOnly.called,
      ...(writeOnly.handed === undefined ? {} : { handed: writeOnly.handed }),
    },
  }
  const { userId } = input
  if (userId === undefined) return Effect.succeed(withoutReveal)
  return resolveActor(userId).pipe(
    Effect.flatMap((actor) =>
      emitAuditEventOrFail({
        action: AUDIT_ACTIONS.AUTOMATION_RUN_WRITE_ONLY_REVEALED,
        actor,
        resourceId: runId,
        severity: 'critical',
        result: 'success',
        ...(writeOnly.revealedOver === undefined ? {} : { transport: writeOnly.revealedOver }),
        metadata: { automation: input.name, fields: [...reveal].toSorted() },
      })
    ),
    Effect.as(input),
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[automations] a reveal could not be audited; the run reads the mask', cause, {
          'sovrium.automation.name': input.name,
        })
      )
    ),
    // effect-swallow: logged above — a reveal nobody is recorded for is withheld, never granted.
    Effect.orElseSucceed(() => withoutReveal),
    Effect.withSpan('automations.audited-reveal')
  )
}
