/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Load-time rules for `revealWriteOnly` on a webhook trigger, the one road by
 * which a write-only value leaves the server in an answer, and on a manual
 * trigger, where a maintenance run reads the named values as stored (never
 * answering them): there it needs a declared `requiredRole`, so the person
 * who reveals them is one the role names.
 *
 * Two families of refusal, each naming the automation and the option:
 *
 * - **who may receive it** — only a webhook that authenticates a machine:
 *   `session` with a `requiredRole` other than the role every sign-up
 *   receives (any user who mints a key would otherwise read the secret),
 *   `bearer` or `apiKey`. No auth, `hmac` (a signature
 *   proves who wrote a body, not who reads the answer), `basic` (a browser
 *   keeps it, so it is a person's credential as often as a machine's) and
 *   `projectKey` (the public half of a telemetry DSN) are refused, and so is
 *   `respondImmediately`, which answers before any step has read anything;
 * - **what it names** — each entry is `table.field`, a table of the app and a
 *   field of it declaring `writeOnly: true`, never one a form's password
 *   question writes: even its hash is never read back.
 *
 * And the same "who" rule for `auth.runAs: 'system'`, the other way a
 * `session` webhook's run acts as the system for a machine: only beside
 * `type: 'session'` and a `requiredRole` other than the sign-up role.
 */

interface RevealTriggerLike {
  readonly type: string
  /** A manual trigger's role, checked on every start. */
  readonly requiredRole?: string
  readonly auth?: {
    readonly type?: string
    readonly requiredRole?: string
    readonly runAs?: string
  }
  readonly respondImmediately?: boolean
  readonly revealWriteOnly?: ReadonlyArray<string>
}

interface RevealAppLike {
  readonly auth?: { readonly defaultRole?: string } | undefined
  readonly tables?: ReadonlyArray<{
    readonly name: string
    readonly fields: ReadonlyArray<{ readonly name: string; readonly writeOnly?: unknown }>
  }>
  readonly automations?: ReadonlyArray<{
    readonly name: string
    readonly triggers: ReadonlyArray<RevealTriggerLike>
  }>
  readonly forms?: ReadonlyArray<{
    readonly name: string
    readonly submitTo: {
      readonly table?: string | undefined
      readonly mapping?: Readonly<Record<string, string>> | undefined
    }
    readonly fields: ReadonlyArray<{
      readonly kind: string
      readonly name?: string | undefined
      readonly inputType?: string | undefined
    }>
  }>
}

/**
 * The password question that writes `tableName.fieldName`, as `form name`:
 * a standalone `inputType: password` of a form writing that table, into the
 * column `submitTo.mapping` names, else its own name.
 */
const passwordWriterOf = (
  app: RevealAppLike,
  tableName: string,
  fieldName: string
): { readonly form: string; readonly question: string } | undefined =>
  (app.forms ?? [])
    .filter((form) => form.submitTo.table === tableName)
    .flatMap((form) =>
      form.fields
        .filter(
          (field) =>
            field.kind === 'standalone' &&
            field.inputType === 'password' &&
            field.name !== undefined &&
            (form.submitTo.mapping?.[field.name] ?? field.name) === fieldName
        )
        .map((field) => ({ form: form.name, question: field.name ?? '' }))
    )[0]

/** The auth types that authenticate a machine on their own. */
const MACHINE_AUTH_TYPES: ReadonlySet<string> = new Set(['bearer', 'apiKey'])

/** The role every new sign-up receives, as the auth instance hands it out. */
const signUpRoleOf = (app: RevealAppLike): string => app.auth?.defaultRole ?? 'member'

/**
 * Why a `session` webhook's `requiredRole` does not single out a machine, or
 * `undefined`; `consequence` says what anyone else would then do.
 */
const sessionRoleIssue = (
  app: RevealAppLike,
  requiredRole: string | undefined,
  consequence = 'read the value'
): string | undefined => {
  if (requiredRole === undefined) {
    return `needs a requiredRole beside auth type 'session', or any signed-in user holding a key would ${consequence}`
  }
  return requiredRole === signUpRoleOf(app)
    ? `cannot require role '${requiredRole}', the auth.defaultRole every new sign-up receives: anyone who signs up and mints a key would ${consequence}`
    : undefined
}

/** Why this trigger's caller is not a machine the option may answer, or `undefined`. */
const callerIssue = (app: RevealAppLike, trigger: RevealTriggerLike): string | undefined => {
  if (trigger.respondImmediately === true) {
    return 'cannot be set beside respondImmediately, which answers before any step reads a value'
  }
  const type = trigger.auth?.type
  if (type === undefined) {
    return "needs a webhook that authenticates a machine: auth type 'session' with a requiredRole, 'bearer' or 'apiKey'"
  }
  if (type === 'session') return sessionRoleIssue(app, trigger.auth?.requiredRole)
  return MACHINE_AUTH_TYPES.has(type)
    ? undefined
    : `is refused beside auth type '${type}', which does not authenticate a machine reading the answer: use 'session' with a requiredRole, 'bearer' or 'apiKey'`
}

