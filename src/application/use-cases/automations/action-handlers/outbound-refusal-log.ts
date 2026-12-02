/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { refusalCode } from './call-rejection'
import type { ActionRunContext, AutomationContext } from './shared'
import type { OutboundRefusalReason } from '@/application/ports/services/outbound-http'
import type { RunReads } from '@/domain/models/app/automations/run-record-refs-service'

/**
 * Where an outbound request of a run was made: the run's automation (its name,
 * run id and write-only ledger), the step it ran for, the run's call depth and
 * record-event depth, and how many of its steps had run. Read by the refusal log line, and by a
 * request to the app's own origin, whose self-dispatch mark carries them.
 */
export interface OutboundRequestSite {
  readonly automation: AutomationContext
  readonly step: string
  readonly callDepth?: number
  /** The run's record-event depth, from its own context: never a step's props or headers. */
  readonly recordEventDepth?: number
  /** How many of the run's steps had run when the request was made. */
  readonly through?: number
  /** The values the run masks for readers, read only when the request is answered in process. */
  readonly handed?: (() => readonly string[]) | undefined
  /** What the run had read so far, read only when the request is answered in process. */
  readonly fedReads?: (() => Promise<RunReads>) | undefined
}

/**
 * The site of a request an action makes: the step that dispatched it when a
 * script, a loop or a path called the action, else the action's own step.
 */
export const outboundRequestSite = (
  action: { readonly name: string },
  automation: AutomationContext,
  runContext:
    | (Pick<ActionRunContext, 'callingStep' | 'callDepth' | 'recordEventDepth'> &
        Partial<Pick<ActionRunContext, 'previousSteps' | 'readerMaskValues' | 'readsSoFar'>>)
    | undefined
): OutboundRequestSite => ({
  automation,
  step: runContext?.callingStep ?? action.name,
  callDepth: runContext?.callDepth ?? 0,
  recordEventDepth: runContext?.recordEventDepth ?? 0,
  through: Object.keys(runContext?.previousSteps ?? {}).length,
  ...inProcessReadsOf(runContext),
})

/** What a request answered in process hands the run it starts: masked values, and reads so far. */
const inProcessReadsOf = (
  runContext: Partial<Pick<ActionRunContext, 'readerMaskValues' | 'readsSoFar'>> | undefined
): Pick<OutboundRequestSite, 'handed' | 'fedReads'> => ({
  handed: runContext?.readerMaskValues,
  fedReads: runContext?.readsSoFar,
})

/**
 * The warning a refusal of the outbound guard is logged with: the code and the
 * guard's own reason, the HOST of the address refused (never its path or its
 * query string, which can carry a token), the automation, the run and the
 * step. Pure, so its shape is unit-tested.
 */
export const outboundRefusalLine = (
  refused: { readonly reason: OutboundRefusalReason; readonly host?: string | undefined },
  site: OutboundRequestSite
): string =>
  [
    `[automations] outbound request refused: ${refusalCode(refused.reason)} (${refused.reason})`,
    `host ${refused.host ?? 'unknown'}`,
    `automation ${site.automation.name}`,
    `run ${site.automation.runId ?? 'none'}`,
    `step ${site.step}`,
  ].join(', ')

/**
 * Log, once and at warning level, a request of an automation run that the
 * outbound guard refused: until now nothing said why such a step failed but
 * the run history, which an operator may not be able to read.
 */
export const logOutboundRefusal = (
  refused: { readonly reason: OutboundRefusalReason; readonly host?: string | undefined },
  site: OutboundRequestSite
): Effect.Effect<void> =>
  Effect.logWarning(outboundRefusalLine(refused, site)).pipe(
    Effect.withSpan('automations.log-outbound-refusal')
  )
