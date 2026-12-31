/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  isOutboundAction,
  scriptOutboundRefusal,
  SCRIPT_OUTBOUND_REFUSED,
} from '@/domain/models/app/automations/script-outbound-service'
import { logWarning } from '@/infrastructure/logging/logger'
import { callRejectionError, type CallRejection } from './call-rejection'
import type { AutomationContext } from './shared'
import type { App } from '@/domain/models/app'

/** How a script's `context.actions` calls reach the run loop. */
export interface ScriptDispatchers {
  readonly invokeTemplate: (
    name: string,
    vars?: Readonly<Record<string, unknown>>
  ) => Promise<unknown>
  readonly invokeNativeAction: (
    type: string,
    operator: string,
    props?: Readonly<Record<string, unknown>>
  ) => Promise<unknown>
}

/** Why a call a script asked for does not run, with the code the script may read. */
export interface ScriptCallRefusal {
  readonly error: string
  readonly rejection: CallRejection
}

/**
 * The refusal of a call that speaks to another machine, asked by a script of a
 * run received mail started, logged without its values; none otherwise. `props`
 * are the call's, filled in: a file read is judged by the source it uses. Asked
 * of the script's own calls ({@link mailRunScriptDispatchers}), of a named
 * action once it is filled in (`run/action-invokers.ts`) and of each action a
 * loop or a path the script called runs (`run/nested-step-refusal.ts`).
 */
export const scriptMailRefusal = (
  automation: AutomationContext,
  type: string,
  operator: string | undefined,
  props?: Readonly<Record<string, unknown>>
): ScriptCallRefusal | undefined => {
  if (automation.mailOrigin === undefined || !isOutboundAction(type, operator, props)) {
    return undefined
  }
  logWarning(
    `[inbound-email] ${automation.name}: a script's ${type}${operator === undefined ? '' : `.${operator}`} call refused, ${SCRIPT_OUTBOUND_REFUSED}`
  )
  return {
    error: scriptOutboundRefusal(type, operator),
    rejection: { code: SCRIPT_OUTBOUND_REFUSED },
  }
}

/** Run `call`, unless it is refused: it then rejects with the code. */
const unlessRefused = (
  refusal: ScriptCallRefusal | undefined,
  call: () => Promise<unknown>
): Promise<unknown> =>
  refusal === undefined
    ? call()
    : Promise.reject(callRejectionError(refusal.error, refusal.rejection))

/** The kind of action a named template runs, as the config declares it. */
const templateKind = (app: App, name: string) => {
  const templates = app.actions as
    | ReadonlyArray<{ readonly name: string; readonly action: Readonly<Record<string, unknown>> }>
    | undefined
  const template = templates?.find((candidate) => candidate.name === name)
  if (template === undefined) return undefined
  const { type, operator } = template.action
  return { type: String(type ?? ''), operator: typeof operator === 'string' ? operator : undefined }
}

/**
 * A script's dispatchers as a run received mail started drives them: every
 * call that speaks to another machine is refused before anything is sent; every
 * other call goes through. A named action is judged here by its kind, before it
 * is filled in, and by its props once they are. Unchanged on any other run.
 */
export const mailRunScriptDispatchers = (
  automation: AutomationContext,
  app: App,
  dispatchers: ScriptDispatchers
): ScriptDispatchers =>
  automation.mailOrigin === undefined
    ? dispatchers
    : {
        invokeNativeAction: (type, operator, props) =>
          unlessRefused(scriptMailRefusal(automation, type, operator, props), () =>
            dispatchers.invokeNativeAction(type, operator, props)
          ),
        invokeTemplate: (name, vars) => {
          const kind = templateKind(app, name)
          const refusal =
            kind === undefined ? undefined : scriptMailRefusal(automation, kind.type, kind.operator)
          return unlessRefused(refusal, () => dispatchers.invokeTemplate(name, vars))
        },
      }
