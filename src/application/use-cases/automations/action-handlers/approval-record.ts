/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record an `approval/request` is raised on (`props.record`), judged
 * before anything is sent.
 *
 * The record must exist and be readable by the account the run reads as (the
 * same access a `record/read` step of the run has, row rules included);
 * otherwise the step fails and no request is raised. A locking request on a
 * record another waiting request already locks fails too, saying the record
 * is awaiting approval: a record is frozen by one request at a time. A
 * request that does not lock may be raised beside it.
 */

import { Effect } from 'effect'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { logError } from '@/infrastructure/logging/logger'
import { buildGuestSession } from '../build-guest-session'
import { runReadAccess } from './record/caller-gate'
import type { StepRequirements } from '../run/types'
import type { ActionHandler, AutomationContext } from './shared'

/** The record a request is raised on, as the run rendered it. */
export interface ApprovalRecordTarget {
  readonly table: string
  readonly recordId: string
  readonly lock: boolean
}

/** The record `props.record` names, once rendered; `undefined` when the request names none. */
export const approvalRecordOf = (
  props: Readonly<Record<string, unknown>>
): ApprovalRecordTarget | undefined => {
  const { record } = props
  if (typeof record !== 'object' || record === null) return undefined
  const { table, id, lock } = record as Readonly<Record<string, unknown>>
  if (typeof table !== 'string') return undefined
  return {
    table,
    recordId: typeof id === 'number' ? String(id) : typeof id === 'string' ? id.trim() : '',
    lock: lock === true,
  }
}

/** The id a read record carries, as text; `undefined` for a record without one. */
const storedIdOf = (record: unknown): string | undefined => {
  const { id } = record as Readonly<Record<string, unknown>>
  return id === null || id === undefined ? undefined : String(id)
}

/**
 * The record's id as the table stores it, when the record exists and the run's
 * account may read it; `undefined` otherwise. A template spelling `05` for
 * record `5` answers `5`: the lock and the listing compare stored ids only.
 */
const storedIdOfReadRecord = (
  app: Parameters<ActionHandler>[1],
  automation: AutomationContext,
  target: ApprovalRecordTarget
): Effect.Effect<string | undefined, never, StepRequirements> =>
  Effect.gen(function* () {
    if (target.recordId === '' || !app.tables?.some((table) => table.name === target.table)) {
      return undefined
    }
    const access = yield* runReadAccess(app, automation, target.table)
    if (access.kind === 'refused') return undefined
    const repo = yield* TableRepository
    const record = yield* repo.getRecord(buildGuestSession(), target.table, target.recordId)
    if (record === null || record === undefined) return undefined
    return access.kind === 'system' || access.scope.admits(record) ? storedIdOf(record) : undefined
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automations] approval record not read', cause))
    ),
    // effect-swallow: logged above — an unreadable record fails the step closed.
    Effect.orElseSucceed(() => undefined)
  )

/** Whether another waiting request already locks the record. */
const alreadyLocked = (
  target: ApprovalRecordTarget
): Effect.Effect<boolean, never, AutomationApprovalRepository> =>
  Effect.gen(function* () {
    const repo = yield* AutomationApprovalRepository
    return yield* repo.hasLockingRequest({ table: target.table, recordId: target.recordId })
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automations] approval record lock not read', cause))
    ),
    // effect-swallow: logged above — an unknown lock refuses a second locking request.
    Effect.orElseSucceed(() => true)
  )

/** The refusal of a locking request on a record another waiting request locks. */
export const awaitingApprovalRefusal = (table: string): string =>
  `the record of table '${table}' is awaiting approval of another request`

/**
 * Why a request on `target` cannot be raised, or the record as the request
 * keeps it: its id as the table stores it, never as the template spelled it.
 * Names the table, never a value of the record.
 */
export const approvalRecordGate = (
  app: Parameters<ActionHandler>[1],
  automation: AutomationContext,
  target: ApprovalRecordTarget
): Effect.Effect<
  { readonly refused: string } | { readonly record: ApprovalRecordTarget },
  never,
  StepRequirements
> =>
  Effect.gen(function* () {
    const storedId = yield* storedIdOfReadRecord(app, automation, target)
    if (storedId === undefined) {
      return {
        refused: `the record of table '${target.table}' does not exist or the run may not read it`,
      }
    }
    const record = { ...target, recordId: storedId }
    if (record.lock && (yield* alreadyLocked(record))) {
      return { refused: awaitingApprovalRefusal(target.table) }
    }
    return { record }
  }).pipe(
    Effect.withSpan('automations.approval-record-refusal', {
      attributes: { 'table.name': target.table },
    })
  )
