/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reads behind the run-history routes: the runs of one automation, a page
 * of every run, and one run's detail, each with its steps. Who may read which
 * run is decided before these run (`run-access.ts`) and handed in as the
 * reader's scope; what each reader sees of a run is judged after them.
 */

import { Effect } from 'effect'
import {
  AutomationRunRepository,
  type ListRunsOptions,
  type PersistedRun,
  type RunReaderScope,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { findPendingApprovalId } from './list-automation-approvals'
import { allWithPasswordsMasked, judgeOf, withPasswordsMasked } from './run-password-view'
import type { App } from '@/domain/models/app'

/** `runs`, in their order, each with its steps, as their readers are shown them. */
const runsWithSteps = (app: App, runs: readonly PersistedRun[]) =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const read = yield* Effect.forEach(runs, (run) =>
      Effect.map(repo.findStepsByRunId(run.id), (steps) => ({ run, steps }))
    )
    return yield* allWithPasswordsMasked(yield* judgeOf(app), read)
  })

/**
 * Every run of the automation `name` the scope admits (all of them when
 * `readableBy` is omitted), newest first, each with its steps.
 */
export const listRunsOfAutomation = Effect.fn('automations.list-runs-of-automation')(function* (
  app: App,
  name: string,
  readableBy: RunReaderScope | undefined
) {
  const repo = yield* AutomationRunRepository
  return yield* runsWithSteps(app, yield* repo.listByAutomationName(name, readableBy))
})

/**
 * One page of the runs `options` selects, with the steps of each, in the
 * page's order. Steps are read per run so `attempt` reflects retry history:
 * the N+1 cost is bounded by the page size.
 */
export const listRunsPage = Effect.fn('automations.list-runs-page')(function* (
  app: App,
  options: ListRunsOptions
) {
  const repo = yield* AutomationRunRepository
  const result = yield* repo.listAll(options)
  const read = yield* runsWithSteps(app, result.runs)
  return {
    ...result,
    runs: read.map(({ run }) => run),
    stepsPerRun: read.map(({ steps }) => steps),
  }
})

/**
 * One run with its steps and the pending request it waits on, or `undefined`
 * when no run has the id. Failures propagate to the caller.
 */
export const loadRunDetail = Effect.fn('automations.load-run-detail')(function* (
  app: App,
  id: string
) {
  const repo = yield* AutomationRunRepository
  const run = yield* repo.findReadable(id)
  if (run === undefined) return undefined
  const steps = yield* repo.findStepsByRunId(id)
  // The pending request the run waits on, so a client can resolve it.
  const approvalId = yield* findPendingApprovalId(id)
  return { ...(yield* withPasswordsMasked(yield* judgeOf(app), run, steps)), approvalId }
})
