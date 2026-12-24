/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { flattenActions, type StepAction } from '../step-read-service'
import { triggerEntryName } from '../trigger-list-validation'
import {
  privilegedStartIssue,
  type PrivilegedStartTrigger,
  type StartJudgingAppLike,
} from './privileged-start-service'
import type { RunChainRoot } from '../run-chain-root-service'

interface SuppressAutomationLike {
  readonly name: string
  readonly triggers: ReadonlyArray<PrivilegedStartTrigger>
  readonly actions?: ReadonlyArray<unknown>
}

interface SuppressAppLike extends StartJudgingAppLike {
  readonly automations?: ReadonlyArray<SuppressAutomationLike>
}

/** The type and the name of the trigger entry that started a run. */
interface StartingTrigger {
  readonly type: string
  readonly name: string
}

/** The automations `emailSuppressRunIssue` looks the running one up in. */
interface SuppressRunAppLike extends StartJudgingAppLike {
  readonly automations?: ReadonlyArray<{
    readonly name: string
    readonly triggers: ReadonlyArray<PrivilegedStartTrigger>
  }>
}

/** The two list-changing operators judged here: `email/suppress` and `email/unsuppress`. */
export type ListOperator = 'suppress' | 'unsuppress'

/** What a stranger could do to a recipient through each operator. */
const HARM: Readonly<Record<ListOperator, string>> = {
  suppress: 'stop the app mailing an address',
  unsuppress: 'put an address back on a list',
}

/** What signs a webhook allowed to run each operator: a provider's report, or anything. */
const SIGNED_BY: Readonly<Record<ListOperator, string>> = {
  suppress: ' (a signed provider report)',
  unsuppress: '',
}

/** Why a trigger may not start an `email/suppress` or `email/unsuppress` step, or `undefined`. */
const triggerIssue = (
  trigger: PrivilegedStartTrigger,
  app: StartJudgingAppLike,
  operator: ListOperator
): string | undefined =>
  privilegedStartIssue(trigger, app, {
    harm: HARM[operator],
    unsignedWebhook: `needs a webhook with \`auth\`${SIGNED_BY[operator]}: an unsigned webhook would let anyone ${HARM[operator]}`,
  })

/** The operator of a list-changing email step, or `undefined` for any other step. */
const listOperatorOf = (step: StepAction): ListOperator | undefined =>
  step.type === 'email' && (step.operator === 'suppress' || step.operator === 'unsuppress')
    ? step.operator
    : undefined

/** Why the first trigger of `automation` that the gate refuses may not run `operator`, or `undefined`. */
const firstTriggerIssue = (
  automation: SuppressAutomationLike,
  app: StartJudgingAppLike,
  operator: ListOperator
): string | undefined =>
  automation.triggers
    .map((trigger) => triggerIssue(trigger, app, operator))
    .find((text) => text !== undefined)

/** The steps of `automation`, at any nesting (branch, loop). */
const stepsOf = (automation: SuppressAutomationLike): ReadonlyArray<StepAction> =>
  flattenActions((automation.actions ?? []) as ReadonlyArray<StepAction>)

/**
 * The automation a call step names when its `name` is written in the config:
 * a template (`{{…}}`) is decided at run time, where the run-time check covers it.
 */
const writtenCallTarget = (step: StepAction): string | undefined => {
  if (step.type !== 'automation' || step.operator !== 'call') return undefined
  const target = step.props?.['name']
  return typeof target === 'string' && target !== '' && !target.includes('{{') ? target : undefined
}

/**
 * Every automation `root` reaches through `automation/call`, directly or
 * through further calls, in either mode, never `root` itself: an automation
 * already reached is not walked again, so a cycle of calls ends.
 */
const reachedThroughCalls = (
  root: SuppressAutomationLike,
  byName: ReadonlyMap<string, SuppressAutomationLike>
): readonly SuppressAutomationLike[] => {
  const calleesOf = (name: string): readonly string[] => {
    const automation = byName.get(name)
    return automation === undefined
      ? []
      : stepsOf(automation)
          .map(writtenCallTarget)
          .filter((target): target is string => target !== undefined && byName.has(target))
  }
  const walk = (frontier: readonly string[], seen: ReadonlySet<string>): readonly string[] => {
    const next = [...new Set(frontier.flatMap(calleesOf))].filter((name) => !seen.has(name))
    return next.length === 0 ? [] : [...next, ...walk(next, new Set([...seen, ...next]))]
  }
  return walk([root.name], new Set([root.name])).flatMap((name) => {
    const automation = byName.get(name)
    return automation === undefined ? [] : [automation]
  })
}

/** A step of `operator` an automation the gate refuses reaches through a call. */
interface CalledFinding {
  readonly root: string
  readonly called: string
  readonly step: string
  readonly issue: string
}

/** Every `operator` step each refused automation reaches through `automation/call`. */
const calledFindings = (app: SuppressAppLike, operator: ListOperator): readonly CalledFinding[] => {
  const automations = app.automations ?? []
  const byName = new Map(automations.map((automation) => [automation.name, automation] as const))
  return automations.flatMap((root) => {
    const issue = firstTriggerIssue(root, app, operator)
    if (issue === undefined) return []
    return reachedThroughCalls(root, byName).flatMap((called) =>
      stepsOf(called)
        .filter((step) => listOperatorOf(step) === operator)
        .map((step) => ({
          root: root.name,
          called: called.name,
          step: String(step.name ?? ''),
          issue,
        }))
    )
  })
}

