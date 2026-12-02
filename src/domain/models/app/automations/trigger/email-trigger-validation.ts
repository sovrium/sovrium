/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isValidEmail } from '@/domain/kernel/sanitize/email-validation'
import { flattenActions, type StepAction } from '../step-read-service'

/**
 * The email trigger's rules that read the whole app, refused when the
 * configuration loads, each naming the automation:
 *
 *  - the bucket attachments are stored in is one the app declares;
 *  - `agentAllow` lists `record.create` and `record.update` only: every other
 *    write leaves the app or cannot be undone, so an agent acting on mail
 *    always waits for a person before it;
 *  - every entry of `to` is an email address;
 *  - an `email/send` step of an automation started by mail never reads its
 *    recipients (`to`, `cc`, `bcc`, `replyTo`) from `trigger.data`, a `$ref`
 *    call judged as its template's step written inline after its `$vars`: a
 *    message's addresses are written by its sender, so they could make the
 *    app send mail anywhere.
 *
 * The trigger is new, so none of these refuses a configuration that started
 * before; the `email/send` rule reads only automations with an email trigger.
 */

/** The actions an agent acting on mail may run at once. */
export const MAIL_RUN_AGENT_ALLOWABLE: ReadonlySet<string> = new Set([
  'record.create',
  'record.update',
])

/** The recipient props of an `email/send` step. */
const RECIPIENT_PROPS = ['to', 'cc', 'bcc', 'replyTo'] as const

/** A reference to the received message's data, however the template writes it. */
const READS_TRIGGER_DATA = /\btrigger\s*\.\s*data\b/

interface EmailTriggerLike {
  readonly type: string
  readonly to?: readonly string[]
  readonly agentAllow?: readonly string[]
  readonly attachments?: { readonly bucket: string }
}

interface EmailAppLike {
  readonly buckets?: ReadonlyArray<{ readonly name: string }>
  readonly actions?: readonly TemplateLike[]
  readonly automations?: ReadonlyArray<{
    readonly name: string
    readonly triggers: ReadonlyArray<EmailTriggerLike>
    readonly actions?: ReadonlyArray<unknown>
  }>
}

/** Every string a prop value holds, nested lists and objects included. */
const stringsOf = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsOf)
  if (typeof value === 'object' && value !== null) return Object.values(value).flatMap(stringsOf)
  return []
}

/** An action template as the check reads it: its name, its step, its variable defaults. */
interface TemplateLike {
  readonly name: string
  readonly action: unknown
  readonly variables?: Readonly<Record<string, unknown>>
}

/** How deep a template referencing another template is followed. */
const MAX_TEMPLATE_DEPTH = 8

/** `value` with each known `$name` replaced by its variable, as a `$ref` call expands it. */
const withVariables = (value: unknown, vars: Readonly<Record<string, unknown>>): unknown => {
  if (typeof value === 'string') {
    return value.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (match, name: string) =>
      Object.hasOwn(vars, name) ? String(vars[name] ?? '') : match
    )
  }
  if (Array.isArray(value)) return value.map((item) => withVariables(item, vars))
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, withVariables(child, vars)])
  )
}

/**
 * The steps one step stands for: itself, or, for a `$ref` call, the template's
 * steps written inline after its `$vars` replace their placeholders, named by
 * the call site. A template referencing another is followed the same way.
 */
const stepsOf = (
  step: StepAction,
  templates: readonly TemplateLike[],
  depth: number
): readonly StepAction[] => {
  const ref = (step as { readonly $ref?: unknown }).$ref
  if (typeof ref !== 'string') return [step]
  const template = templates.find((candidate) => candidate.name === ref)
  if (template === undefined || depth >= MAX_TEMPLATE_DEPTH) return []
  const vars = {
    ...template.variables,
    ...((step as { readonly $vars?: Readonly<Record<string, unknown>> }).$vars ?? {}),
  }
  const inline = { ...(withVariables(template.action, vars) as object), name: step.name }
  return flattenActions([inline as StepAction]).flatMap((nested) =>
    stepsOf({ ...nested, name: step.name } as StepAction, templates, depth + 1)
  )
}

