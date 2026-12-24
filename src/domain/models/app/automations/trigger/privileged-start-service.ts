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

/**
 * The judge of a start a stranger could make, shared by every privileged
 * step (`email/suppress` and `email/unsuppress`, the sign-in client steps):
 * from the configuration alone, whether a trigger lets someone the team never
 * vouched for start the run, and if so a message saying why and what to
 * change. Each step brings its own {@link PrivilegedStartPolicy}: the harm a
 * stranger would do, and what it says about a webhook. Pure.
 */

export interface PrivilegedStartTrigger {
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
export interface StartJudgingAppLike extends AdminRoleResolvable {
  readonly tables?: GrantTables
  readonly forms?: ReadonlyArray<FiledFormLike>
  readonly auth?: AdminRoleResolvable['auth'] & { readonly allowSignUp?: boolean }
}

/** What a privileged step says about its starts: the harm, and its webhook messages. */
export interface PrivilegedStartPolicy {
  /** What a stranger could do through the step, completing "anyone could …". */
  readonly harm: string
  /** The message for a webhook with no `auth`. */
  readonly unsignedWebhook: string
  /** The message for a webhook with `auth.type: public`; none means such a webhook is not judged here. */
  readonly publicWebhook?: string
}

/** `true` when `auth` is a session check any non-admin signed-in user passes. */
const isSessionWithoutAdminRole = (auth: unknown, app: StartJudgingAppLike): boolean => {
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

/** `true` when a webhook's `auth` declares itself open to everyone (`type: public`). */
const isPublicAuth = (auth: unknown): boolean =>
  typeof auth === 'object' &&
  auth !== null &&
  (auth as { readonly type?: unknown }).type === 'public'

/**
 * Why an account event or a received email may not run the step, or
 * `undefined`: `signUp`, `signIn` and `signOut` while anyone may create an
 * account with any address, and every inbound message, whose sender anyone
 * who can mail the app writes.
 */
const accountOrMailStartIssue = (
  trigger: PrivilegedStartTrigger,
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
  trigger: PrivilegedStartTrigger,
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

/**
 * Why `trigger` may not start a privileged step, or `undefined`: a form
 * submission, a webhook that checks no credential (no `auth`, or `public`
 * when the policy says so), a session webhook any signed-in user passes, then
 * the starts {@link untrustedStartIssue} judges.
 */
export const privilegedStartIssue = (
  trigger: PrivilegedStartTrigger,
  app: StartJudgingAppLike,
  policy: PrivilegedStartPolicy
): string | undefined => {
  const { harm } = policy
  // A form opening runs on the form's schedule, from data read off the config:
  // no visitor fires it, so only a submission is refused.
  if (trigger.type === 'form' && trigger.event !== 'opened') {
    return `cannot run behind a form trigger on submissions: anyone could ${harm}`
  }
  if (trigger.type === 'webhook' && trigger.auth === undefined) return policy.unsignedWebhook
  if (
    trigger.type === 'webhook' &&
    policy.publicWebhook !== undefined &&
    isPublicAuth(trigger.auth)
  ) {
    return policy.publicWebhook
  }
  if (trigger.type === 'webhook' && isSessionWithoutAdminRole(trigger.auth, app)) {
    return `needs requiredRole set to an admin role beside auth type 'session': any signed-in user could otherwise ${harm}`
  }
  return untrustedStartIssue(trigger, app, harm)
}
