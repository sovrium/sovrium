/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The steps whose answer can hold what the app stores of any customer
 * organisation, and does not say whose it is. A run belonging to one reads that
 * one's alone. Any other notes a read of everybody (`organizations-read.ts`), so
 * erasing an organisation empties it: what cannot be told apart is not kept.
 *
 * A record step says whose its records are itself (`record/step-organization.ts`),
 * and a step that calls others is noted by them. A step answering only with what
 * it was handed, or with what is kept outside the app, reads nothing here.
 */

import { Effect } from 'effect'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import { isSelfContainedSource } from './file/support'
import { recordProp } from './shared'
import type { ActionHandler, ActionKey, ActionOutcome, AutomationContext } from './shared'

/** Whether a step that answered `outcome` may hold anyone's values. */
type HoldsAnyones = (
  step: Readonly<Record<string, unknown>>,
  automation: AutomationContext,
  outcome: ActionOutcome
) => boolean

const always: HoldsAnyones = () => true

/** An agent that called no tool and was given no passage of the app's knowledge read nothing. */
const unlessAgentReadNothing: HoldsAnyones = (_step, _automation, { status, output, reads }) =>
  status !== 'success' || reads === undefined || reads.length > 0 || output?.['knowledgeUsed'] !== 0

/** The files a step names, under any of the names a file step gives them. */
const filesNamed = (step: Readonly<Record<string, unknown>>): readonly unknown[] => {
  const props = recordProp(step, 'props') ?? {}
  return ['key', 'source', 'file'].map((name) => props[name]).filter((file) => file !== undefined)
}

/** A file whose bytes came in with the run, or that carries its own, was stored by no one before. */
const unlessItsOwnFile: HoldsAnyones = (step, { writtenFiles }) =>
  filesNamed(step).some(
    (file) =>
      typeof file !== 'string' ||
      (!isSelfContainedSource(file) && writtenFiles?.keyHasRunBytes(file) !== true)
  )

/** Each such step, and when its answer may hold anyone's values. */
export const UNPLACED_READS: ReadonlyMap<ActionKey, HoldsAnyones> = new Map([
  ['auth/listOrganizations', always],
  ['auth/listGrantees', always],
  ['comment/list', always],
  ['ai/agent', unlessAgentReadNothing],
  ['ai/transcribe', unlessItsOwnFile],
  ['state/get', always],
  ['state/list', always],
  ['state/increment', always],
  ['digest/collect', always],
  ['digest/release', always],
  ['email/stats', always],
  ['link/update', always],
  ['browser/run', always],
  ['browser/agent', always],
  ['file/list', always],
  ['file/download', unlessItsOwnFile],
  ['file/parseCsv', unlessItsOwnFile],
  ['file/parseXlsx', unlessItsOwnFile],
  ['file/extractText', unlessItsOwnFile],
  ['file/getMetadata', unlessItsOwnFile],
  ['pdf/inspect', unlessItsOwnFile],
])

/** `handler`, a run belonging to no organisation noting that it read everybody's. */
const noting =
  (holds: HoldsAnyones, handler: ActionHandler): ActionHandler =>
  (action, app, automation, runContext) => {
    const step = handler(action, app, automation, runContext)
    if (!servesOrganizations(app)) return step
    return Effect.gen(function* () {
      const outcome = yield* step
      const reach = yield* OrganizationBoundary
      if (reach.kind === 'one' || !holds(action, automation, outcome)) return outcome
      yield* Effect.sync(() => automation.readOrganizations?.noteEveryone())
      return outcome
    }).pipe(Effect.withSpan('automations.noting-unplaced-read'))
  }

/** `handlers`, each step of {@link UNPLACED_READS} noted by the run it runs in. */
export const notingUnplacedReads = (
  handlers: ReadonlyMap<ActionKey, ActionHandler>
): ReadonlyMap<ActionKey, ActionHandler> =>
  new Map(
    [...handlers].map(([key, handler]) => {
      const holds = UNPLACED_READS.get(key)
      return [key, holds === undefined ? handler : noting(holds, handler)] as const
    })
  )
