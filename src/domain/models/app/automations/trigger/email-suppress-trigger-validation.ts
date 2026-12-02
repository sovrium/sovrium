/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isOpenToEveryone } from '@/domain/models/app/auth/permission-evaluation'
import { isAdminEquivalent, type AdminRoleResolvable } from '@/domain/models/app/auth/roles/role'
import { isSignUpOpen } from '@/domain/models/app/auth/sign-up-service'
import { createOpensToEveryone } from '@/domain/models/app/auth/visitor-create-grant-service'
import { flattenActions, type StepAction } from '../step-read-service'
import { triggerEntryName } from '../trigger-list-validation'
import type { RunChainRoot } from '../run-chain-root-service'

interface SuppressTriggerLike {
  readonly type: string
  readonly name?: string
  readonly auth?: unknown
  /** A form trigger's event: `opened` runs from the config, `submitted` (the default) from a visitor. */
  readonly event?: unknown
  /** A manual trigger's role: none means the default, `admin`. */
  readonly requiredRole?: unknown
  /** A record trigger's table and events, or an auth trigger's events. */
  readonly table?: string | undefined
  readonly events?: ReadonlyArray<string> | undefined
}

type GrantTables = Parameters<typeof createOpensToEveryone>[1]

/** A form as far as "may a visitor file into a table through it" reads it. */
interface FiledFormLike {
  readonly access?: { readonly require?: Parameters<typeof isOpenToEveryone>[0] }
  readonly submitTo?: { readonly table?: string }
}

/** What judging a start reads off the app: its roles, its tables, its forms and its sign-up. */
interface StartJudgingAppLike extends AdminRoleResolvable {
  readonly tables?: GrantTables
  readonly forms?: ReadonlyArray<FiledFormLike>
  readonly auth?: AdminRoleResolvable['auth'] & { readonly allowSignUp?: boolean }
}

interface SuppressAutomationLike {
  readonly name: string
  readonly triggers: ReadonlyArray<SuppressTriggerLike>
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
    readonly triggers: ReadonlyArray<SuppressTriggerLike>
  }>
}

/** `true` when `auth` is a session check any non-admin signed-in user passes. */
const isSessionWithoutAdminRole = (auth: unknown, app: SuppressAppLike): boolean => {
  if (typeof auth !== 'object' || auth === null) return false
  const { type, requiredRole } = auth as {
    readonly type?: unknown
    readonly requiredRole?: unknown
  }
  if (type !== 'session') return false
  return typeof requiredRole !== 'string' || !isAdminEquivalent(requiredRole, app)
}

/**
 * `true` when someone who is not signed in can add a row to `tableName`: its
 * resolved `create` grant is open to everyone (the records API's rule), or a
 * form open to everyone (no `access`, or `access.require: all`) files into it.
 */
const visitorCanAddRowsTo = (tableName: string, app: StartJudgingAppLike): boolean => {
  const tables = app.tables ?? []
  const table = tables.find((candidate) => candidate.name === tableName)
  if (createOpensToEveryone(table, tables)) return true
  return (app.forms ?? []).some(
    (form) =>
      form.submitTo?.table === tableName &&
      (form.access?.require === undefined || isOpenToEveryone(form.access.require))
  )
}

/** `true` when a record trigger's events include a new row (`create`, or `enter` a view). */
const firesOnNewRows = (events: ReadonlyArray<string> | undefined): boolean =>
  events !== undefined && events.some((event) => event === 'create' || event === 'enter')

/**
 * The auth events whose address a stranger chooses while self-registration is
 * open: the account row is written before anyone confirms the address, and the
 * account can then sign in and out. `emailVerified`, `invitationAccepted` and
 * `passwordReset` each prove the address through a link sent to it.
 */
const STRANGER_CHOSEN_AUTH_EVENTS: ReadonlySet<string> = new Set(['signUp', 'signIn', 'signOut'])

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

/**
 * Why an account event or a received email may not run the step, or
 * `undefined`: `signUp`, `signIn` and `signOut` while anyone may create an
 * account with any address, and every inbound message, whose sender anyone
 * who can mail the app writes.
 */
const accountOrMailStartIssue = (
  trigger: SuppressTriggerLike,
  app: StartJudgingAppLike,
  harm: string
): string | undefined => {
  if (trigger.type === 'auth' && isSignUpOpen(app.auth)) {
    const chosen = (trigger.events ?? []).filter((event) => STRANGER_CHOSEN_AUTH_EVENTS.has(event))
    if (chosen.length > 0) {
      return `cannot run behind an auth trigger on ${chosen.join(', ')} while auth.allowSignUp is true: anyone can create an account with someone else's address and ${harm}. Trigger on emailVerified instead`
    }
  }
  if (trigger.type === 'email') {
    return `cannot run behind an inbound email trigger: anyone who can mail the app writes the message, and could ${harm}. Let the recipient leave through the unsubscribe link every bulk send carries`
  }
  return undefined
}

/**
 * Why a start an operator does not make may not run the step, or `undefined`:
 * a manual run any holder of a non-admin role may make, a record event on new
 * rows of a table someone who is not signed in can add rows to, or an account
 * event or a received email (`accountOrMailStartIssue`). Judged from the
 * config, never from who wrote a particular row.
 */
const untrustedStartIssue = (
  trigger: SuppressTriggerLike,
  app: StartJudgingAppLike,
  harm: string
): string | undefined => {
  const { requiredRole, table } = trigger
  if (
    trigger.type === 'manual' &&
    typeof requiredRole === 'string' &&
    !isAdminEquivalent(requiredRole, app)
  ) {
    return `needs requiredRole set to an admin role (or left out) beside a manual trigger: any holder of role '${requiredRole}' could otherwise ${harm}`
  }
  if (
    trigger.type === 'record' &&
    table !== undefined &&
    firesOnNewRows(trigger.events) &&
    visitorCanAddRowsTo(table, app)
  ) {
    return `cannot run behind a record trigger on new rows of table '${table}', which anyone can add without signing in: anyone could ${harm}. Restrict the table's create permission or the form's access, or trigger on updates only`
  }
  return accountOrMailStartIssue(trigger, app, harm)
}

/** Why a trigger may not start an `email/suppress` or `email/unsuppress` step, or `undefined`. */
const triggerIssue = (
  trigger: SuppressTriggerLike,
  app: StartJudgingAppLike,
  operator: ListOperator
): string | undefined => {
  const harm = HARM[operator]
  // A form opening runs on the form's schedule, from data read off the config:
  // no visitor fires it, so only a submission is refused.
  if (trigger.type === 'form' && trigger.event !== 'opened') {
    return `cannot run behind a form trigger on submissions: anyone could ${harm}`
  }
  if (trigger.type === 'webhook' && trigger.auth === undefined) {
    return `needs a webhook with \`auth\`${SIGNED_BY[operator]}: an unsigned webhook would let anyone ${harm}`
  }
  if (trigger.type === 'webhook' && isSessionWithoutAdminRole(trigger.auth, app)) {
    return `needs requiredRole set to an admin role beside auth type 'session': any signed-in user could otherwise ${harm}`
  }
  return untrustedStartIssue(trigger, app, harm)
}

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
