/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The builder's AI: exactly the provider the person chose, checked before any
 * business word is sent to it, and its failures said in the person's words.
 *
 * A model on this computer (a local model, or a compatible server on a
 * loopback address, in `http` or `https`) is checked before anything is sent to it: on macOS and
 * Linux the process listening on its port must be the person's own, asked of
 * the operating system first; only then does the builder ask a local model
 * its version. A server that does not answer is `provider-unreachable`; one
 * another user holds is `endpoint-untrusted`, and so is one on a system where
 * the builder cannot name who holds the port, with words naming no other user
 * since none was seen. A name or the wildcard on this computer in `http` is
 * called at the loopback address the person's own server holds, never by its
 * name; in `https` it is called by its name only when the person's own server
 * holds both loopback addresses. The builder never falls back to another provider.
 *
 * Also here: the services the agent runtime names for agent actions, which a
 * builder turn (no agent, no database) never calls. The manual and the approval
 * store are the engine's own; the others answer a defect if ever reached.
 */

import { Effect, Layer, Scope } from 'effect'
import { AiActivityLogRepository } from '@/application/ports/repositories/ai/ai-activity-log-repository'
import { ApprovalRepository } from '@/application/ports/repositories/ai/approval-repository'
import { AgentGuard } from '@/application/ports/services/agent-guard'
import { McpClient } from '@/application/ports/services/mcp-client'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import { resolveBaseUrl } from '@/domain/models/process-env/ai/ai-providers'
import { AgentApprovalStoreLive } from '@/infrastructure/ai/agents/agent-approval-store-live'
import {
  makeChosenProviderAiService,
  type ChosenProvider,
} from '@/infrastructure/ai/chosen-provider-ai-service'
import {
  isPortListening,
  listenerOwnersOf,
  localModelVersion,
  type ListenerOwner,
} from '@/infrastructure/ai/local-model-endpoint'
import { EmbeddedManualLive } from '@/infrastructure/assets/embedded-manual-live'
import type { AiProviderFailure } from '@/application/ports/services/ai-service'

/**
 * The AI service of a chosen provider, held open in its own scope until that
 * scope closes. A provider on this computer is called directly, never through
 * a proxy, decided at each call whatever `NO_PROXY` says.
 */
export const providerService = async (provider: ChosenProvider) => {
  const scope = await Effect.runPromise(Scope.make())
  const direct = localEndpointOf(provider) !== undefined
  const service = await Effect.runPromise(
    makeChosenProviderAiService(provider, direct).pipe(Scope.provide(scope))
  )
  return { service, scope }
}

/** The language the person reads. */
export type BuilderLocale = 'en' | 'fr'

/** An error frame's code and words. */
export interface BuilderErrorWords {
  readonly code:
    | 'no-provider'
    | 'provider-unreachable'
    | 'provider-refused-key'
    | 'model-missing'
    | 'endpoint-untrusted'
    | 'internal'
  readonly text: string
}

const WORDS: Readonly<Record<BuilderErrorWords['code'], Readonly<Record<BuilderLocale, string>>>> =
  {
    'no-provider': {
      en: 'Choose an AI first, in Settings, then send your message again.',
      fr: 'Choisis d’abord une IA, dans les Réglages, puis renvoie ton message.',
    },
    'provider-unreachable': {
      en: 'The AI is not answering. Check that it is running, then send your message again.',
      fr: 'L’IA ne répond pas. Vérifie qu’elle est lancée, puis renvoie ton message.',
    },
    'provider-refused-key': {
      en: 'The AI refused your key. Check it in Settings, then send your message again.',
      fr: 'L’IA a refusé ta clé. Vérifie-la dans les Réglages, puis renvoie ton message.',
    },
    'model-missing': {
      en: 'The chosen model is not installed. Choose another one in Settings.',
      fr: 'Le modèle choisi n’est pas installé. Choisis-en un autre dans les Réglages.',
    },
    'endpoint-untrusted': {
      en: 'The AI on this computer cannot be trusted: another user of this computer runs it. Nothing was sent.',
      fr: 'L’IA de cet ordinateur n’est pas sûre : un autre utilisateur de cet ordinateur la lance. Rien n’a été envoyé.',
    },
    internal: {
      en: 'Something went wrong on our side. Send your message again.',
      fr: 'Un problème est survenu de notre côté. Renvoie ton message.',
    },
  }

/** `endpoint-untrusted` where the owner of the port cannot be named on this system: no other user was seen. */
const OWNER_UNNAMED: Readonly<Record<BuilderLocale, string>> = {
  en: 'An AI on this computer cannot be used on this system yet, so nothing was sent. Choose another AI in Settings.',
  fr: 'Une IA sur cet ordinateur ne peut pas encore être utilisée sur ce système, donc rien n’a été envoyé. Choisis une autre IA dans les Réglages.',
}

