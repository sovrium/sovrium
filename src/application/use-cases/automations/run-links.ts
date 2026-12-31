/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  AutomationRunRepository,
  type AutomationRunDatabaseError,
  type PersistedRun,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { parseRelay } from '@/domain/models/app/automations/run-relay-service'
import { runTriggerOf } from '@/domain/models/app/automations/trigger-entries-service'
import { findReadableRun, loadRunAccess, type RunReader } from './run-access'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type {
  AutomationApprovalDatabaseError,
  AutomationApprovalRepository,
} from '@/application/ports/repositories/automations/automation-approval-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'

/** Which run started a run by a call, and which runs its own calls started: ids only. */
export interface RunLinks {
  readonly parentRunId: string | null
  readonly childRunIds: readonly string[]
}

/**
 * Whether `run` was started by a call: its relay names a run, and the trigger
 * it ran from is not a failure handler's (whose relay names the run that
 * failed, which did not call it).
 */
const calledRunOf = (app: App, run: PersistedRun): string | undefined => {
  const relay = parseRelay(run.relay)
  if (relay === undefined || !('run' in relay)) return undefined
  const automation = app.automations?.find((entry) => entry.name === run.automationName)
  return runTriggerOf(automation, run.triggerName).triggerType === 'automation-failure'
    ? undefined
    : relay.run
}

/**
 * The run links of `run` as `reader` may see them: the run whose call started
 * it, and the runs its calls started, oldest first. Only runs the reader may
 * read are named, so the links never tell a reader a run exists that its
 * detail would answer `404` for; a reader who reads every run sees them all.
 */
export const loadRunLinks = (input: {
  readonly run: PersistedRun
  readonly reader: RunReader
  readonly readsEveryRun: boolean
  readonly app: App
}): Effect.Effect<
  RunLinks,
  AuthDatabaseError | AutomationApprovalDatabaseError | AutomationRunDatabaseError,
  AuthRepository | AutomationApprovalRepository | AutomationRunRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { run, reader, readsEveryRun, app } = input
    const runs = yield* AutomationRunRepository
    const access = readsEveryRun ? undefined : yield* loadRunAccess({ ...reader, app })
    const { runs: relayed } = yield* runs.listAll({
      relayedFrom: run.id,
      ...(access?.kind === 'scoped' ? { readableBy: access.scope } : {}),
    })
    const childRunIds = relayed
      .filter((child) => calledRunOf(app, child) === run.id)
      .map((child) => child.id)
      .toReversed()
    const parentId = calledRunOf(app, run)
    const parentReadable =
      parentId !== undefined &&
      (readsEveryRun || (yield* findReadableRun({ ...reader, runId: parentId, app })) !== undefined)
    return { parentRunId: parentReadable ? parentId : null, childRunIds }
  }).pipe(Effect.withSpan('automations.load-run-links'))
