/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { mapStringsDeep } from '@/domain/kernel/config-parsing/map-strings-deep'
import { hydratedFieldIdOf } from './hydrated-field-reference'
import type { PresentedKeyFacts } from '@/application/ports/services/presented-key'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'
import type { RunChainRoot } from '@/domain/models/app/automations/run-chain-root-service'
import type { FolderTriggerFile } from '@/domain/models/app/automations/trigger/folder-trigger-service'

/**
 * Trigger data accessible to a running automation through `{{trigger.data.X}}`
 * template references.
 *
 * For webhook triggers, `body` carries the parsed request body and
 * `headers`/`query` carry the inbound HTTP context. The shape mirrors the
 * convention established by spec 1's environment-variables tests and the
 * existing template-helpers spec (`{{trigger.data.body.name}}`).
 */
export interface TriggerData {
  readonly body?: unknown
  readonly headers?: Readonly<Record<string, unknown>>
  readonly query?: Readonly<Record<string, unknown>>
  /**
   * HTTP method of the request that fired the webhook trigger. Surfaced for
   * `{{trigger.data.method}}` templating in webhook handlers.
   */
  readonly method?: string
  /**
   * Request path including query string. Surfaced for `{{trigger.data.path}}`
   * templating so handlers can log or branch on the original URL.
   */
  readonly path?: string
  /**
   * The client address of the request, read as every limit reads it: the
   * address a declared proxy vouched for, else the connection's own. Useful
   * for audit-log fields and per-address routing inside the automation.
   */
  readonly ip?: string
  /** Optional input payload (used by manual / automation-call triggers). */
  readonly input?: unknown
  /**
   * Name of the automation that invoked this one via an `automation:call`
   * action. Surfaces at `{{trigger.caller}}`. Undefined for non-called runs.
   */
  readonly caller?: string
  /**
   * Current call-stack depth (1 for the first `automation:call` hop).
   * Surfaces at `{{trigger.depth}}`. Undefined for non-called runs.
   */
  readonly depth?: number
  /**
   * The run at the root of a called run's chain (`run-chain-root-service.ts`):
   * recorded with the data so a resume keeps it, read by the steps judged on
   * who started the work, never by a template.
   */
  readonly chainRoot?: RunChainRoot
  /**
   * Trigger kind discriminator used by system-triggered runs (cron) so handler
   * templates can distinguish a scheduled fire from an HTTP-driven one via
   * `{{trigger.data.type}}`. Webhook/manual triggers leave this undefined —
   * their kind is implicit from the route they entered through.
   */
  readonly type?: string
  /**
   * ISO-8601 timestamp at which the cron scheduler observed the fire and
   * synthesised this envelope. Surfaced for `{{trigger.data.firedAt}}` and
   * persisted to `system.automation_runs.trigger_data` so operators can audit
   * scheduled runs after the fact.
   */
  readonly firedAt?: string
  /**
   * Marks a cron-triggered run that was invoked ON DEMAND ("run now") through
   * the trigger endpoint rather than by the background scheduler. Surfaces at
   * `{{trigger.data.invokedOnDemand}}` so handler templates / audit logs can
   * distinguish an operator-initiated run from a scheduled fire.
   */
  readonly invokedOnDemand?: boolean
  /**
   * The file a `folder` trigger started the run for, at
   * `{{trigger.data.file.<field>}}`: its folder, path, name, extension, size
   * and modification time. Run data a stranger may name ([internal ref] D6).
   */
  readonly file?: FolderTriggerFile
  /**
   * Single record payload emitted by record-event triggers (create / update
   * / delete). Surfaces as `{{trigger.data.record.<field>}}` so action props
   * can reference the row that fired the trigger — most commonly its `id`,
   * to update the same row back through a `record/update` action.
   */
  readonly record?: Readonly<Record<string, unknown>>
  /**
   * Pre-mutation snapshot of the row, populated only for `update` events.
   * Lets templates compare new vs old values via
   * `{{trigger.data.previousRecord.<field>}}`. Undefined for create/delete.
   */
  readonly previousRecord?: Readonly<Record<string, unknown>>
  /**
   * Plural form used by batch operations (`{{trigger.data.records}}`).
   * Currently asserted by the batch-create/update/upsert/delete spec
   * fixtures; the field is reserved here so the substitution context
   * surfaces it without per-trigger ENVELOPE allowlist edits.
   */
  readonly records?: ReadonlyArray<Readonly<Record<string, unknown>>>
  /**
   * Comment payload emitted by the comment-posted trigger (Y-6). Surfaces at
   * `{{trigger.comment.X}}` (NOT `{{trigger.data.comment.X}}`) so spec
   * authors can read fields like `comment.parentCommentId`,
   * `comment.author.email`, and `comment.body` directly.
   */
  readonly comment?: Readonly<Record<string, unknown>>
  /**
   * Distinct user IDs of every prior comment author on the same record,
   * EXCLUDING the comment that just fired the trigger. Surfaces at
   * `{{trigger.threadParticipants}}`. Used by notification automations to
   * fan out to thread members without notifying the new author back.
   */
  readonly threadParticipants?: readonly string[]
  /**
   * User IDs mentioned via `@<name>` markup in the comment body. The
   * caller passes the already-resolved IDs (the engine does not re-parse
   * the body string). Surfaces at `{{trigger.mentions}}`.
   */
  readonly mentions?: readonly string[]
  /**
   * EMAIL ADDRESSES of the mentioned users, in mention order and excluding
   * the comment's own author. Surfaces at `{{trigger.mentionedEmails}}`.
   *
   * A sibling of `mentions` rather than a change to it: `mentions` is the
   * documented `UUID[]` payload and stays that way, but an id list is not a
   * usable `email.send` `to`. This is the same split [internal ref] made for
   * `threadParticipants`.
   */
  readonly mentionedEmails?: readonly string[]
  /**
   * User payload emitted by the auth-event trigger (AU-03 — sign-up /
   * sign-in / sign-out / password-reset / email-verified). Surfaces at
   * `{{trigger.data.user.<field>}}` so action props can reference fields
   * like `user.email` and `user.id` (the values the better-auth
   * `user.create.after` hook receives). The optional `event` sibling key
   * mirrors record-event's `event` so action templates can branch on which
   * auth lifecycle fired (`{{trigger.data.event}}`).
   */
  readonly user?: Readonly<Record<string, unknown>>
  /**
   * Auth-event discriminator for `{{trigger.data.event}}`. Populated only
   * by auth triggers — record triggers re-use the same key already through
   * the dynamic envelope pass-through in `buildAutomationContext`.
   */
  readonly event?: string
  /**
   * The person the run acts for — a webhook's credentialed caller, a records
   * write's maker, a signed-in form submitter — as `{ id, role, email, name }`.
   * Surfaces at `{{trigger.user.<field>}}`, a TOP-LEVEL key, never under
   * `trigger.data`, so a body or a submitted value cannot shadow it.
   */
  readonly requester?: TriggerRequester
  /**
   * The sender of a telemetry protocol request (`auth: { type: projectKey }`):
   * the matched row reduced to its `id` and, when declared, its `projectField`
   * value — never its key. Surfaces at `{{trigger.project.<field>}}`, a
   * TOP-LEVEL key, never under `trigger.data`, so a payload cannot shadow it.
   */
  readonly project?: Readonly<Record<string, unknown>>
  /** The API key it was started with, at `{{trigger.key.<field>}}`: the credential's, never a payload's. */
  readonly key?: Pick<PresentedKeyFacts, 'id' | 'name' | 'scope'>
  /** The customer organisation its start belongs to, at `{{trigger.organization}}`: never a payload's. */
  readonly inOrganization?: string
  /** Who started, by hand, the run of no organisation this one retries (`firstStarterOf`): read by no step. */
  readonly firstStartedBy?: string
  /** Whether it was started as staff, kept where the app asks them for a passkey: read by no step. */
  readonly startedAsStaff?: true
  /** Whether the operator's own start began it (a schedule, a webhook's secret): read by no step. */
  readonly startedByOperator?: true
  /**
   * The trigger entry that started the run, as `{{trigger.type}}` and
   * `{{trigger.name}}`: set by the run loop on the data its steps read, never on
   * the data a run records, so a replay or a resume takes it from the run's own
   * recorded trigger name.
   */
  readonly startedBy?: RunTriggerEntry
}

