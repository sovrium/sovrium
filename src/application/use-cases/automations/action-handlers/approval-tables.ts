/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The whole tables an `approval/request` is raised on (`props.tables`),
 * judged before anything is stored or any approver told.
 *
 * Every table must be one the account the run reads as may read, judged as a
 * record step of the run judges it; otherwise the step fails naming the first
 * table it may not read. A locking request naming a table another waiting
 * locking request already freezes fails too, saying the table is awaiting
 * approval: a table is frozen by one request at a time, or by one for each
 * customer organisation, which freezes its own records. A request that does not
 * lock may be raised beside it.
 */

import { Effect } from 'effect'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { logError } from '@/infrastructure/logging/logger'
import { runReadAccess } from './record/caller-gate'
import type { StepRequirements } from '../run/types'
import type { ActionHandler, AutomationContext } from './shared'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

/** The whole tables a request is raised on, in the order it names them. */
export interface ApprovalTablesTarget {
  readonly names: readonly string[]
  readonly lock: boolean
}

/** The tables `props.tables` names; `undefined` when the request names none. */
export const approvalTablesOf = (
  props: Readonly<Record<string, unknown>>
): ApprovalTablesTarget | undefined => {
  const { tables } = props
  if (typeof tables !== 'object' || tables === null) return undefined
  const { names, lock } = tables as Readonly<Record<string, unknown>>
  if (!Array.isArray(names)) return undefined
  return {
    names: names.filter((name): name is string => typeof name === 'string'),
    lock: lock === true,
  }
}

/** The refusal of a locking request naming a table a waiting request already freezes. */
export const tableFrozenRefusal = (table: string): string =>
  `Table '${table}' is awaiting approval: a request already freezes it.`

/** The first of `names` the run may not read, or `undefined` when it may read them all. */
const firstUnreadable = (
  app: Parameters<ActionHandler>[1],
  automation: AutomationContext,
  names: readonly string[]
): Effect.Effect<string | undefined, never, StepRequirements> =>
  Effect.gen(function* () {
    const known = new Set((app.tables ?? []).map((table) => table.name))
    const refusals = yield* Effect.forEach(names, (name) =>
      known.has(name)
        ? Effect.map(runReadAccess(app, automation, name), (access) => access.kind === 'refused')
        : Effect.succeed(true)
    )
    return names.find((_, index) => refusals[index] === true)
  })

/** The first of `names` a waiting locking request already freezes. */
const alreadyFrozen = (
  names: readonly string[]
): Effect.Effect<string | undefined, never, AutomationApprovalRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const repo = yield* AutomationApprovalRepository
    return yield* repo.frozenTableAmong(names)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automations] approval table freeze not read', cause))
    ),
    // effect-swallow: logged above — an unknown freeze refuses a second locking request.
    Effect.orElseSucceed(() => names[0])
  )

/**
 * Why a request on `target` cannot be raised, or the tables as the request
 * keeps them. Names a table, never a value of its records.
 */
export const approvalTablesGate = (
  app: Parameters<ActionHandler>[1],
  automation: AutomationContext,
  target: ApprovalTablesTarget
): Effect.Effect<
  { readonly refused: string } | { readonly tables: ApprovalTablesTarget },
  never,
  StepRequirements
> =>
  Effect.gen(function* () {
    if (target.names.length === 0) return { refused: 'the request names no table' }
    const unreadable = yield* firstUnreadable(app, automation, target.names)
    if (unreadable !== undefined) {
      return { refused: `table '${unreadable}' does not exist or the run may not read it` }
    }
    const frozen = target.lock ? yield* alreadyFrozen(target.names) : undefined
    if (frozen !== undefined) return { refused: tableFrozenRefusal(frozen) }
    return { tables: target }
  }).pipe(
    Effect.withSpan('automations.approval-tables-refusal', {
      attributes: { 'tables.count': target.names.length },
    })
  )
