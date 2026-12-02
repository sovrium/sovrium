/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { flattenActions } from '../step-read-service'

/**
 * The rules of a function endpoint: a webhook trigger declaring `path`, served
 * at `/fn/<path>` and nowhere else. They need the whole app (a path is unique
 * across automations, a page may not sit under `/fn`), so they run as one of
 * the app's checks rather than on the trigger alone.
 */

interface FunctionTriggerLike {
  readonly type: string
  readonly path?: string
  readonly auth?: { readonly type?: string }
  readonly cors?: { readonly origins: ReadonlyArray<string> }
  readonly respondImmediately?: boolean
  readonly protocol?: string
  readonly verification?: unknown
  readonly response?: { readonly headers?: Readonly<Record<string, string>> }
}

interface FunctionAppLike {
  readonly automations?: ReadonlyArray<{
    readonly name: string
    readonly triggers: ReadonlyArray<FunctionTriggerLike>
    readonly actions?: ReadonlyArray<object>
  }>
  readonly pages?: ReadonlyArray<{ readonly path?: unknown }>
}

/** Where every function endpoint is served. */
export const FUNCTION_ENDPOINT_PREFIX = '/fn'

/**
 * The answer headers the engine sets itself on a function endpoint, lower-cased.
 * A name ending in `-` is a prefix: every `Access-Control-*` header is the
 * engine's, since it alone decides which origins may read the answer.
 */
const ENGINE_OWNED_HEADERS: readonly string[] = [
  'set-cookie',
  'access-control-',
  'strict-transport-security',
  'content-security-policy',
  'x-frame-options',
  'x-content-type-options',
  'cross-origin-resource-policy',
  'cross-origin-opener-policy',
  'cross-origin-embedder-policy',
]

/** Whether the engine owns the answer header `name`. */
export const isEngineOwnedHeader = (name: string): boolean => {
  const lower = name.toLowerCase()
  return ENGINE_OWNED_HEADERS.some((owned) =>
    owned.endsWith('-') ? lower.startsWith(owned) : lower === owned
  )
}

/** The characters of a header name (RFC 9110 `token`): no space, no colon, nothing else. */
const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

/** Whether `name` can travel as the name of one header line. */
export const isValidHeaderName = (name: string): boolean => HEADER_NAME.test(name)

/** The trigger keys a function endpoint refuses: it answers its caller, synchronously. */
const REFUSED_COMPANIONS = ['respondImmediately', 'protocol', 'verification'] as const

interface Entry {
  readonly automation: string
  readonly trigger: FunctionTriggerLike
  readonly actions: ReadonlyArray<object>
}

const webhookEntriesOf = (app: FunctionAppLike): readonly Entry[] =>
  (app.automations ?? []).flatMap((automation) =>
    automation.triggers
      .filter((trigger) => trigger.type === 'webhook')
      .map((trigger) => ({
        automation: automation.name,
        trigger,
        actions: automation.actions ?? [],
      }))
  )

/** `public` admits anyone, so it is written on purpose and only where a path serves it. */
const publicWithoutPath = (entry: Entry): string | undefined =>
  entry.trigger.auth?.type === 'public' && entry.trigger.path === undefined
    ? `Automation '${entry.automation}': auth type 'public' is accepted only beside a path, on a function endpoint`
    : undefined

/** CORS opens a function endpoint to browsers; a webhook without a path has none to open. */
const corsWithoutPath = (entry: Entry): string | undefined =>
  entry.trigger.cors !== undefined && entry.trigger.path === undefined
    ? `Automation '${entry.automation}': cors applies only to a function endpoint, a webhook declaring a path`
    : undefined

const missingAuth = (entry: Entry, path: string): string | undefined =>
  entry.trigger.auth === undefined
    ? `Automation '${entry.automation}': the function endpoint at /fn/${path} must declare auth; write auth: { type: public } to open it to any caller`
    : undefined

const refusedCompanion = (entry: Entry): string | undefined => {
  const found = REFUSED_COMPANIONS.find((key) => entry.trigger[key] !== undefined)
  return found === undefined
    ? undefined
    : `Automation '${entry.automation}': ${found} is refused beside path, since a function endpoint answers its caller`
}

const wildcardWithoutPublic = (entry: Entry): string | undefined =>
  entry.trigger.cors?.origins.includes('*') === true && entry.trigger.auth?.type !== 'public'
    ? `Automation '${entry.automation}': the cors origin '*' is accepted only with auth type 'public', since a credential would then reach any site`
    : undefined