/** The type and the name of the trigger entry that started a run. */
export interface RunTriggerEntry {
  readonly type: string
  readonly name: string
}

/**
 * The person a run acts for, as `{{trigger.user}}`: a signed-in form
 * submitter, the maker of a records write, a credentialed webhook caller.
 * `email` and `name` are completed from the account before the run starts
 * (`requester-identity.ts`); the system has neither, and reads them empty.
 */
export interface TriggerRequester {
  readonly id: string
  readonly role: string
  readonly email?: string
  readonly name?: string
  /** The language the person saved, as its declared locale; absent when she saved none. */
  readonly language?: string
}

/**
 * Walk a dotted path (`a.b.c`) through a context object, returning the value
 * at that path — or `undefined` on any miss (a missing key, or a non-object
 * encountered before the path is exhausted).
 *
 * Shared single source of truth for dotted-path lookup across the automation
 * template resolvers: used by `resolveTriggerInString` and
 * `resolveRunContextValue` here.
 */
export const lookupPath = (context: Readonly<Record<string, unknown>>, path: string): unknown =>
  path.split('.').reduce<unknown>((acc, segment) => {
    if (acc === undefined || acc === null || typeof acc !== 'object') return undefined
    // Own keys only, as the engine reads them: an inherited member (`toString`,
    // `constructor`, `__proto__`) is not a value of the context, and returning
    // one would hand a function or `Object.prototype` to a write.
    return Object.hasOwn(acc, segment) ? (acc as Record<string, unknown>)[segment] : undefined
  }, context)

