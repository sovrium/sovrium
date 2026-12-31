/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Hono middleware admitting each request into the instance's bounded
 * admission (`../request-admission-queue.ts`), by its class
 * (`../admission-classes.ts`): at once, after a wait for its turn, or answered
 * busy at once. A request carrying no credential waits with page loads at
 * best and never counts as a write that takes a waiting reader's place.
 *
 * Mounted in the guard chain after the host, preview and cross-site checks and
 * the per-address ceiling, and
 * BEFORE anything that reads a session, opens a database box or sends a
 * statement: a refusal costs no session read and no statement. A request the
 * server sends itself while serving one already admitted (a page's own read, a
 * read of a batch) passes: its caller holds the turn.
 *
 * The busy answer is `503` with `Retry-After` (whole seconds, the engine's
 * estimate) and `Cache-Control: no-store`: on the API, the API error envelope
 * (`error: "busy"`, `code: "SERVICE_UNAVAILABLE"`); for a page, a plain page
 * that says so and loads itself again after the wait, and after two refusals
 * offers a "Try again" button instead (counted by a short-lived cookie, so the
 * refusal reads nothing). A busy answer is an expected answer: it is not logged
 * as an error.
 *
 * The turn is held until the route has built its answer, and past it for as
 * long as the route holds it (`holdAdmissionTurn`): a page sent in parts holds
 * it until its last part, or its reader leaving.
 *
 * A request leaves the line when its reader leaves, and when the listener's
 * idle guard has answered it in its place (`idleCut`): it is never admitted
 * later to be served for nobody. A page load and a body-less read wait at most
 * until just before the guard's deadline, so the busy answer is theirs rather
 * than the guard's; any other request waits up to `API_TIMEOUT_MS`. A page
 * load or body-less read the line cannot reach before then is answered busy
 * at once (`../request-admission-queue.ts`); a write never is.
 *
 * A request enters the line once its body has arrived and passed the door that
 * holds it to its size and shape (`./request-body-door.ts`).
 *
 * On SQLite, a read arriving while no reader can serve it (the readers set
 * aside at their cap, every reader of the pool held by a read nobody waits
 * for, `sqlite-reader-pool.ts`) is answered busy at once, whatever its turn:
 * it would only wait for its deadline. Writes and the exempt probes never use
 * a reader, so they are never refused for it.
 *
 * With `SOVRIUM_API_SERVER_TIMING=on`, an API answer to a caller its session
 * or API key signed in (marked by the session extraction,
 * `application/ports/contracts/api-timing-caller.ts`) carries `Server-Timing`: `queue` (the wait for a turn), `db` (the
 * database's work for it) and `total`. A visitor's answer carries none.
 */

import { offerAdmissionTurn } from '@/application/ports/contracts/admission-turn'
import { apiTimingCallerOf } from '@/application/ports/contracts/api-timing-caller'
import { selfDispatchMark } from '@/application/ports/services/app-self-dispatch'
import { isBatchedReadEnv } from '@/application/ports/services/batched-read-dispatch'
import { carriesCredentialHeader } from '@/domain/models/app/auth/session-cookie'
import { isImportCheck } from '@/domain/models/app/tables/import-check-service'
import { parsePositiveIntEnv } from '@/domain/models/process-env/positive-int-env'
import { resolveRequestAdmissionBounds } from '@/domain/models/process-env/request-admission'
import { resolveRequestIdleTimeoutSeconds } from '@/domain/models/process-env/server-lifecycle'
import { declaredApiServerTiming } from '@/domain/models/process-env/telemetry/api-server-timing'
import { sqliteReaderFigures } from '@/infrastructure/database/drizzle/db-bun'
import { isApiPath } from '@/infrastructure/server/api-error-envelope'
import {
  BUSY_TRIES_COOKIE,
  busyPageFor,
  busyTriesOf,
  refusedAddressOf,
} from '@/infrastructure/server/busy-page'
import {
  admissionRowOf,
  BACKGROUND_READ_HEADER,
  isPageLoad as isPageLoadOf,
  placeOfRow,
  type AdmissionClass,
  type AdmissionPlace,
} from '../admission-classes'
import { makeRequestAdmissionQueue, type RequestAdmissionQueue } from '../request-admission-queue'
import { idleGuardTimings } from '../request-idle-cut'
import { idleCutOf } from '../request-phase-owners'
import { dbWorkMsOf } from './db-query-count-header'
import { mayWrite } from './write-admission'
import type { ServerStateShape } from '../server-state'
import type { RequestBodyDoor } from './request-body-door'
import type { ScreenedAdmission } from '@/application/ports/contracts/screened-admission'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { BusyPageSpeaker } from '@/domain/models/app/languages/busy-page-words-service'
import type { Context, MiddlewareHandler } from 'hono'

/**
 * Whether a request may change something: never answered busy to let another
 * in. The write admission's rule, less the reads sent as a `POST`: a batch of
 * them, and the check of an import.
 */
const writes = (c: Context): boolean =>
  mayWrite(c.req.method) &&
  !(c.req.method.toUpperCase() === 'POST' && c.req.path === '/api/reads') &&
  !isImportCheck(c.req.method, c.req.path)

/** Where `c` waits, and whether it counts as a write that takes a reader's place. */
interface Standing {
  readonly place: AdmissionPlace
  readonly write: boolean
}

/**
 * Where `c` waits: its row's class and write flag. Where the row sets no
 * write flag, a request carrying no credential (no session cookie, no
 * `Authorization`, no `x-api-key`) ranks at most with page loads and is never
 * a write; one carrying a credential writes when its method does. Presence
 * only, reading nothing: a forged cookie buys back only the ranking, and is
 * refused at the session read like any other. Ordering, never authentication.
 * A row's own flag (a webhook, the mail relay, a telemetry receiver) holds
 * whatever headers the request carries.
 */
const standingOf = (c: Context, credentialed: boolean): Standing => {
  const row = admissionRowOf(c.req.method, c.req.path)
  const place = placeOfRow(row, c.req.header(BACKGROUND_READ_HEADER) === '1')
  if (row?.write !== undefined) return { place, write: row.write }
  return {
    place: place === 'own-action' && !credentialed ? 'page-load' : place,
    write: credentialed && writes(c),
  }
}

/** Whether `c` loads a page: a read off the API that names no file (an image is not a page). */
const isPageLoad = (c: Context): boolean => isPageLoadOf(c.req.method, c.req.path)

/**
 * How long before the idle guard's deadline a request bounded by it stops
 * waiting for its turn, so its busy answer is written before the guard's.
 */
const GUARD_ANSWER_MARGIN_MS = 250

/** The longest `c` waits for its turn: a body-less read stops before the guard would cut it. */
const maxWaitOf = (c: Context, waits: { readonly api: number; readonly guard: number }): number =>
  c.req.method === 'GET' || c.req.method === 'HEAD' ? Math.min(waits.api, waits.guard) : waits.api

/** A page load or a body-less read: answered busy as soon as the line cannot reach it; never a write. */
const refusableEarly = (c: Context, standing: Standing): boolean =>
  !standing.write && (c.req.method === 'GET' || c.req.method === 'HEAD')

/** The answer of a request whose reader left before its turn. */
const gone = (): Response => new Response(null, { status: 499 })

/** What `c`'s wait for its turn ends on: its reader leaving, or the guard answering in its place. */
const goneOf = (c: Context): AbortSignal => {
  const cut = idleCutOf(c)
  return cut === undefined ? c.req.raw.signal : AbortSignal.any([c.req.raw.signal, cut])
}

/**
 * The turn `leave` gives back, held by the middleware until the route has
 * answered and by every hold the route takes on it: given back once the last
 * is released. A hold taken once the turn is gone holds nothing.
 */
export const heldTurn = (leave: () => void) => {
  const state = { holds: 1 }
  const release = (): void => {
    state.holds -= 1
    if (state.holds === 0) leave()
  }
  return {
    hold: (): (() => void) => {
      if (state.holds === 0) return () => undefined
      state.holds += 1
      const once = { done: false }
      return () => {
        if (once.done) return
        once.done = true
        release()
      }
    },
    release,
  }
}

/** The refused page loads the reader's cookie counts so far. */
const triesOf = (c: Context): number => busyTriesOf(c.req.header('Cookie'))

/** The busy answer of `c`, asking to wait `seconds`; a page in the words `speaker` picks. */
const busyAnswer = (c: Context, seconds: number, speaker?: BusyPageSpeaker): Response => {
  const headers = { 'Retry-After': String(seconds), 'Cache-Control': 'no-store' }
  if (!isPageLoad(c)) {
    return c.json(
      {
        success: false,
        error: 'busy',
        message: `This app is busy right now; try again in ${String(seconds)} seconds`,
        code: 'SERVICE_UNAVAILABLE',
      },
      503,
      headers
    )
  }
  const url = refusedAddressOf(c.req.url)
  const words = speaker?.({
    path: url.pathname,
    cookie: c.req.header('Cookie'),
    acceptLanguage: c.req.header('Accept-Language'),
  })
  const page = busyPageFor(url, c.req.header('Cookie'), seconds, words)
  return c.html(page.html, 503, page.headers)
}

/** A page served after a refusal forgets the refusals it counted. */
const forgetTries = (c: Context): void => {
  try {
    c.res.headers.append(
      'Set-Cookie',
      `${BUSY_TRIES_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`
    )
  } catch {
    // An answer whose headers cannot change keeps the count until it expires.
  }
}

/** Whether `c` is served in process for a request already admitted. */
const servedInProcess = (c: Context): boolean =>
  selfDispatchMark(c.env) !== undefined || isBatchedReadEnv(c.env)

/**
 * Whether `c` is an API request whose caller may read its timing: one its
 * credential signed in, as the session extraction marked it once it read the
 * credential. Never a visitor, and never a credential that signs nobody in.
 */
const showsApiTiming = (c: Context): boolean => isApiPath(c.req.path) && apiTimingCallerOf(c)

/** Write the API `Server-Timing` of `c`: its wait, its database work and its whole time. */
const writeApiTiming = (c: Context, queuedMs: number, arrivedAt: number): void => {
  const db = dbWorkMsOf(c.req.raw) ?? 0
  const total = performance.now() - arrivedAt
  const entries = [
    `queue;dur=${queuedMs.toFixed(1)}`,
    `db;dur=${db.toFixed(1)}`,
    `total;dur=${total.toFixed(1)}`,
  ]
  try {
    c.res.headers.set('Server-Timing', entries.join(', '))
  } catch {
    // An answer whose headers cannot change (a response passed through as is) keeps none.
  }
}

/**
 * On SQLite, the busy answer of a read no reader can serve (see the module
 * note), counted with the refusals of its class; nothing for a write.
 */
const readerlessRefusal = (
  c: Context,
  queue: RequestAdmissionQueue,
  place: AdmissionClass,
  speaker?: BusyPageSpeaker
): Response | undefined =>
  !writes(c) && sqliteReaderFigures()?.exhausted === true
    ? busyAnswer(c, queue.refuse({ place, write: false }).retryAfterSeconds, speaker)
    : undefined

/**
 * Where `c` stands on arrival: a screened route (the MCP endpoint, an
 * automation's webhook, a mail relay) as the first screen matching it says,
 * which may refuse it at once; any other by its row ({@link standingOf}).
 */
const arrivalOf = async (
  c: Context,
  screens: readonly ScreenedAdmission<Context>[],
  queue: RequestAdmissionQueue,
  speaker?: BusyPageSpeaker
): Promise<Standing | Response> => {
  const screen = screens.find((candidate) => candidate.matches(c))
  const verdict = screen === undefined ? undefined : await screen.screen(c)
  if (verdict?._tag === 'refused') return verdict.response
  const standing =
    verdict ??
    standingOf(
      c,
      carriesCredentialHeader((name) => c.req.header(name))
    )
  return standing.place === 'exempt'
    ? standing
    : (readerlessRefusal(c, queue, standing.place, speaker) ?? standing)
}

/**
 * Where `c` stands once its body has arrived ({@link arrivalOf}); the answer
 * of a reader who left before then, or of a body its rule refuses.
 */
const readyArrival = async (
  c: Context,
  arrival: Standing | Response,
  door: RequestBodyDoor | undefined
): Promise<Standing | Response> => {
  if (door === undefined || arrival instanceof Response || arrival.place === 'exempt')
    return arrival
  const body = await door.arrival(c, goneOf(c))
  if (body === 'refused') return door.refuse(c)
  return body === 'gone' ? gone() : arrival
}

/** The queue of the server owning `state`, built once from `env`. */
const queueOf = (state: ServerStateShape, env: ProcessEnvShape): RequestAdmissionQueue =>
  (state.requestAdmission.queue ??= makeRequestAdmissionQueue(resolveRequestAdmissionBounds(env)))

/**
 * What the admission line takes from its app: the busy page's words (English
 * when absent), and the door its bodies pass (no body awaited when absent).
 */
export interface RequestAdmissionOptions {
  readonly speaker?: BusyPageSpeaker
  readonly bodyDoor?: RequestBodyDoor
}

/**
 * Build the admission middleware of the server owning `state`, running under
 * `env`; its busy page in the words `speaker` picks (English when absent).
 */
export const requestAdmissionMiddleware = (
  state: ServerStateShape,
  env: ProcessEnvShape,
  screens: readonly ScreenedAdmission<Context>[] = [],
  { speaker, bodyDoor }: RequestAdmissionOptions = {}
): MiddlewareHandler => {
  const queue = queueOf(state, env)
  const apiTiming = declaredApiServerTiming(env)
  const waits = {
    api: parsePositiveIntEnv(env['API_TIMEOUT_MS']) ?? 30_000,
    guard: Math.max(
      0,
      idleGuardTimings(resolveRequestIdleTimeoutSeconds(env)).deadlineMs - GUARD_ANSWER_MARGIN_MS
    ),
  }
  return async (c, next) => {
    if (servedInProcess(c)) return next()
    const arrival = await arrivalOf(c, screens, queue, speaker)
    const standing = await readyArrival(c, arrival, bodyDoor)
    // Refused ahead of the line (an address or an account past its budget, a read no
    // SQLite reader can serve): no place taken.
    if (standing instanceof Response) return standing
    if (standing.place === 'exempt') return next()
    const arrivedAt = performance.now()
    const outcome = await queue.enter(
      { place: standing.place, write: standing.write, early: refusableEarly(c, standing) },
      { gone: goneOf(c), maxWaitMs: maxWaitOf(c, waits) }
    )
    if (outcome._tag === 'gone') return gone()
    if (outcome._tag === 'busy') return busyAnswer(c, outcome.retryAfterSeconds, speaker)
    const turn = heldTurn(outcome.leave)
    offerAdmissionTurn(c, turn.hold)
    try {
      await next()
    } finally {
      turn.release()
    }
    if (apiTiming && showsApiTiming(c)) writeApiTiming(c, outcome.queuedMs, arrivedAt)
    if (isPageLoad(c) && triesOf(c) > 0) forgetTries(c)
  }
}