/** The headers an answer of `entry` declares: its trigger's `response` and every `webhook/response` step. */
const declaredAnswerHeaders = (entry: Entry): readonly string[] => {
  const stepHeaders = flattenActions(entry.actions).flatMap((step) => {
    const { type, operator, props } = step as {
      readonly type?: unknown
      readonly operator?: unknown
      readonly props?: { readonly headers?: unknown }
    }
    if (type !== 'webhook' || operator !== 'response') return []
    const headers = props?.headers
    return typeof headers === 'object' && headers !== null ? Object.keys(headers) : []
  })
  return [...Object.keys(entry.trigger.response?.headers ?? {}), ...stepHeaders]
}

const engineOwnedHeader = (entry: Entry): string | undefined => {
  const header = declaredAnswerHeaders(entry).find(isEngineOwnedHeader)
  return header === undefined
    ? undefined
    : `Automation '${entry.automation}': the answer of a function endpoint may not set the header '${header}', which the engine sets itself`
}

const invalidHeaderName = (entry: Entry): string | undefined => {
  const header = declaredAnswerHeaders(entry).find((name) => !isValidHeaderName(name))
  return header === undefined
    ? undefined
    : `Automation '${entry.automation}': the answer header '${header}' is not a valid header name; a header name holds letters, digits and the characters !#$%&'*+-.^_\`|~, with no space or colon`
}

/** The first refusal of one function endpoint's own rules. */
const functionEntryRefusal = (entry: Entry, path: string): string | undefined =>
  missingAuth(entry, path) ??
  refusedCompanion(entry) ??
  wildcardWithoutPublic(entry) ??
  invalidHeaderName(entry) ??
  engineOwnedHeader(entry)

/** Two automations serving one path: the second one named, with the path. */
const duplicatePath = (entries: readonly Entry[]): string | undefined => {
  const withPath = entries.filter((entry) => entry.trigger.path !== undefined)
  const duplicate = withPath.find((entry, index) =>
    withPath.slice(0, index).some((earlier) => earlier.trigger.path === entry.trigger.path)
  )
  if (duplicate === undefined) return undefined
  const first = withPath.find((entry) => entry.trigger.path === duplicate.trigger.path)!
  return `Automations '${first.automation}' and '${duplicate.automation}' both declare the function endpoint path '${String(duplicate.trigger.path)}'; one automation serves each path`
}

/** The paths a page is served at: one, or one per language. */
const pagePathsOf = (path: unknown): readonly string[] => {
  if (typeof path === 'string') return [path]
  if (typeof path !== 'object' || path === null) return []
  return Object.values(path).filter((value): value is string => typeof value === 'string')
}

const isUnderFunctions = (path: string): boolean =>
  path === FUNCTION_ENDPOINT_PREFIX || path.startsWith(`${FUNCTION_ENDPOINT_PREFIX}/`)

/** A page at `/fn` or under it, beside a function endpoint, would never be reached. */
const pageUnderFunctions = (app: FunctionAppLike): string | undefined => {
  const path = (app.pages ?? []).flatMap((page) => pagePathsOf(page.path)).find(isUnderFunctions)
  return path === undefined
    ? undefined
    : `Page '${path}' sits under /fn, where the app's function endpoints are served; give the page another path`
}

/** Whether any automation of `app` declares a function endpoint. */
export const declaresFunctionEndpoint = (app: FunctionAppLike): boolean =>
  webhookEntriesOf(app).some((entry) => entry.trigger.path !== undefined)

/**
 * The browser origins each function endpoint declares, keyed by the request
 * path it is served at (`/fn/<path>`). What the cross-site guard trusts on that
 * path beside the app's own origins.
 */
export const functionEndpointOrigins = (
  app: FunctionAppLike
): ReadonlyMap<string, readonly string[]> =>
  new Map(
    webhookEntriesOf(app).flatMap((entry) =>
      entry.trigger.path === undefined
        ? []
        : [
            [
              `${FUNCTION_ENDPOINT_PREFIX}/${entry.trigger.path}`,
              entry.trigger.cors?.origins ?? [],
            ] as const,
          ]
    )
  )

/**
 * Every rule of function endpoints, in the order they are reported: `public`
 * and `cors` only beside a path; then, per function endpoint, a written `auth`,
 * none of the refused companions, `*` only with `public` and no header the
 * engine owns; then one automation per path and no page under `/fn`. Returns
 * the first message, or `true`. Pure.
 */
export const validateFunctionEndpoints = (app: FunctionAppLike): true | string => {
  const entries = webhookEntriesOf(app)
  const refusal =
    entries.map((entry) => publicWithoutPath(entry) ?? corsWithoutPath(entry)).find(Boolean) ??
    entries
      .map((entry) =>
        entry.trigger.path === undefined
          ? undefined
          : functionEntryRefusal(entry, entry.trigger.path)
      )
      .find(Boolean) ??
    duplicatePath(entries) ??
    (declaresFunctionEndpoint(app) ? pageUnderFunctions(app) : undefined)
  return refusal ?? true
}