/**
 * Resolve template references in a single string against the automation
 * context.
 *
 * Substitution is owned entirely by the template engine (the
 * {@link TemplateRenderer} the run read from the `TemplateEngine` port): helper
 * calls (`{{uppercase trigger.data.body.x}}`, `{{add a b}}`) and bare path
 * lookups (`{{trigger.data.body.foo}}`) alike. Unknown paths render as the
 * empty string, which is the contract the webhook/trigger specs depend on.
 */
export const resolveTriggerInString = (
  input: string,
  context: Readonly<Record<string, unknown>>,
  templates: TemplateRenderer
): string => {
  // Fast path: no `{{...}}` at all → return as-is. Avoids paying the
  // compile/regex cost on the (overwhelmingly common) literal-string case.
  if (!input.includes('{{')) return input
  return templates.render(input, context)
}

/**
 * Whether a whole-string `{{name}}` is a helper call (`{{now}}`, `{{today}}`)
 * rather than a path. Unknown paths are NOT helpers: they still resolve to
 * `undefined` where a caller looks the path up.
 */
export const isTemplateHelperName = (name: string, templates: TemplateRenderer): boolean =>
  templates.isHelper(name)

/**
 * Recursively walk a value and resolve `{{path.to.value}}` references in
 * any string leaves. The structural traversal is owned by `mapStringsDeep`,
 * which `resolveEnvInValue` also uses — the two passes compose cleanly.
 */
export const resolveTriggerInValue = (
  value: unknown,
  context: Readonly<Record<string, unknown>>,
  templates: TemplateRenderer
): unknown => mapStringsDeep(value, (s) => resolveTriggerInString(s, context, templates))

/** Matches a string that is *exactly* one `{{ path.to.value }}` template
 *  (no surrounding text) — those unwrap to the raw value at that path,
 *  preserving arrays/objects. */
const SIMPLE_PATH = /^\{\{\s*([\w.]+)\s*\}\}$/

/**
 * Resolve a prop value against the run context, recursively, keeping the type
 * of what a whole template names (a step inside a loop or a path, and an
 * object request body anywhere):
 *  - whole-string `{{path}}` → raw value at that path (arrays/objects survive),
 *    except a hydrated relationship or user field, which is its id
 *  - interpolated string (`"order-{{trigger.data.id}}"`) → string substitution
 *  - array / object → recurse into each element / value
 *  - scalar non-string (numbers like `count: 2`) → returned verbatim
 */
export const resolveRunContextValue = (
  value: unknown,
  context: Readonly<Record<string, unknown>>,
  templates: TemplateRenderer
): unknown => {
  if (typeof value === 'string') {
    const whole = SIMPLE_PATH.exec(value.trim())
    if (whole === null) return resolveTriggerInString(value, context, templates)
    const name = whole[1] as string
    const found = lookupPath(context, name)
    // A trigger's relationship or user field, referenced whole, is its id, as
    // it is at the top level of a run (see `./hydrated-field-reference`).
    const hydratedId = hydratedFieldIdOf(found)
    if (hydratedId !== undefined) return hydratedId
    // A helper (`{{now}}`) is rendered, as it is at the top level of a run. Only
    // a helper: an unknown path stays `undefined` rather than rendering to ''.
    return found === undefined && isTemplateHelperName(name, templates)
      ? resolveTriggerInString(value, context, templates)
      : found
  }
  if (Array.isArray(value)) return value.map((v) => resolveRunContextValue(v, context, templates))
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        resolveRunContextValue(v, context, templates),
      ])
    )
  }
  return value
}

