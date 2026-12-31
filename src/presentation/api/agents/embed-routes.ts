/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An agent embedded on another website, as a chat widget (`agents[].embed`):
 * the launcher, the widget page and one visitor turn.
 *
 *  - `GET /agents/embed.js` — the launcher another site loads
 *    (`agent-embed-launcher-script.ts`), loadable from another origin.
 *  - `GET /agents/<name>/embed` — the widget page, framed by the app itself
 *    and by the origins of `SOVRIUM_AGENT_EMBED_ORIGINS` only, under a CSP
 *    that admits its own nonce-carrying script and style and nothing else.
 *  - `POST /api/agents/<name>/embed/chat` — one turn (`embed-turn.ts`).
 *
 * Both halves must hold for any of them to answer: the agent declares
 * `embed.enabled`, and the operator names at least one origin (read once, at
 * start). Otherwise the routes are not mounted, and every one of these
 * addresses answers 404.
 *
 * A turn reads no session and sets no cookie: the session middleware is not
 * run on it (`api-auth-guards.ts`), and nothing here asks for a caller. A
 * signed-in member visiting the embedding site is the same nobody as anyone
 * else. The route sends no CORS header: the widget calls it from the engine's
 * own origin, inside its frame, so another site's script cannot read it.
 *
 * Order of a turn, each refusal before anything after it runs: an agent that
 * is not embedded, an embedded agent declared disabled, an instance without an
 * AI provider and a request from another site, all one identical 404,
 * uncounted; a body not labelled JSON (415); the anonymous limit per client address (429), the body (413 / 400),
 * the agent's daily budget as stored in `system.ai_agent_daily_usage`,
 * reserved before each model call (429, the gate every agent road passes),
 * then the model. Nothing about the visitor is stored or logged: a failure is
 * logged by its kind alone.
 */