/** The first `email/send` step whose recipients read the received message, by name. */
const stepSendingToMessage = (
  actions: ReadonlyArray<unknown>,
  templates: readonly TemplateLike[]
): string | undefined =>
  flattenActions(actions as ReadonlyArray<StepAction>)
    .flatMap((step) => stepsOf(step, templates, 0))
    .filter((step) => step.type === 'email' && step.operator === 'send')
    .find((step) => {
      const props = (step as { readonly props?: Readonly<Record<string, unknown>> }).props ?? {}
      return RECIPIENT_PROPS.flatMap((key) => stringsOf(props[key])).some((text) =>
        READS_TRIGGER_DATA.test(text)
      )
    })
    ?.name?.toString()

/** Why one email trigger of `automation` is refused, or `undefined`. */
const triggerRefusal = (
  automation: string,
  trigger: EmailTriggerLike,
  buckets: ReadonlySet<string>
): string | undefined => {
  const bucket = trigger.attachments?.bucket
  if (bucket !== undefined && !buckets.has(bucket)) {
    return `Automation '${automation}': its email trigger stores attachments in bucket '${bucket}', which the app does not declare.`
  }
  const action = (trigger.agentAllow ?? []).find((entry) => !MAIL_RUN_AGENT_ALLOWABLE.has(entry))
  if (action !== undefined) {
    return `Automation '${automation}': agentAllow may list record.create and record.update only: '${action}' writes outside the app or cannot be undone, so an agent acting on mail always waits for a person before it.`
  }
  const address = (trigger.to ?? []).find((entry) => !isValidEmail(entry))
  return address === undefined
    ? undefined
    : `Automation '${automation}': its email trigger lists '${address}' in to, which is not an email address.`
}

/** The first email-trigger refusal of the app, or `true`. */
export const validateEmailTriggers = (app: EmailAppLike): true | string => {
  const buckets = new Set((app.buckets ?? []).map((bucket) => bucket.name))
  const found = (app.automations ?? [])
    .filter((automation) => automation.triggers.some((trigger) => trigger.type === 'email'))
    .map((automation) => {
      const refusal = automation.triggers
        .filter((trigger) => trigger.type === 'email')
        .map((trigger) => triggerRefusal(automation.name, trigger, buckets))
        .find((text) => text !== undefined)
      if (refusal !== undefined) return refusal
      const step = stepSendingToMessage(automation.actions ?? [], app.actions ?? [])
      return step === undefined
        ? undefined
        : `Automation '${automation.name}': step '${step}' sends to an address read from the received message. A message's addresses are written by its sender, so they could make the app send mail anywhere: write the recipients in the step.`
    })
    .find((text) => text !== undefined)
  return found ?? true
}

/** The shortest relay token a start accepts. */
export const MIN_RELAY_TOKEN_LENGTH = 32

/** The variable an `$env.NAME` reference reads, or `undefined` for any other text. */
const envVariableOf = (reference: unknown): string | undefined => {
  if (typeof reference !== 'string') return undefined
  const match = /^\$env\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(reference.trim())
  return match?.[1]
}

/**
 * The first email trigger whose relay token, as the environment sets it, is
 * shorter than {@link MIN_RELAY_TOKEN_LENGTH} characters, refused at start
 * with its automation and its variable (never the value). An unset variable
 * is not refused here: the relay answers every request 404 until it is set.
 */
export const shortRelayTokenRefusal = (
  app: EmailAppLike,
  env: Readonly<Record<string, string | undefined>>
): string | undefined =>
  (app.automations ?? [])
    .flatMap((automation) =>
      automation.triggers
        .filter((trigger) => trigger.type === 'email')
        .map((trigger) => {
          const { source } = trigger as { readonly source?: { readonly token?: unknown } }
          const variable = envVariableOf(source?.token)
          const value = variable === undefined ? undefined : env[variable]
          return value === undefined || value === '' || value.length >= MIN_RELAY_TOKEN_LENGTH
            ? undefined
            : `Automation '${automation.name}': the relay token in ${variable ?? ''} is shorter than ${String(MIN_RELAY_TOKEN_LENGTH)} characters. Use a long random value.`
        })
    )
    .find((text) => text !== undefined)