/** Why one `table.field` entry does not name a write-only field of the app, or `undefined`. */
const entryIssue = (app: RevealAppLike, entry: string): string | undefined => {
  const dot = entry.indexOf('.')
  if (dot <= 0) return `entry '${entry}' must name a field as table.field`
  const tableName = entry.slice(0, dot)
  const fieldName = entry.slice(dot + 1)
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  if (table === undefined)
    return `entry '${entry}' names table '${tableName}', which does not exist`
  const field = table.fields.find((candidate) => candidate.name === fieldName)
  if (field === undefined) {
    return `entry '${entry}' names field '${fieldName}', which does not exist in table '${tableName}'`
  }
  if (field.writeOnly !== true) {
    return `entry '${entry}' is not a write-only field: only a field declaring writeOnly: true can be revealed`
  }
  const writer = passwordWriterOf(app, tableName, fieldName)
  return writer === undefined
    ? undefined
    : `names '${entry}', which password question '${writer.question}' of form '${writer.form}' writes; a password is never read back`
}

/** Why a manual trigger's starter cannot be held to the reveal, or `undefined`. */
const starterIssue = (trigger: RevealTriggerLike): string | undefined =>
  trigger.requiredRole === undefined
    ? 'needs a requiredRole beside a manual trigger: the role every start is checked against, so the person who reveals the values is one it names'
    : undefined

/** The first issue of one trigger's `revealWriteOnly`, or `undefined`. */
const triggerIssue = (app: RevealAppLike, trigger: RevealTriggerLike): string | undefined => {
  const entries = trigger.revealWriteOnly
  if (entries === undefined || (trigger.type !== 'webhook' && trigger.type !== 'manual')) {
    return undefined
  }
  const holder = trigger.type === 'webhook' ? callerIssue(app, trigger) : starterIssue(trigger)
  return holder ?? entries.map((entry) => entryIssue(app, entry)).find(Boolean)
}

/** `automations[<index>].trigger` or `.triggers[<n>]`: a trigger's path, its automation's index. */
const TRIGGER_PATH = /^automations\[(\d+)\]\.trigger(?:s\[\d+\])?$/

/**
 * The sentence for a `revealWriteOnly` the decoder refused as an unknown key:
 * on a trigger other than `manual` or `webhook` (a schedule, which nobody
 * starts), naming the automation read from `document`. `undefined` elsewhere.
 */
export const revealKeyHint = (
  path: string,
  discriminant: string | undefined,
  key: string,
  node?: { readonly document?: unknown }
): string | undefined => {
  const index = key === 'revealWriteOnly' ? TRIGGER_PATH.exec(path)?.[1] : undefined
  if (index === undefined) return undefined
  const automations = (node?.document as { readonly automations?: unknown } | undefined)
    ?.automations
  const entry = Array.isArray(automations) ? (automations[Number(index)] as unknown) : undefined
  const name = (entry as { readonly name?: unknown } | undefined)?.name
  const who = typeof name === 'string' ? `Automation '${name}'` : `Automation at ${path}`
  return `${who}: revealWriteOnly is accepted only on a manual trigger beside requiredRole or on a webhook trigger that authenticates a machine, not on a ${discriminant ?? 'trigger'} trigger, which nobody starts`
}

/**
 * Every `revealWriteOnly` must sit on a webhook that authenticates a machine,
 * or on a manual trigger beside a `requiredRole`, and name only write-only
 * fields of the app. Returns a message naming the
 * first automation at fault, `revealWriteOnly`, and the entry or the auth
 * setting refused — or `true`.
 */
export const validateRevealWriteOnly = (app: RevealAppLike): true | string => {
  const found = (app.automations ?? [])
    .flatMap((automation) =>
      automation.triggers.map((trigger) => ({
        automation: automation.name,
        issue: triggerIssue(app, trigger),
      }))
    )
    .find((candidate) => candidate.issue !== undefined)
  return found === undefined
    ? true
    : `Automation '${found.automation}': revealWriteOnly ${found.issue ?? ''}`
}

/** Why one trigger's `auth.runAs: 'system'` is refused, or `undefined`. */
const runAsIssue = (app: RevealAppLike, trigger: RevealTriggerLike): string | undefined => {
  if (trigger.type !== 'webhook' || trigger.auth?.runAs === undefined) return undefined
  const { type } = trigger.auth
  if (type !== 'session') {
    return `is refused beside auth type '${type ?? 'none'}': only a 'session' webhook runs as its caller, so only one can run as the system for a machine instead`
  }
  return sessionRoleIssue(app, trigger.auth.requiredRole, 'run as the system')
}

/**
 * Every `auth.runAs: 'system'` must sit on a `session` webhook beside a
 * `requiredRole` that singles out a machine. Returns a message naming the
 * first automation at fault and `runAs` — or `true`.
 */
export const validateWebhookRunAs = (app: RevealAppLike): true | string => {
  const found = (app.automations ?? [])
    .flatMap((automation) =>
      automation.triggers.map((trigger) => ({
        automation: automation.name,
        issue: runAsIssue(app, trigger),
      }))
    )
    .find((candidate) => candidate.issue !== undefined)
  return found === undefined
    ? true
    : `Automation '${found.automation}': auth.runAs 'system' ${found.issue ?? ''}`
}
