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
import { callRejectionError } from './call-rejection'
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

/** A refused call: logged without its values, rejected with a code the script may read. */
const refused = (automation: string, type: string, operator: string | undefined) => {
  logWarning(
    `[inbound-email] ${automation}: a script's ${type}${operator === undefined ? '' : `.${operator}`} call refused, ${SCRIPT_OUTBOUND_REFUSED}`
  )
  return Promise.reject(
    callRejectionError(scriptOutboundRefusal(type, operator), { code: SCRIPT_OUTBOUND_REFUSED })
  )
}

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
 * call that leaves the app, named or through a template, is refused before
 * anything is sent; every other call goes through. Unchanged on any other run.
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
          isOutboundAction(type, operator)
            ? refused(automation.name, type, operator)
            : dispatchers.invokeNativeAction(type, operator, props),
        invokeTemplate: (name, vars) => {
          const kind = templateKind(app, name)
          return kind !== undefined && isOutboundAction(kind.type, kind.operator)
            ? refused(automation.name, kind.type, kind.operator)
            : dispatchers.invokeTemplate(name, vars)
        },
      }
