/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one table of route deadlines: every route whose deadline differs from the
 * general one, and the deadline it answers itself.
 *
 * A request has two phases. While its body arrives, the listener holds every
 * route alike (a minimum rate, and the whole body within `API_TIMEOUT_MS`).
 * Once a body has arrived in full, its handler answers however long it works,
 * within the `/api/*` deadline. A request that sent no body (a `GET`, a bare
 * `POST`), or whose body did not end complete, is answered `503` by the idle
 * guard after its silence (`SOVRIUM_REQUEST_IDLE_TIMEOUT_S`), unless the route
 * declares a wait here: then the route owns that wait up to its deadline, at
 * most 251 s, and answers its own `504` past it. So a listener deadline
 * (`waitMs`) is only for a route reachable without a body; a route always
 * called with one keeps its `/api/*` ceiling only. Both readers of a deadline
 * read it here: the `/api/*` timeout layer (`request-guards.ts`) and the
 * listener's guard, through {@link routeOwnedPhases}, which the composition
 * root hands it. A handler stretching its own connection (`server.timeout`) is
 * no declaration.
 *
 * | Route | Listener wait | `/api/*` ceiling |
 * |---|---|---|
 * | chat dictation | none (always sent a recording) | `STT_TIMEOUT_MS` + `API_TIMEOUT_MS` |
 * | function endpoint | 30 s (callable with `GET`) | 30 s |
 * | read model | 20 s (a `GET`) | 20 s |
 * | the three chat turns | none (always sent a message) | until the stream opens |
 * | realtime presence | none (streams at once) | none |
 * | erasing a customer organisation | none (always sent its name) | none |
 *
 * The two bucket upload routes are the other exception: they own their BODY
 * phase (a stall limit and a ceiling of their own, `upload-deadline.ts`).
 */

import { resolveChatStreamTimeoutMs } from '@/domain/models/process-env/ai/ai-chat-turn'
import {
  DEFAULT_STT_TIMEOUT_MS,
  MAX_TIMER_MS,
  parseSpeechEnv,
} from '@/domain/models/process-env/ai/speech'
import { parsePositiveIntEnv } from '@/domain/models/process-env/positive-int-env'
import { MAX_SILENT_ANSWER_SECONDS } from '@/domain/models/process-env/server-lifecycle'
import { isBucketUploadRoute } from '@/presentation/api/middleware/upload-deadline'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'

/** The general deadline, `API_TIMEOUT_MS` (default 30 s), read from `env`. */
export const apiTimeoutMs = (env: ProcessEnvShape): number =>
  parsePositiveIntEnv(env['API_TIMEOUT_MS']) ?? 30_000

/** How long a function endpoint's run may take before it is cancelled and answered `504`. */
export const FUNCTION_RUN_DEADLINE_MS = 30_000

/**
 * How long a read model's request may take before the route answers it `504`:
 * past its run's own ceiling (`READ_MODEL_TIMEOUT_MS`, 10 s) and the wait for a
 * run slot (2 s), so the run's own answer always comes first.
 */
export const READ_MODEL_ROUTE_DEADLINE_MS = 20_000

/**
 * How long a streamed chat turn waits for its stream to open when
 * `AI_CHAT_STREAM_TIMEOUT` is unset: the provider client's own wait for the
 * response headers (`STREAM_HEADERS_TIMEOUT_MS`, `bounded-http-client.ts`).
 */
export const DEFAULT_CHAT_STREAM_OPEN_MS = 60_000

/** The longest a declared route may keep a connection silent: the server's own answer comes by then. */
const MAX_DECLARED_WAIT_MS = MAX_SILENT_ANSWER_SECONDS * 1000

/**
 * The speech engine's own deadline (`STT_TIMEOUT_MS`), read through the same
 * parser the speech service uses so the two can never disagree. An unset or
 * invalid speech configuration falls back to the default deadline; the route
 * answers 503 or refuses the boot in those cases anyway.
 */
const speechTimeoutMs = (env: ProcessEnvShape): number => {
  const parsed = parseSpeechEnv(env)
  return parsed.ok && parsed.config !== undefined ? parsed.config.timeoutMs : DEFAULT_STT_TIMEOUT_MS
}

/** How long a streamed chat turn may take to open its stream. */
const chatStreamOpenMs = (_apiTimeoutMs: number, env: ProcessEnvShape): number =>
  resolveChatStreamTimeoutMs(env) ?? DEFAULT_CHAT_STREAM_OPEN_MS

/** One row of the table. */
export interface RouteDeadline {
  /** What the row is, for a reader of the table and of a failing test. */
  readonly name: string
  /** The method it applies to; every method when absent. */
  readonly method?: string
  readonly matches: (path: string) => boolean
  /**
   * The wait the route declares after its request arrived without a body (or
   * with one that did not end complete), in milliseconds, answered `504` by
   * the route past it; `undefined` leaves that wait to the idle guard (the row
   * then only sets the `/api/*` timeout layer). Only a route reachable
   * without a body declares one.
   */
  readonly waitMs: (apiTimeoutMs: number) => number | undefined
  /**
   * The `/api/*` timeout layer's ceiling for the route, from arrival;
   * `undefined` exempts it (a response that streams for long, a write that
   * finishes whoever waits for it). Unused outside
   * `/api/*`. `env` is the server's environment, for a ceiling an operator tunes.
   */
  readonly apiCeilingMs: (apiTimeoutMs: number, env: ProcessEnvShape) => number | undefined
}

