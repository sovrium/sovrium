/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { openTriggerReasonOf } from './open-trigger-service'
import {
  inlineStepsOf,
  offeredTemplateVars,
  offersToAi,
  stepWalkerOf,
  type ReachedStep,
} from './reachable-steps-service'

/**
 * Where a run can begin, for the rules that judge a step by who starts it
 * (the SSH command, the file transfer): every automation, and every action
 * template, each with the steps it can run (`reachable-steps-service`).
 *
 *   - an automation is judged by its triggers (`open-trigger-service`);
 *   - an action template offered to AI clients (`aiAccess`) has no role gate:
 *     every account but a viewer, and every client such an account
 *     authorised, may run it, with the values it chooses for the template's
 *     parameters. So it counts as startable by anyone, and each parameter is
 *     read as run data;
 *   - any other template is judged where it is reached; as a root of its own
 *     it is read with its declared defaults, for the rules that hold whoever
 *     starts the run (a secret on a command line).
 *
 * Pure.
 */

type RawRecord = Readonly<Record<string, unknown>>

/** A template or automation a run can begin in, and the steps it can run. */
export interface StepRoot {
  /** How a refusal names it: "automation 'x'", "action template 'y'". */
  readonly label: string
  /** What it is: "automation", "action template". */
  readonly noun: 'automation' | 'action template'
  readonly steps: readonly ReachedStep[]
  /** Why anyone may start it, worded for a refusal, or `undefined` when only the team may. */
  readonly openReason: () => string | undefined
}

const OFFERED_TEMPLATE_REASON = 'an action template offered to AI clients (aiAccess)'

const listOf = (config: RawRecord, key: 'actions' | 'automations'): readonly RawRecord[] => {
  const list = config[key]
  return Array.isArray(list) ? list.filter(isRecord) : []
}

/**
 * Every root of `config`: its automations, then its action templates. A
 * config holding none of the steps `concerns` names is answered at once
 * with no root, so an app without them pays no walk.
 */
export const stepRootsOf = (
  config: RawRecord,
  concerns: (step: RawRecord) => boolean
): readonly StepRoot[] => {
  const written = [
    ...listOf(config, 'automations').map((automation) => automation['actions']),
    ...listOf(config, 'actions').map((template) => template['action']),
  ]
  if (!inlineStepsOf(written).some(concerns)) return []
  const walker = stepWalkerOf(config)
  const automations = listOf(config, 'automations').map((automation): StepRoot => ({
    label: `automation '${String(automation['name'] ?? '(unnamed)')}'`,
    noun: 'automation',
    steps: walker.fromAutomation(automation),
    openReason: () => openTriggerReasonOf(config, automation),
  }))
  const templates = listOf(config, 'actions').map((template): StepRoot => {
    const offered = offersToAi(template['aiAccess'])
    return {
      label: `action template '${String(template['name'] ?? '(unnamed)')}'`,
      noun: 'action template',
      steps: offered
        ? walker.fromTemplate(template, offeredTemplateVars(template))
        : walker.fromTemplate(template),
      openReason: () => (offered ? OFFERED_TEMPLATE_REASON : undefined),
    }
  })
  return [...automations, ...templates].filter((root) =>
    root.steps.some((reached) => concerns(reached.step))
  )
}