/** The message naming the calling automation, the called one, the step and its action. */
const calledMessage = (finding: CalledFinding, operator: ListOperator): string =>
  `Automation '${finding.root}' reaches '${finding.called}' through automation/call, and its step '${finding.step}' (email/${operator}) ${finding.issue}`

/**
 * An `email/suppress` step stops the app mailing someone, and an
 * `email/unsuppress` step puts someone back on a list, so a stranger must not
 * be able to run either: each is refused in an automation started by
 *
 *   - a form submission (a form trigger with `event: opened` runs from the
 *     config and is accepted);
 *   - a webhook without `auth`;
 *   - a session webhook whose `requiredRole` is not admin-equivalent;
 *   - a `manual` trigger whose `requiredRole` is not admin-equivalent (none
 *     declared means the default, `admin`, and is accepted);
 *   - a `record` trigger on `create` or `enter` of a table someone who is not
 *     signed in can add rows to: its resolved `create` grant is `all`, or a
 *     form open to everyone files into it (updates, deletes and restores alone
 *     are accepted: a visitor makes none);
 *   - an `auth` trigger on `signUp`, `signIn` or `signOut` while
 *     `auth.allowSignUp` is `true` (`emailVerified`, `invitationAccepted` and
 *     `passwordReset` prove the address, and are accepted, as is any event
 *     with self-registration closed);
 *   - an inbound `email` trigger.
 *
 * Either step is also refused when such an automation reaches it through
 * `automation/call`, at any depth.
 * Returns a message naming the automation, the step and its action
 * (`email/suppress` or `email/unsuppress`), or `true`.
 */
export const validateEmailSuppressTriggers = (app: SuppressAppLike): true | string => {
  const found = (app.automations ?? []).flatMap((automation) =>
    stepsOf(automation).flatMap((step) => {
      const operator = listOperatorOf(step)
      if (operator === undefined) return []
      const issue = firstTriggerIssue(automation, app, operator)
      return issue === undefined
        ? []
        : [{ automation: automation.name, step: String(step.name ?? ''), operator, issue }]
    })
  )[0]
  if (found !== undefined) {
    return `Automation '${found.automation}': step '${found.step}' (email/${found.operator}) ${found.issue}`
  }
  const called = (['suppress', 'unsuppress'] as const).flatMap((operator) =>
    calledFindings(app, operator).map((finding) => ({ finding, operator }))
  )[0]
  return called === undefined ? true : calledMessage(called.finding, called.operator)
}

/**
 * Why a run of `automationName` may not run an `email/suppress` (or, with
 * `operator`, an `email/unsuppress`) step, or `undefined`: the same judgement
 * as `validateEmailSuppressTriggers`, made on the trigger entry that started
 * the run, so a config that reached the engine without passing validation
 * still cannot let a stranger change who the app mails. With no starting entry
 * to go on (none recorded, or none the automation still declares), every
 * trigger of the automation is judged, as validation does. An automation the
 * config does not declare (an agent's own dispatch) starts from no trigger and
 * is accepted.
 */
export const emailSuppressRunIssue = (
  app: SuppressRunAppLike,
  automationName: string,
  startedBy: StartingTrigger | undefined,
  operator: ListOperator = 'suppress'
): string | undefined => {
  const triggers =
    app.automations?.find((automation) => automation.name === automationName)?.triggers ?? []
  const matching =
    startedBy === undefined
      ? []
      : triggers.filter(
          (trigger) =>
            trigger.type === startedBy.type && triggerEntryName(trigger) === startedBy.name
        )
  return (matching.length > 0 ? matching : triggers)
    .map((trigger) => triggerIssue(trigger, app, operator))
    .find((text) => text !== undefined)
}

/** What `emailListChainIssue` reads about a run: its own start, and the root of its chain. */
interface ChainRun {
  readonly automation: string
  readonly startedBy: StartingTrigger | undefined
  /** Another automation called the run (`run-chain-root-service.ts`, `isCalledRun`). */
  readonly called: boolean
  /** The run at the root of its chain, when it was called and recorded one. */
  readonly root?: RunChainRoot | undefined
}

/**
 * Why a run may not run an `operator` step, judged on its own starting entry
 * and, when another automation called it, on the run at the root of its call
 * chain: a called run's own entry is `automation-call`, which says nothing
 * about who started the work. A called run whose root it cannot establish is
 * refused. A root the config does not declare (an agent's own dispatch) is
 * accepted, as {@link emailSuppressRunIssue} accepts it.
 */
export const emailListChainIssue = (
  app: SuppressRunAppLike,
  run: ChainRun,
  operator: ListOperator
): string | undefined => {
  const own = emailSuppressRunIssue(app, run.automation, run.startedBy, operator)
  if (own !== undefined || !run.called) return own
  if (run.root === undefined) {
    return 'was reached through automation/call, and cannot trace back to the run that started the chain'
  }
  const { automation, type, name } = run.root
  const rootIssue = emailSuppressRunIssue(app, automation, { type, name }, operator)
  return rootIssue === undefined
    ? undefined
    : `was reached through automation/call from '${automation}', and ${rootIssue}`
}