/**
 * A streamed chat turn: its `/api/*` deadline runs until its stream opens, then
 * the stream is the answer. It is always sent a message, so it declares no
 * listener wait: the guard lets go of it once that message has arrived.
 */
const chatTurn = (name: string, matches: (path: string) => boolean): RouteDeadline => ({
  name,
  method: 'POST',
  matches,
  waitMs: () => undefined,
  apiCeilingMs: chatStreamOpenMs,
})

export const ROUTE_DEADLINES: readonly RouteDeadline[] = [
  // A transcription is bounded by its speech engine (`STT_TIMEOUT_MS`): an
  // accurate pass over a long recording legitimately takes minutes. It is
  // always sent a recording, so it declares no listener wait. The `/api/*`
  // ceiling leaves room for the upload before the engine is contacted, so the
  // engine's own timeout, answered 504 by the route, fires first.
  {
    name: 'chat dictation',
    method: 'POST',
    matches: (path) => path === '/api/ai/transcriptions',
    waitMs: () => undefined,
    apiCeilingMs: (api, env) => speechTimeoutMs(env) + api,
  },
  // A function endpoint runs in its request for up to 30 s, then its run is
  // cancelled and answered 504 (`function-endpoint-handler.ts`). It can be
  // called with a `GET`, without a body, so it declares that wait.
  {
    name: 'function endpoint',
    matches: (path) => path.startsWith('/fn/'),
    waitMs: () => FUNCTION_RUN_DEADLINE_MS,
    apiCeilingMs: () => FUNCTION_RUN_DEADLINE_MS,
  },
  // A read model is read with a `GET` (Hono answers `HEAD` through it), so it
  // arrives without a body; a run of its code may take up to its own ceiling
  // plus the wait for a slot, longer than the idle guard's silence.
  {
    name: 'read model',
    method: 'GET',
    matches: (path) => /^\/api\/read-models\/[A-Za-z0-9_-]+$/.test(path),
    waitMs: () => READ_MODEL_ROUTE_DEADLINE_MS,
    apiCeilingMs: () => READ_MODEL_ROUTE_DEADLINE_MS,
  },
  chatTurn('streamed chat turn', (path) => path === '/api/ai/chat/stream'),
  chatTurn('chat turn resumed by an answer', (path) =>
    /^\/api\/ai\/chat\/elicitations\/[^/]+$/.test(path)
  ),
  chatTurn('chat turn resumed by an approval', (path) =>
    /^\/api\/ai\/chat\/approvals\/[^/]+$/.test(path)
  ),
  // Presence streams from its first byte: no `/api/*` ceiling, and no wait of
  // its own (the guard is decided as soon as the stream is returned).
  {
    name: 'realtime presence',
    matches: (path) => path.startsWith('/api/realtime/presence'),
    waitMs: () => undefined,
    apiCeilingMs: () => undefined,
  },
  // Erasing deletes every record and file of a customer, however many: it
  // runs to its end whoever waits, so a deadline would only tell the
  // administrator it failed while it goes on. It is always sent the name typed.
  {
    name: 'erasing a customer organisation',
    method: 'POST',
    matches: (path) => /^\/api\/admin\/organizations\/[^/]+\/erase$/.test(path),
    waitMs: () => undefined,
    apiCeilingMs: () => undefined,
  },
]

/**
 * The row a request falls under, or `undefined`. A `HEAD` falls under the
 * `GET` row: the router answers it through the `GET` route.
 */
export const routeDeadlineOf = (method: string, path: string): RouteDeadline | undefined => {
  const routed = method === 'HEAD' ? 'GET' : method
  return ROUTE_DEADLINES.find(
    (row) => (row.method === undefined || row.method === routed) && row.matches(path)
  )
}

/** A phase of a request a route bounds itself: the listener's `OwnedPhase`, by shape. */
type RouteOwnedPhase =
  | { readonly phase: 'body'; readonly silenceSeconds: number }
  | { readonly phase: 'wait'; readonly deadlineMs: number }

/**
 * The routes that bound a phase of a request themselves, in the listener idle
 * guard's place (`request-phase-owners.ts`): the two bucket upload routes own
 * the arrival of their body (a stall limit of `API_TIMEOUT_MS` without 1 KiB a
 * second of it, and a ceiling), and every row of {@link ROUTE_DEADLINES} that
 * declares a wait owns the wait of a request sent without a body, up to that
 * deadline (a request whose body arrived in full the guard lets go). The
 * composition root hands it to the listener.
 */
export const routeOwnedPhases = (
  env: ProcessEnvShape
): ((method: string, path: string) => RouteOwnedPhase | undefined) => {
  const timeoutMs = apiTimeoutMs(env)
  const body: RouteOwnedPhase = { phase: 'body', silenceSeconds: Math.ceil(timeoutMs / 1000) }
  return (method, path) => {
    if (isBucketUploadRoute(method, path)) return body
    const waitMs = routeDeadlineOf(method, path)?.waitMs(timeoutMs)
    return waitMs === undefined
      ? undefined
      : { phase: 'wait', deadlineMs: Math.min(waitMs, MAX_DECLARED_WAIT_MS, MAX_TIMER_MS) }
  }
}
