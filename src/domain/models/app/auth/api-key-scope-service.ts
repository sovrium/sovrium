/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Option, Schema } from 'effect'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import {
  apiKeyScopeAnswerSchema,
  apiKeyScopeSchema,
  apiKeySurfaces,
  requestedKeyScopeSchema,
  type ApiKeyScope,
  type ApiKeyScopeAnswer,
} from '@/domain/models/api/auth/api-keys'

/**
 * The scope of a key minted without one, and of every key minted before scopes
 * existed: its owner's whole role, on every surface.
 */
export const FULL_API_KEY_SCOPE: ApiKeyScopeAnswer = {
  access: 'full',
  surfaces: [...apiKeySurfaces],
}

/**
 * The scope a stored value that cannot be read is held to: it reads nothing,
 * writes nothing and works nowhere. A key whose scope cannot be told fails
 * closed rather than open.
 */
const UNREADABLE_SCOPE: ApiKeyScopeAnswer = { access: 'read', surfaces: [] }

/**
 * Decode the `scope` a create request carries. `undefined` (no scope sent)
 * answers the full scope; a value the contract does not know answers
 * `undefined`, which the create route refuses with 400.
 */
export const decodeRequestedApiKeyScope = (
  requested: unknown
): { readonly ok: true; readonly scope: ApiKeyScopeAnswer } | { readonly ok: false } => {
  if (requested === undefined) return { ok: true, scope: FULL_API_KEY_SCOPE }
  const decoded = decodeSafe(apiKeyScopeSchema)(requested)
  return decoded.success ? { ok: true, scope: withDefaults(decoded.data) } : { ok: false }
}

const isAbsent = (value: unknown): boolean => value === undefined || value === null

/**
 * Decode the `key_scope` a program asks for a sign-in with, which names no
 * organisation: the person chooses it. `undefined` when it asks for none.
 */
export const decodeRequestedKeyScope = (
  requested: unknown
):
  { readonly ok: true; readonly scope: ApiKeyScopeAnswer | undefined } | { readonly ok: false } => {
  if (isAbsent(requested)) return { ok: true, scope: undefined }
  const decoded = decodeSafe(requestedKeyScopeSchema)(requested)
  return decoded.success ? { ok: true, scope: withDefaults(decoded.data) } : { ok: false }
}

/** The limits a scope carries: its organisation, its records, its automations; absent when it has none. */
const limitsOf = (
  scope: ApiKeyScope
): Pick<ApiKeyScopeAnswer, 'organization' | 'records' | 'automations'> => ({
  ...(scope.organization === undefined ? {} : { organization: scope.organization }),
  ...(scope.records === undefined ? {} : { records: scope.records }),
  ...(scope.automations === undefined ? {} : { automations: scope.automations }),
})

/** A requested scope with its access and surfaces written out, and the limits it asked for. */
const withDefaults = (scope: ApiKeyScope): ApiKeyScopeAnswer => ({
  access: scope.access ?? FULL_API_KEY_SCOPE.access,
  surfaces: scope.surfaces ?? FULL_API_KEY_SCOPE.surfaces,
  ...limitsOf(scope),
})

/** The text a scope is stored as, beside the key's permissions: every limit it carries included. */
export const encodeStoredApiKeyScope = (scope: ApiKeyScopeAnswer): string =>
  JSON.stringify({ access: scope.access, surfaces: scope.surfaces, ...limitsOf(scope) })

/**
 * The scope a stored value holds. No value (a key minted before scopes) is the
 * full scope; a value that does not read as a scope works nowhere.
 */
export const parseStoredApiKeyScope = (stored: unknown): ApiKeyScopeAnswer => {
  if (stored === null || stored === undefined || stored === '') return FULL_API_KEY_SCOPE
  if (typeof stored !== 'string') return UNREADABLE_SCOPE
  const parsed = Option.liftThrowable((text: string): unknown => JSON.parse(text))(stored)
  if (Option.isNone(parsed)) return UNREADABLE_SCOPE
  return Option.getOrElse(
    Schema.decodeUnknownOption(apiKeyScopeAnswerSchema)(parsed.value),
    () => UNREADABLE_SCOPE
  )
}

/** Whether a key of `scope` authenticates on `surface`. */
export const scopeAdmitsSurface = (
  scope: ApiKeyScopeAnswer,
  surface: ApiKeyScopeAnswer['surfaces'][number]
): boolean => scope.surfaces.includes(surface)

/** The methods that change nothing, by HTTP's own definition. */
const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * The requests made with an unsafe method that only read: a batch of page
 * reads, and a search of the knowledge base. Anything else sent with an unsafe
 * method is a change and is refused to a read key, so a route added later is
 * closed to it until it is named here.
 */
const READ_BY_POST_PATHS: ReadonlySet<string> = new Set(['/api/reads', '/api/ai/rag/search'])

/**
 * The addresses that start a run whatever the method, a `GET` included: an
 * automation's webhook (`/api/automations/<name>/webhook`) and a function
 * endpoint (`/fn/<path>`). A run can change anything its automation does, so
 * neither is ever a read.
 */
const RUNS_ON_ANY_METHOD: ReadonlyArray<RegExp> = [
  /^\/api\/automations\/[^/]+\/webhook\/*$/,
  /^\/fn(?:\/|$)/,
]

/**
 * Whether a request changes nothing: a safe method to an address that starts
 * no run, or a read sent by POST that is named above. A read key is refused
 * every other request, decided by what the request does rather than by which
 * route answers it.
 */
export const isReadOnlyRequest = (method: string, path: string): boolean => {
  if (RUNS_ON_ANY_METHOD.some((runs) => runs.test(path))) return false
  const verb = method.toUpperCase()
  if (SAFE_METHODS.has(verb)) return true
  return verb === 'POST' && READ_BY_POST_PATHS.has(path.replace(/\/+$/, ''))
}

/**
 * Whether an API key opened `session`, whatever it may do: the key's scope rides
 * on the session it stands for, and on no other. THE one test of it.
 */
export const isKeySession = (session: { readonly apiKeyScope?: unknown } | undefined): boolean =>
  session?.apiKeyScope !== undefined

/**
 * Whether a session works on `surface`: a session no key opened works
 * everywhere, a key's session only on the surfaces its scope lists. Every
 * reader of a keyed session asks this, so a key outside its surfaces is
 * answered as no session at all.
 */
export const sessionAdmitsSurface = (
  session: { readonly apiKeyScope?: ApiKeyScopeAnswer } | undefined,
  surface: ApiKeyScopeAnswer['surfaces'][number]
): boolean => session?.apiKeyScope === undefined || scopeAdmitsSurface(session.apiKeyScope, surface)