import { Effect } from 'effect'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import { embedChatRequestSchema, embedChatResponseSchema } from '@/domain/models/api/agents/agents'
import { ApiErrorCode } from '@/domain/models/api/error'
import { isEmbeddedAgent } from '@/domain/models/app/agent-embed'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { agentEmbedOriginsOf } from '@/domain/models/process-env/agent-embed'
import { isAiProviderConfigured } from '@/domain/models/process-env/ai/ai-providers'
import { logError } from '@/infrastructure/logging/logger'
import {
  chatErrorCode,
  chatErrorMessage,
  chatErrorStatus,
  resolveChatErrorConfig,
  type ChatProviderError,
} from '@/presentation/api/agents/chat-error-handling'
import { runEmbedTurn } from '@/presentation/api/agents/embed-turn'
import {
  createAiAnonRateLimit,
  type AiAnonRateLimit,
} from '@/presentation/api/middleware/ai-anon-rate-limit'
import { isAppOwnOrigin } from '@/presentation/api/middleware/cross-site-request-guard'
import { nonJsonBodyRefusal } from '@/presentation/api/middleware/json-body'
import { agentCallRefusalResponse } from '@/presentation/api/runtime/agent-call-refusal'
import { errorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { agentEmbedWidgetPage } from '@/presentation/render/page/agent-embed-widget-page'
import { agentEmbedLauncherScript } from '@/presentation/render/scripts/agent-embed-launcher-script'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { EmbedChatRequest } from '@/domain/models/api/agents/agents'
import type { App } from '@/domain/models/app'
import type { Agent } from '@/domain/models/app/agents/agent'
import type { Context, Hono } from 'hono'

/** The most a turn's body may weigh, history included. */
const EMBED_BODY_MAX_BYTES = 512 * 1024

/**
 * The longest message, or earlier turn, a visitor may send when the operator
 * set no cap (a local model, or `AI_CHAT_MAX_MESSAGE_LENGTH=0`): the hosted
 * default, since a page on the open internet is never left without a bound.
 */
const EMBED_DEFAULT_MESSAGE_LENGTH = 10_000

/** The embedded agents of the app, by name. */
type EmbeddedAgents = ReadonlyMap<string, Agent>

/** The title of an embedded agent's widget: its own, or its name. */
const titleOf = (agent: Agent): string => agent.embed?.title ?? agent.name

/** The 404 an agent that is not embedded answers, before anything else is read. */
const notEmbedded = (c: Context): Response => notFound(c)

/**
 * Whether a turn comes from its own widget, whose page is the app's own: an
 * `Origin`, when present, naming the address the request reached or the
 * origin `BASE_URL` declares ({@link isAppOwnOrigin}), else a `Sec-Fetch-Site`
 * that is absent, `none` or `same-origin`. A request carrying neither header
 * (a server, a script) is served as any other turn.
 */
const fromOwnWidget = (c: Context): boolean => {
  const origin = c.req.header('origin')
  if (origin !== undefined) return isAppOwnOrigin(c, origin)
  const site = c.req.header('sec-fetch-site')
  return site === undefined || site === 'none' || site === 'same-origin'
}

/**
 * The embedded agent a request names, or `undefined`, answered as an agent
 * that is not embedded: a name the app does not embed, and on an instance with
 * no AI provider every name (`isAiProviderConfigured`, the predicate the
 * summary and drafts routes read).
 */
const embeddedAgent = (c: Context, agents: EmbeddedAgents): Agent | undefined =>
  isAiProviderConfigured(requestEnv(c)) ? agents.get(c.req.param('name') ?? '') : undefined

/** A `lang` the launcher passed on: a primary language subtag, or nothing. */
const requestedLang = (c: Context): string | undefined => {
  const lang = c.req.query('lang')
  return lang !== undefined && /^[a-z]{2,3}$/.test(lang) ? lang : undefined
}

/** A fresh nonce for the widget page's one script and one style. */
const freshNonce = (): string =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString('base64')

/**
 * The widget page's policy: framed by the app itself and the origins of
 * `SOVRIUM_AGENT_EMBED_ORIGINS` only (the instance's own framing list names
 * who may frame the app's pages, never the widget); its own nonce-carrying
 * script and style; requests to its own origin only; nothing else.
 */
const widgetPolicy = (origins: readonly string[], nonce: string): string => {
  const ancestors = ["'self'", ...new Set(origins)].join(' ')
  return [
    `frame-ancestors ${ancestors}`,
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "object-src 'none'",
  ].join('; ')
}

/**
 * The address of an agent's widget page, its name encoded as one path segment
 * and passed through the canonical URL check; `undefined` drops the agent.
 */
const widgetPath = (agent: Agent): string | undefined =>
  toSafeAssetUrl(`/agents/${encodeURIComponent(agent.name)}/embed`)

/**
 * `GET /agents/embed.js`: the launcher, knowing the app's embedded agents by
 * title and widget address; none on an instance without an AI provider.
 */
const serveLauncher = (c: Context, agents: EmbeddedAgents): Response =>
  c.body(
    agentEmbedLauncherScript(
      Object.fromEntries(
        (isAiProviderConfigured(requestEnv(c)) ? [...agents.values()] : []).flatMap((agent) => {
          const path = widgetPath(agent)
          return path === undefined ? [] : [[agent.name, { title: titleOf(agent), path }]]
        })
      )
    ),
    200,
    {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    }
  )

/** `GET /agents/<name>/embed`: the widget page, in the reader's language. */
const serveWidget = (
  c: Context,
  app: App,
  embedded: { readonly agents: EmbeddedAgents; readonly origins: readonly string[] }
): Response => {
  const agent = embeddedAgent(c, embedded.agents)
  if (agent === undefined) return notEmbedded(c)
  const lang = requestedLang(c) ?? app.languages?.default ?? 'en'
  const word = (key: string) => resolveInterpreterString(key, lang, app.languages)
  const nonce = freshNonce()
  const html = agentEmbedWidgetPage(
    {
      agent: agent.name,
      title: titleOf(agent),
      greeting: agent.embed?.greeting,
      lang,
      words: {
        message: word('aiChat.composer.message'),
        send: word('aiChat.composer.send'),
        responding: word('aiChat.responding'),
        failure: word('aiChat.failure'),
      },
    },
    nonce
  )
  return c.html(html, 200, {
    'Content-Security-Policy': widgetPolicy(embedded.origins, nonce),
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  })
}

/** Why a turn's body is refused, or the turn it asks. */
const readTurn = async (
  c: Context
): Promise<{ readonly turn: EmbedChatRequest } | { readonly refusal: Response }> => {
  const tooLarge = () => ({
    refusal: c.json(
      errorBody({ error: 'The message is too large.', code: ApiErrorCode.PAYLOAD_TOO_LARGE }),
      413
    ),
  })
  const badRequest = (error: string) => ({
    refusal: c.json(errorBody({ error, code: ApiErrorCode.BAD_REQUEST }), 400),
  })
  if (Number(c.req.header('content-length') ?? 0) > EMBED_BODY_MAX_BYTES) return tooLarge()
  const text = await c.req.text().catch(() => undefined)
  if (text === undefined) return badRequest('The request body could not be read.')
  if (new TextEncoder().encode(text).byteLength > EMBED_BODY_MAX_BYTES) return tooLarge()
  const raw = parseJsonText(text)
  const decoded = decodeSafe(embedChatRequestSchema)(raw)
  if (!decoded.success) return badRequest(decoded.error.message)
  const limit =
    resolveChatErrorConfig(requestEnv(c)).maxMessageLength ?? EMBED_DEFAULT_MESSAGE_LENGTH
  const texts = [decoded.data.message, ...(decoded.data.history ?? []).map((turn) => turn.text)]
  return texts.some((written) => written.length > limit)
    ? badRequest(`Message exceeds the maximum length of ${String(limit)} characters.`)
    : { turn: decoded.data }
}

/**
 * A model that could not answer: its status, its fixed sentence, its kind in
 * the log; a call the agent's day refused is answered as every road answers it.
 */
const answerProviderFailure = (c: Context, failure: ChatProviderError) =>
  Effect.sync(() => {
    if (failure._tag === 'AgentCallRefused') return agentCallRefusalResponse(c, failure)
    const status = chatErrorStatus(failure)
    logError(
      `[ai-embed] the model call failed, answered ${String(status)}`,
      new Error(failure._tag)
    )
    return c.json(
      errorBody({ error: chatErrorMessage(status), code: chatErrorCode(status) }),
      status
    )
  })

/** `POST /api/agents/<name>/embed/chat`: one visitor turn, answered `{ reply }`. */
const handleTurn = async (
  c: Context,
  app: App,
  agents: EmbeddedAgents,
  anonLimit: AiAnonRateLimit
): Promise<Response> => {
  // Not embedded, disabled, no provider or another site: one 404, uncounted.
  const agent = embeddedAgent(c, agents)
  if (agent === undefined || !fromOwnWidget(c)) return notEmbedded(c)
  const refusal = nonJsonBodyRefusal(c) ?? anonLimit(c, app, 'embed')
  if (refusal !== undefined) return refusal
  const read = await readTurn(c)
  if ('refusal' in read) return read.refusal
  // The agent's daily budget is reserved by each model call of the turn.
  const program = runEmbedTurn(app, agent, read.turn).pipe(
    Effect.matchEffect({
      onFailure: (failure) => answerProviderFailure(c, failure),
      onSuccess: (reply) => Effect.succeed(shapedJson(c, { reply }, embedChatResponseSchema)),
    })
  )
  return runHandlerEffect(c, answerFailures(c, program))
}

/**
 * Chain the embedded agents' launcher, widget pages and turn route, when the
 * app embeds an agent and the operator named an origin; otherwise nothing.
 */
export function chainAgentEmbedRoutes(honoApp: Hono, app: App, env: ProcessEnvShape): Hono {
  // A disabled agent is not embedded: no widget page, no launcher entry, no turn.
  const agents: EmbeddedAgents = new Map(
    (app.agents ?? [])
      .filter((agent) => isEmbeddedAgent(agent) && agent.enabled !== false)
      .map((agent) => [agent.name, agent])
  )
  const origins = agentEmbedOriginsOf(env)
  if (agents.size === 0 || origins.length === 0) return honoApp
  // One window per route chain: `serverMode: 'inprocess'` boots many servers in one process.
  const anonLimit = createAiAnonRateLimit()
  return honoApp
    .get('/agents/embed.js', (c) => serveLauncher(c, agents))
    .get('/agents/:name/embed', (c) => serveWidget(c, app, { agents, origins }))
    .post('/api/agents/:name/embed/chat', (c) => handleTurn(c, app, agents, anonLimit))
}
