/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { scriptMailRefusal } from '../action-handlers/code-mail-gate'
import { dispatchRefusal } from '../disabled-action-kinds'
import { readActionIdentity } from './action-identity'
import { messageDestinationRefusal } from './message-destination-gate'
import type { ActionOutcome, NestedStepInvoker } from '../action-handlers/shared'
import type { DispatchScope } from './action-invokers'
import type { StepContext } from './types'

/**
 * Why an action inside a path or a loop does not run, or `undefined` to run it.
 *
 * An action is held to the same rules wherever it stands, so each rule a step
 * or a script's own call is asked before it runs is asked here too:
 *
 * - a prop a value from run data could not be placed in safely;
 * - a kind the operator turned off, whoever wrote the action: a loop or a path
 *   that code builds holds actions no start-up check saw;
 * - on a run received mail started, a call that speaks to another machine, when a script
 *   called the loop or the path, built or named: refused with the code of the
 *   script's own calls;
 * - on such a run, a destination the received mail wrote.
 */
export const nestedStepRefusal = (
  ctx: StepContext,
  input: Parameters<NestedStepInvoker>[0],
  scope: Pick<DispatchScope, 'calledFromCode'>
): (Pick<ActionOutcome, 'rejection'> & { readonly error: string }) | undefined => {
  const { action, props, refusal, loopScopes = [] } = input
  const { type, operator } = readActionIdentity(action)
  const unsafe = refusal ?? dispatchRefusal(ctx.processEnv, type, operator)
  if (unsafe !== undefined) return { error: unsafe }
  const outbound =
    scope.calledFromCode === true
      ? scriptMailRefusal(ctx.automation, type, operator, props)
      : undefined
  if (outbound !== undefined) return outbound
  const loops = loopScopes.map((loop) => loop.name)
  const error = messageDestinationRefusal(ctx, action, action['props'], loops)
  return error === undefined ? undefined : { error }
}