/** `endpoint-untrusted` where a name in `https` may reach a loopback address the person's server does not hold. */
const NAME_UNVERIFIED: Readonly<Record<BuilderLocale, string>> = {
  en: 'Sovrium could not make sure this address reaches only your AI, so nothing was sent. In Settings, write 127.0.0.1 in its address instead of localhost.',
  fr: 'Sovrium n’a pas pu s’assurer que cette adresse ne mène qu’à ton IA, donc rien n’a été envoyé. Dans les Réglages, écris 127.0.0.1 dans son adresse à la place de localhost.',
}

const LOCAL_UNREACHABLE: Readonly<Record<BuilderLocale, string>> = {
  en: 'The AI on this computer (Ollama) is not answering. Start Ollama, then send your message again.',
  fr: 'L’IA de cet ordinateur (Ollama) ne répond pas. Lance Ollama, puis renvoie ton message.',
}

/**
 * The words of an error code, in the person's language. `ownerUnnamed` words
 * an `endpoint-untrusted` refused because the port's owner cannot be named here.
 */
export const errorWords = (
  code: BuilderErrorWords['code'],
  locale: BuilderLocale,
  provider?: ChosenProvider | undefined,
  ownerUnnamed = false
): BuilderErrorWords => ({
  code,
  text:
    code === 'provider-unreachable' && provider?.kind === 'ollama'
      ? LOCAL_UNREACHABLE[locale]
      : code === 'endpoint-untrusted' && ownerUnnamed
        ? OWNER_UNNAMED[locale]
        : WORDS[code][locale],
})

/** A model call's failure, said to the person. */
export const failureWords = (
  error: AiProviderFailure,
  locale: BuilderLocale,
  provider: ChosenProvider
): BuilderErrorWords => {
  if (error._tag === 'AiProviderError') {
    if (error.statusCode === 401 || error.statusCode === 403)
      return errorWords('provider-refused-key', locale, provider)
    if (error.statusCode === 404) return errorWords('model-missing', locale, provider)
    if (error.statusCode >= 500 && /request failed|timed out|connect/i.test(error.message))
      return errorWords('provider-unreachable', locale, provider)
    if (error.statusCode === 502) return errorWords('provider-unreachable', locale, provider)
  }
  if (error._tag === 'AiTimeoutError') return errorWords('provider-unreachable', locale, provider)
  if (error._tag === 'AiConfigError') return errorWords('provider-unreachable', locale, provider)
  return errorWords('internal', locale, provider)
}

/**
 * Why a model on this computer may not be used: `ownerUnnamed` when the
 * port's owner cannot be named on this system, `nameUnverified` when a name in
 * `https` may reach a loopback address the person's server does not hold.
 */
export interface EndpointRefusal {
  readonly kind: 'refused'
  readonly code: 'provider-unreachable' | 'endpoint-untrusted'
  readonly ownerUnnamed?: true
  readonly nameUnverified?: true
}

/** What answered a check of a model on this computer, and the address to call it at; or why not. */
export type EndpointCheck =
  | { readonly kind: 'ok'; readonly version: string | undefined; readonly baseUrl: string }
  | EndpointRefusal

/** The words of a refused check, in the person's language. */
export const refusalWords = (
  check: EndpointRefusal,
  locale: BuilderLocale,
  provider?: ChosenProvider | undefined
): BuilderErrorWords =>
  check.nameUnverified === true
    ? { code: check.code, text: NAME_UNVERIFIED[locale] }
    : errorWords(check.code, locale, provider, check.ownerUnnamed === true)

/** Where a name, or the wildcard, may be answered on this computer: both loopback addresses. */
const BOTH_LOOPBACKS = ['127.0.0.1', '::1'] as const

/** `::ffff:7f00:1` as the IPv4 address it maps (`127.0.0.1`); any other host as it is. */
const ipv4OfMapped = (host: string): string => {
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host)
  if (mapped === null) return host
  const [high, low] = [parseInt(mapped[1] ?? '0', 16), parseInt(mapped[2] ?? '0', 16)]
  return [Math.floor(high / 256), high % 256, Math.floor(low / 256), low % 256].join('.')
}

/**
 * Whether a host, as the URL parser spells it, has an empty label: two dots in
 * a row or a leading dot. One trailing dot is the only one allowed.
 */
const hasEmptyLabel = (hostname: string): boolean =>
  !hostname.startsWith('[') && hostname.replace(/\.$/, '').split('.').includes('')

