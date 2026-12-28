/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The action kinds the operator turned off (`SOVRIUM_AUTOMATION_DISABLED_ACTIONS`).
 *
 * Two holds, so a disabled kind never runs:
 *
 *  - at start ({@link disabledActionsRefusal}): every `folder` trigger under a
 *    ban of the `computer` family or its `computer.files` group, and every action the app declares,
 *    at any depth — an automation's steps, a loop's body, each branch of a
 *    path, a `loop/repeat`, and every action template of `app.actions[]` that
 *    a `$ref` or a script may call — is judged, and the first disabled one
 *    refuses the boot naming the automation (or template), the step, the
 *    action and the variable. An entry naming no kind the engine dispatches
 *    refuses the boot too, naming the entry: the kinds are read off the
 *    engine's own handler registry, so a typo never silently allows.
 *  - at run time ({@link dispatchRefusal}): a script's
 *    `context.actions.<type>.<operator>(…)` builds an action no validation
 *    saw, so the one dispatcher every such call goes through refuses a
 *    disabled kind before its handler runs, and so does the one that runs the
 *    actions inside a loop or a path (`run/nested-step-refusal.ts`).
 *
 * Read from the environment each time; an unreadable value is refused at
 * start, so at run time it reads as nothing disabled only where the boot
 * already refused to serve.
 */

import { agentActionKey } from '@/domain/models/app/agents/agent-turn-service'
import { flattenActions } from '@/domain/models/app/automations/step-read-service'
import {
  AUTOMATION_DISABLED_ACTIONS_VAR,
  disabledKindOf,
  isActionDisabled,
  parseAutomationDisabledActions,
  type DisabledActionKind,
} from '@/domain/models/process-env/automation-disabled-actions'
import { defaultActionHandlers } from './action-handlers/registry'
import type { App } from '@/domain/models/app'

type Env = Readonly<Record<string, string | undefined>>

/** Every action kind the engine dispatches: each `type`, with its operators. */
const knownActionKinds = (): ReadonlyMap<string, readonly string[]> => {
  const keys = [...defaultActionHandlers.keys()].map((key) => key.split('/'))
  const byType = Map.groupBy(keys, ([type = '']) => type)
  return new Map(
    [...byType].map(([type, group]) => [type, group.map(([, operator = '']) => operator)] as const)
  )
}

type Reading = ReturnType<typeof parseAutomationDisabledActions>

/** The variable, read against the engine's own action kinds. */
export const readDisabledActions = (env: Env): Reading =>
  parseAutomationDisabledActions(env[AUTOMATION_DISABLED_ACTIONS_VAR], knownActionKinds())

interface DeclaredAction {
  readonly name?: unknown
  readonly type?: unknown
  readonly operator?: unknown
}

/** Every action a group of steps declares, nested ones included, with where it sits. */
const declaredIn = (
  owner: string,
  actions: readonly unknown[]
): ReadonlyArray<{ readonly owner: string; readonly action: DeclaredAction }> =>
  flattenActions(actions as readonly object[]).map((action) => ({
    owner,
    action: action as DeclaredAction,
  }))

/** Every action the app declares, in its automations and its action templates. */
const declaredActions = (app: App) => [
  ...(app.automations ?? []).flatMap((automation) =>
    declaredIn(`automation "${automation.name}"`, automation.actions)
  ),
  ...(app.actions ?? []).flatMap((template) =>
    declaredIn(`action template "${template.name}"`, [template.action])
  ),
]

const kindLabel = (type: string, operator: string | undefined): string =>
  operator === undefined || operator === '' ? type : `${type}.${operator}`

/** The first declared action of a disabled kind, as the boot's refusal. */
const firstDisabledDeclared = (
  app: App,
  disabled: readonly DisabledActionKind[]
): string | undefined => {
  const kindOf = (action: DeclaredAction) =>
    disabledKindOf(
      disabled,
      String(action.type ?? ''),
      typeof action.operator === 'string' ? action.operator : undefined
    )
  const found = declaredActions(app).find(({ action }) => kindOf(action) !== undefined)
  if (found === undefined) return undefined
  const kind =
    kindOf(found.action)?.group ??
    kindLabel(String(found.action.type ?? ''), found.action.operator as string)
  return `${AUTOMATION_DISABLED_ACTIONS_VAR} turns off ${kind}, which the ${found.owner} uses in its step "${String(found.action.name ?? '')}". Remove that step, or take ${kind} off the variable.`
}

/** The first action an agent's `tools.actions` names of a disabled kind, as the boot's refusal. */
const firstDisabledAgentAction = (
  app: App,
  disabled: readonly DisabledActionKind[]
): string | undefined =>
  (app.agents ?? [])
    .flatMap((agent) =>
      (agent.tools?.actions ?? []).map((named) => ({ agent: agent.name, named: String(named) }))
    )
    .flatMap(({ agent, named }) => {
      const { type, operator } = agentActionKey(named)
      return isActionDisabled(disabled, type, operator === '' ? undefined : operator)
        ? [
            `${AUTOMATION_DISABLED_ACTIONS_VAR} turns off ${kindLabel(type, operator)}, which the agent "${agent}" may run (tools.actions "${named}"). Remove it from the agent's actions, or take ${kindLabel(type, operator)} off the variable.`,
          ]
        : []
    })
    .at(0)

/**
 * The first `folder` trigger the variable turns off, as the boot's refusal:
 * the whole family (`computer`) or the group reaching a folder's content
 * (`computer.files`) covers it ([internal ref] D2).
 */
const firstDisabledFolderTrigger = (
  app: App,
  disabled: readonly DisabledActionKind[]
): string | undefined => {
  const kind = disabled.find(
    (entry) =>
      entry.type === 'computer' &&
      (entry.operator === undefined || entry.group === 'computer.files')
  )
  if (kind === undefined) return undefined
  const label = kind.group ?? 'computer'
  const automation = (app.automations ?? []).find((candidate) =>
    candidate.triggers.some((trigger) => trigger.type === 'folder')
  )
  return automation === undefined
    ? undefined
    : `${AUTOMATION_DISABLED_ACTIONS_VAR} turns off ${label}, which the automation "${automation.name}" uses in its folder trigger. Remove that trigger, or take ${label} off the variable.`
}

/** The boot's refusal for this app under the variable, or `undefined` to start. */
export const disabledActionsRefusal = (app: App, env: Env): string | undefined => {
  const reading = readDisabledActions(env)
  if (!reading.ok) return reading.refusal
  if (reading.disabled.length === 0) return undefined
  return (
    firstDisabledDeclared(app, reading.disabled) ??
    firstDisabledFolderTrigger(app, reading.disabled) ??
    firstDisabledAgentAction(app, reading.disabled)
  )
}

/** The refusal of a run-time dispatch of `type.operator`, or `undefined` to run it. */
export const dispatchRefusal = (
  env: Env,
  type: string,
  operator: string | undefined
): string | undefined => {
  // Asked of every action a loop or a path runs: an instance that turns nothing off pays nothing.
  if ((env[AUTOMATION_DISABLED_ACTIONS_VAR] ?? '').trim() === '') return undefined
  const reading = readDisabledActions(env)
  if (!reading.ok || !isActionDisabled(reading.disabled, type, operator)) return undefined
  return `${kindLabel(type, operator)} is turned off on this instance (${AUTOMATION_DISABLED_ACTIONS_VAR}).`
}
