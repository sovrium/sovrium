/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mailChainWrites } from '@/domain/models/app/automations/signer-destination-service'
import type { ActionRunContext, AutomationContext } from './shared'
import type { App } from '@/domain/models/app'

/**
 * What a mail-started run's chain is known to have written by now: the
 * records its parents handed it in the mark, the ids its own record steps
 * answered, and the record whose marked write started it.
 */
export const chainWritesOfRun = (
  app: App,
  automation: AutomationContext,
  runContext: ActionRunContext | undefined
) => {
  const config = app.automations?.find((candidate) => candidate.name === automation.name)
  type TriggerShape = { readonly type?: unknown; readonly table?: unknown }
  return mailChainWrites({
    actions: (config?.actions ?? []) as ReadonlyArray<unknown>,
    previousSteps: runContext?.previousSteps ?? {},
    triggers: (config?.triggers ?? []) as ReadonlyArray<TriggerShape>,
    triggerData: runContext?.triggerData ?? {},
    inherited: automation.mailOrigin,
  })
}

/**
 * What a marked run hands an automation it calls: every record its chain
 * wrote so far, so the called run counts them as written too. Nothing for an
 * unmarked run.
 */
export const chainWritesForCall = (
  app: App,
  automation: AutomationContext,
  runContext: ActionRunContext | undefined
): { readonly chainWrites?: { readonly keys: readonly string[]; readonly unknown: boolean } } => {
  if (automation.mailOrigin === undefined) return {}
  const chain = chainWritesOfRun(app, automation, runContext)
  return { chainWrites: { keys: [...chain.written], unknown: chain.unknown === true } }
}