/**
 * Why no call may be made at a provider's address: its host has an empty
 * label, or it does not parse. Such an address is refused in `http` and
 * `https` alike, on this computer or not, and nothing is sent to it.
 */
export const malformedAddressOf = (provider: ChosenProvider): EndpointRefusal | undefined => {
  const { baseUrl } = provider
  if (baseUrl === undefined) return undefined
  const url = parseUrl(baseUrl)
  if (url !== undefined && !hasEmptyLabel(url.hostname)) return undefined
  return { kind: 'refused', code: 'endpoint-untrusted', nameUnverified: true }
}

/** The loopback hosts a connection to `hostname` (as the URL parser spells it) reaches. */
const loopbackHostsOf = (hostname: string): readonly string[] | undefined => {
  if (hasEmptyLabel(hostname)) return undefined
  const literal = ipv4OfMapped(hostname.replace(/^\[|\]$/g, ''))
  if (literal === '0.0.0.0' || literal === '::') return BOTH_LOOPBACKS
  if (/^127\.\d+\.\d+\.\d+$/.test(literal) || literal === '::1') return [literal]
  const name = hostname.replace(/\.$/, '')
  return name === 'localhost' || name.endsWith('.localhost') ? BOTH_LOOPBACKS : undefined
}

/**
 * An address on this computer, whatever its scheme: its port (the one named,
 * or 443 for `https` and 80 for `http`) and the loopback hosts a connection to
 * it reaches, or nothing for an address that leaves this computer.
 */
export const loopbackAddressesOf = (
  baseUrl: string
): { readonly port: number; readonly hosts: readonly string[] } | undefined => {
  const url = parseUrl(baseUrl)
  if (url === undefined || (url.protocol !== 'http:' && url.protocol !== 'https:')) return undefined
  const hosts = loopbackHostsOf(url.hostname)
  if (hosts === undefined) return undefined
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port)
  return { port, hosts }
}

/** A provider on this computer: its address, and whether it is a local model server. */
export const localEndpointOf = (
  provider: ChosenProvider
): { readonly baseUrl: string; readonly localModel: boolean } | undefined => {
  if (provider.kind === 'ollama') return { baseUrl: provider.baseUrl, localModel: true }
  if (provider.kind === 'openai-compatible' && provider.baseUrl !== undefined)
    return loopbackAddressesOf(provider.baseUrl) === undefined
      ? undefined
      : { baseUrl: provider.baseUrl, localModel: false }
  return undefined
}

/** Where the builder sends a call to an address on this computer, or why it sends nothing. */
export type CallAddress =
  | { readonly kind: 'call'; readonly baseUrl: string }
  | { readonly kind: 'nobody' }
  | EndpointRefusal