/** Keys read only at `trigger.<key>`, or by no step at all, never under `trigger.data`. */
const LIFTED_ONLY_KEYS: ReadonlySet<string> = new Set([
  'requester',
  'startedBy',
  'project',
  'chainRoot',
  'key',
  'inOrganization',
  'firstStartedBy',
  'startedAsStaff',
  'startedByOperator',
])

/**
 * Build the substitution context an action sees during a run.
 *
 * For webhook triggers, `triggerData.body` is the parsed request body and
 * its scalar fields are flattened into `trigger.data.X` so
 * `{{trigger.data.userId}}` resolves the same way as
 * `context.trigger.data.userId` inside a code action's sandbox
 * (`buildCodeTriggerView`). All other keys on `triggerData` (the HTTP
 * envelope keys `headers`/`query`/`method`/… for webhook, `record` /
 * `previousRecord` for record-event triggers, `firedAt` for cron, etc.)
 * are passed through verbatim so `{{trigger.data.record.id}}`,
 * `{{trigger.data.headers.x}}`, etc. all resolve. Flattened body fields
 * win on key collision (consistent with `context.trigger.data.X` in the
 * code sandbox).
 *
 * The pass-through is dynamic (uses `Object.keys(triggerData)`) rather
 * than a hardcoded allowlist, so a new trigger type is read without
 * touching this builder.
 */
export const buildAutomationContext = (
  triggerData: TriggerData
): Readonly<Record<string, unknown>> => {
  const td = triggerData as Readonly<Record<string, unknown>>
  const { body } = td
  const fromBody: Readonly<Record<string, unknown>> =
    body !== undefined && body !== null && typeof body === 'object'
      ? { ...(body as Record<string, unknown>) }
      : {}
  // Pass through every key on triggerData, `body` too (`{{trigger.data.body.X}}`):
  // only its flattened scalar children would otherwise duplicate. A telemetry
  // protocol run (the only one carrying `project`) is normalised by definition:
  // its decoded item IS `trigger.data`, so it gets no raw `body` copy.
  const keptKeys =
    td['project'] === undefined ? Object.keys(td) : Object.keys(td).filter((key) => key !== 'body')
  const envelopeAdditions = Object.fromEntries(
    keptKeys
      .filter((key) => !LIFTED_ONLY_KEYS.has(key) && td[key] !== undefined && !(key in fromBody))
      .map((key) => [key, td[key]] as const)
  )
  // Top-level keys exposed at `trigger.X` (in addition to `trigger.data.X`),
  // the comment-posted trigger's first. An explicit allowlist, so that
  // `{{trigger.data.X}}` stays the canonical path for the other families.
  // An automation call reads `input`, `caller` and `depth` here too.
  const TOPLEVEL_KEYS = [
    'comment',
    'record',
    'threadParticipants',
    'mentions',
    'mentionedEmails',
    'input',
    'caller',
    'depth',
    'project',
    // The signature trigger's `{{trigger.signature.X}}`: request id, event, status, signer, reason.
    'signature',
  ] as const
  const triggerTopLevel = Object.fromEntries(
    TOPLEVEL_KEYS.filter((key) => td[key] !== undefined).map((key) => [key, td[key]] as const)
  )
  const { startedBy, inOrganization } = triggerData
  return {
    trigger: {
      data: { ...fromBody, ...envelopeAdditions },
      ...triggerTopLevel,
      // The entry that started the run. Written after the lifted keys: no
      // payload names the trigger.
      ...(startedBy === undefined ? {} : { type: startedBy.type, name: startedBy.name }),
      // The caller identity is read from the request's credential, never the body.
      ...(triggerData.requester === undefined ? {} : { user: triggerData.requester }),
      ...(triggerData.key === undefined ? {} : { key: triggerData.key }),
      ...(inOrganization === undefined ? {} : { organization: inOrganization }),
    },
  }
}