/** `baseUrl` with its host replaced by a loopback literal; scheme, port and path kept. */
const atLiteral = (baseUrl: string, host: string): string =>
  baseUrl.replace(
    /^([a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?)(\[[^\]]*\]|[^:/?#]*)/i,
    `$1${host.includes(':') ? `[${host}]` : host}`
  )

/**
 * Where a call to `baseUrl` goes, given the owner of the port at each loopback
 * host it may reach (`owners`, one `listenersVerdict` per host). A literal is
 * called as written, by its own owner. A name or the wildcard in `http` is
 * called at the literal the person's own server holds (127.0.0.1 first), so
 * the name never reaches another's socket; in `https` it is never rewritten,
 * since the certificate is checked against it, and is called only when the
 * person's server holds both. Another user's listener is refused; nobody seen
 * is left to the check that something answers.
 */
export const callAddressOf = (
  baseUrl: string,
  owners: Readonly<Record<string, ListenerOwner>>
): CallAddress => {
  const hosts = loopbackAddressesOf(baseUrl)?.hosts ?? ['127.0.0.1']
  const verdicts = hosts.map((host) => owners[host] ?? 'other')
  if (verdicts.includes('unchecked'))
    return { kind: 'refused', code: 'endpoint-untrusted', ownerUnnamed: true }
  if (verdicts.every((verdict) => verdict === 'none')) return { kind: 'nobody' }
  const [first, ...more] = hosts.filter((host) => owners[host] === 'mine')
  if (first === undefined) return { kind: 'refused', code: 'endpoint-untrusted' }
  return ownedCall(baseUrl, first, hosts.length > 1, more.length + 1 === hosts.length)
}

/** The call when the person holds `first`: for a name or wildcard (`named`), all of it or not. */
const ownedCall = (
  baseUrl: string,
  first: string,
  named: boolean,
  holdsAll: boolean
): CallAddress => {
  const secure = parseUrl(baseUrl)?.protocol === 'https:'
  if (!named || (holdsAll && secure)) return { kind: 'call', baseUrl }
  if (secure) return { kind: 'refused', code: 'endpoint-untrusted', nameUnverified: true }
  return { kind: 'call', baseUrl: atLiteral(baseUrl, first) }
}

/**
 * Check a model on this computer before any word of the person's is sent to
 * it: the owner of its port first, at every loopback host its address may
 * reach, then, for a local model server, its version, asked at the address
 * the call goes to. An owner that cannot be named on `platform` (this
 * process's system) is refused before anything else: no version is asked and
 * no connection opened. When the system shows nobody on the port, a listener
 * this user cannot see is another user's.
 */
export const checkLocalEndpoint = (
  baseUrl: string,
  asksVersion = true,
  platform: NodeJS.Platform = process.platform
): Effect.Effect<EndpointCheck> =>
  Effect.gen(function* () {
    const where = loopbackAddressesOf(baseUrl) ?? { port: 0, hosts: ['127.0.0.1'] }
    const owners = yield* listenerOwnersOf(where.port, platform, where.hosts)
    const call = callAddressOf(baseUrl, owners)
    if (call.kind === 'refused') return call
    if (call.kind === 'nobody') {
      const seen = yield* Effect.forEach(where.hosts, (host) => isPortListening(host, where.port))
      const code = seen.some(Boolean) ? 'endpoint-untrusted' : 'provider-unreachable'
      return { kind: 'refused', code } as const
    }
    if (!asksVersion) return { kind: 'ok', version: undefined, baseUrl: call.baseUrl } as const
    const version = yield* localModelVersion(call.baseUrl)
    if (version === undefined) return { kind: 'refused', code: 'provider-unreachable' } as const
    return { kind: 'ok', version, baseUrl: call.baseUrl } as const
  })

/** A service a builder turn never reaches: a defect, never a silent answer. */
const unheld = <S extends object>(what: string): S =>
  new Proxy(
    {},
    {
      get: (_target, property) => () =>
        Effect.die(new Error(`${what}.${String(property)} is not held by the builder`)),
    }
  ) as S

/** The agent runtime's requirements, as a builder turn holds them. */
export const BuilderTurnServices = Layer.mergeAll(
  EmbeddedManualLive,
  AgentApprovalStoreLive,
  Layer.succeed(AgentGuard, unheld<(typeof AgentGuard)['Service']>('AgentGuard')),
  Layer.succeed(
    ApprovalRepository,
    unheld<(typeof ApprovalRepository)['Service']>('ApprovalRepository')
  ),
  Layer.succeed(
    AiActivityLogRepository,
    unheld<(typeof AiActivityLogRepository)['Service']>('AiActivityLogRepository')
  ),
  Layer.succeed(McpClient, unheld<(typeof McpClient)['Service']>('McpClient'))
)

/**
 * The API version Anthropic's list of models is asked under: its API reference
 * requires `anthropic-version` beside the key, sent as a bearer token
 * (platform.claude.com/docs/en/api/overview, "Authentication").
 */
const ANTHROPIC_API_VERSION = '2026-10-21'

/** The headers a provider's list of models documents beside the key. */
export const modelListHeadersOf = (provider: ChosenProvider): Readonly<Record<string, string>> =>
  provider.kind === 'anthropic' ? { 'anthropic-version': ANTHROPIC_API_VERSION } : {}

/**
 * Where a provider's model answers, as its kind and the origin of its
 * address: two choices with the same place reach the same AI. The window's
 * earlier exchanges are not carried to another place.
 */
export const providerPlaceOf = (provider: ChosenProvider): string => {
  const base =
    provider.kind === 'ollama'
      ? provider.baseUrl
      : (provider.baseUrl ?? resolveBaseUrl(provider.kind, {}))
  const origin = base === undefined ? '' : (parseUrl(base)?.origin ?? base)
  return `${provider.kind} ${origin}`
}

/** The address of a provider's list of models, or nothing when it has no address. */
export const modelListUrlOf = (provider: ChosenProvider): string | undefined => {
  if (provider.kind === 'ollama') return `${provider.baseUrl.replace(/\/+$/, '')}/api/tags`
  const base =
    provider.kind === 'openai-compatible' ? provider.baseUrl : resolveBaseUrl(provider.kind, {})
  if (base === undefined) return undefined
  // Anthropic lists twenty models a page unless asked for more.
  const page = provider.kind === 'anthropic' ? '?limit=1000' : ''
  return `${base.replace(/\/+$/, '')}/models${page}`
}
