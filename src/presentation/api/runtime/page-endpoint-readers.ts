/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SystemReadFailedError } from '@/domain/errors/system-read-failed-error'
import { isReadableOwnApiEndpoint } from '@/domain/kernel/url/readable-own-api-endpoint'
import { DEFAULT_PAGE_READ_WAIT_MS } from '@/domain/models/process-env/page-read-wait'
import { servedRequest } from '@/infrastructure/logging/request-effect'
import {
  callerReadSender,
  type CallerReadOptions,
  type CallerReadSend,
} from './caller-read-dispatch'
import type { PageReadWidth } from './page-read-width'
import type { HonoAppConfig } from '@/application/ports/contracts/hono-app-config'
import type {
  ReadEndpointAnswer,
  ReadEndpointPage,
  ReadEndpointRecord,
  ReadEndpointRows,
} from '@/application/ports/services/page-endpoint-reads'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context, Hono } from 'hono'

/**
 * The readers a page's render reads its own API's endpoints with, as the
 * page's reader: a system source's rows, a view's page and its total, the
 * record a page is named by.
 *
 * Every read is answered IN PROCESS by the app's own read route, through the
 * caller dispatch the page data plan and the batch of reads share
 * (`caller-read-dispatch.ts`): no socket, no second trip through the HTTP
 * listener, and no second session lookup. The reader is the one the page's
 * own request resolved, handed to every read (a page drawn without a session
 * reads as a visitor, its credentials stripped), so a render never resolves
 * identity again from the request's cookie or key.
 *
 * What a read answers, as the render reads it: a 2xx, its JSON body; a 3xx or
 * any 4xx, no data for this reader (a refusal, an absence and an address naming
 * nothing are deliberately the same answer, S1); a 5xx, a dispatch that failed
 * or the page's own wait ending first (`page-read-wait.ts`), a failed read,
 * which rejects with `SystemReadFailedError` (the page answers 503, a section
 * its own "could not load" alert, a grid its loading state). Only one of this app's read endpoints is ever read, and one
 * that keeps the path the page declares when the reader knows it
 * (`isReadableOwnApiEndpoint`): an endpoint on another origin, outside `/api/`,
 * one a filled-in value was refused for, or whose path would resolve elsewhere
 * is never read and answers no data.
 */

type OwnApiAnswer =
  | { readonly kind: 'answered'; readonly body: unknown }
  | { readonly kind: 'none' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'unwaited' }

/**
 * The reads one request has made, by reader and address: one read per endpoint
 * and query per render, and a read made as a visitor never shares one made as
 * a signed-in reader.
 */
const readsByRequest = new WeakMap<Context, Map<string, Promise<OwnApiAnswer>>>()

/** A JSON object's own keys, or none for anything else. */
const asObject = (body: unknown): Readonly<Record<string, unknown>> =>
  typeof body === 'object' && body !== null && !Array.isArray(body)
    ? (body as Readonly<Record<string, unknown>>)
    : {}

/** The query of an address, a parameter sent several times kept whole. */
const queryOf = (target: URL): Readonly<Record<string, readonly string[]>> =>
  Object.fromEntries(
    [...new Set(target.searchParams.keys())].map((name) => [name, target.searchParams.getAll(name)])
  )

/** Resolved with `answer` once `signal` aborts (at once if it has). */
const onceAborted = (signal: AbortSignal, answer: OwnApiAnswer): Promise<OwnApiAnswer> =>
  new Promise<OwnApiAnswer>((resolve) => {
    if (signal.aborted) resolve(answer)
    else signal.addEventListener('abort', () => resolve(answer), { once: true })
  })

/** When a page made without a served request (a static render) stops waiting for a read. */
const unservedWait = (): AbortSignal => AbortSignal.timeout(DEFAULT_PAGE_READ_WAIT_MS)

/**
 * `send`'s answer; a failure once the page's own request is abandoned
 * (`abandoned`: its reader left, or the server answered in its place, before it
 * wrote anything), the read then aborted and its statements stopped with it;
 * or `unwaited` once the page stops waiting for its reads (`waitEnds`,
 * `page-read-wait.ts`): the page arrives without it, and the read goes on,
 * bounded by the request deadline, so the element that reads the same rows
 * once loaded joins it (an identical read in flight is shared). A read asked
 * once the page has stopped waiting (a page admitted late) is never sent: the
 * page arrives without it all the same, and nothing would wait for it.
 */
const answerWithin = async (
  send: CallerReadSend,
  target: URL,
  page: { readonly abandoned: AbortSignal | undefined; readonly waitEnds: AbortSignal }
): Promise<OwnApiAnswer> => {
  if (page.waitEnds.aborted && page.abandoned?.aborted !== true) return { kind: 'unwaited' }
  const read = send(target.pathname, queryOf(target), page.abandoned).then(
    ({ status, body }): OwnApiAnswer =>
      status >= 500
        ? { kind: 'failed' }
        : status >= 200 && status < 300
          ? { kind: 'answered', body }
          : { kind: 'none' },
    (): OwnApiAnswer => ({ kind: 'failed' })
  )
  return Promise.race([
    read,
    onceAborted(page.waitEnds, { kind: 'unwaited' }),
    ...(page.abandoned === undefined ? [] : [onceAborted(page.abandoned, { kind: 'failed' })]),
  ])
}

/** How a render's read is timed in the page's timings (`HonoAppConfig.recordEndpointRead`). */
type RecordEndpointRead = NonNullable<HonoAppConfig['recordEndpointRead']>

/** What one render read is sent and timed with. */
interface ReadChannel {
  readonly send: CallerReadSend
  readonly record: RecordEndpointRead
  /** Who `send` reads as, as a memo key: `visitor`, or the reader's own tag. */
  readonly reader: string
  /** Aborted once the page's own request is abandoned: every read of it is then given up. */
  readonly abandoned?: AbortSignal
  /** Aborted once the page stops waiting for its reads; a timer of the default wait when absent. */
  readonly waitEnds?: AbortSignal
}

/**
 * One read of `endpoint` per request and reader, timed as one interval of the
 * page's timings.
 *
 * Only one of this app's read endpoints is ever asked, and one that keeps the
 * path the page declares when the caller knows it (`isReadableOwnApiEndpoint`):
 * any other address is not requested and answers no data.
 */
const readOnce = (
  c: Context,
  { send, record, reader, abandoned, waitEnds }: ReadChannel,
  endpoint: string,
  configuredEndpoint: string | undefined
): Promise<OwnApiAnswer> => {
  if (!isReadableOwnApiEndpoint(endpoint, configuredEndpoint))
    return Promise.resolve({ kind: 'none' })
  const base = new URL(c.req.url)
  const target = new URL(endpoint, base)
  if (target.origin !== base.origin || !target.pathname.startsWith('/api/'))
    return Promise.resolve({ kind: 'none' })
  const reads = readsByRequest.get(c) ?? new Map<string, Promise<OwnApiAnswer>>()
  readsByRequest.set(c, reads)
  const key = `${reader} ${target.href}`
  const known = reads.get(key)
  if (known !== undefined) return known
  const start = performance.now()
  const page = { abandoned, waitEnds: waitEnds ?? unservedWait() }
  const answer = answerWithin(send, target, page).then((settled) => {
    record({ start, end: performance.now() }, configuredEndpoint)
    return settled
  })
  reads.set(key, answer)
  return answer
}

/** The body of an answer, or the rejection of a read that failed. */
const bodyOf = async (answer: Promise<OwnApiAnswer>, endpoint: string): Promise<unknown> => {
  const settled = await answer
  if (settled.kind === 'failed') throw new SystemReadFailedError(endpoint)
  if (settled.kind === 'unwaited') throw new SystemReadFailedError(endpoint, true)
  return settled.kind === 'answered' ? settled.body : undefined
}

/** The readers a render reads its own API with. */
export interface PageEndpointReaders {
  readonly fetchSystemRows: ReadEndpointRows
  readonly fetchSystemPage: ReadEndpointPage
  readonly fetchSystemRecord: ReadEndpointRecord
  readonly fetchSystemAnswer: ReadEndpointAnswer
}

/** The readers of the request `c` received, each read answered by `send` as the page's reader. */
export const pageEndpointReaders = (c: Context, channel: ReadChannel): PageEndpointReaders => {
  const fetchSystemPage: ReadEndpointPage = async (endpoint, rowsKey) => {
    const body = asObject(await bodyOf(readOnce(c, channel, endpoint, undefined), endpoint))
    const rows = Array.isArray(body[rowsKey]) ? (body[rowsKey] as Record<string, unknown>[]) : []
    const total = (body['pagination'] as { readonly total?: unknown } | undefined)?.total
    return { rows, total: typeof total === 'number' ? total : rows.length }
  }
  return {
    fetchSystemPage,
    // A success's body, nothing for anything else: never a failure of the page.
    fetchSystemAnswer: async (endpoint) => {
      const settled = await readOnce(c, channel, endpoint, undefined)
      return settled.kind === 'answered' ? settled.body : undefined
    },
    fetchSystemRows: (endpoint, rowsKey) =>
      fetchSystemPage(endpoint, rowsKey).then((page) => page.rows),
    fetchSystemRecord: async (endpoint, recordKey, configuredEndpoint) => {
      const body = await bodyOf(readOnce(c, channel, endpoint, configuredEndpoint), endpoint)
      const record = recordKey === undefined ? body : asObject(body)[recordKey]
      return typeof record === 'object' && record !== null && !Array.isArray(record)
        ? (record as Readonly<Record<string, unknown>>)
        : undefined
    },
  }
}

/**
 * The app each page request's planned reads go through, by request: several
 * apps can serve in one process (a test runner's in-process servers), so the
 * app is never a module-wide value.
 */
const pageReadApps = new WeakMap<Request, Hono>()

/** Remember on every page request the app its planned reads go through. */
export const rememberPageReadApp = <T extends Hono>(hono: T): T =>
  hono.use('*', async (c, next) => {
    pageReadApps.set(c.req.raw, hono)
    await next()
  }) as T

/** The app each page request's reads go through, when its page routes remembered one. */
export const pageReadAppOf = (c: Context): Hono | undefined => pageReadApps.get(c.req.raw)

/**
 * Who a page's reads are made as: `asVisitor` when the page was drawn without
 * a session (its reads carry no credential), else the session the page's own
 * request resolved, handed to every read.
 */
export type PageReader = CallerReadOptions

/**
 * The reader of a page drawn for `session`: a visitor when it was drawn
 * without one, else the session the page's own lookup resolved (`config`'s
 * `resolvedSession`). The block is then computed as the rest of the page was,
 * and a page the anonymous cache keeps can never carry a signed-in reader's
 * answers, even when her credential resolves for the API and not for the page
 * (a session the page turned down, a failed lookup).
 *
 * The identity comes from the page's own lookup and nowhere else: a page whose
 * lookup left no session to hand over (or one naming another account than the
 * page's reader) reads as a visitor too, never as whoever the request's
 * credential would resolve to on its own.
 */
export const planReaderOf = (
  c: Context,
  config: Pick<HonoAppConfig, 'resolvedSession'>,
  session: SessionInfo | undefined
): PageReader => {
  const resolved = session === undefined ? undefined : config.resolvedSession?.(c.req.raw.headers)
  return resolved === undefined || resolved.userId !== session?.userId
    ? { asVisitor: true, pageRead: true }
    : {
        session: resolved,
        pageRead: true,
        ...(session.groups === undefined ? {} : { groups: session.groups }),
      }
}

/**
 * The readers a page's render reads its own API's endpoints with, as the
 * page's reader (`planReaderOf`), in process through the app its page routes
 * remembered: `undefined` for a render no such app serves, which then reads
 * no endpoint (as a static render without a server would). Each read takes a
 * place in the page request's `width`, when it has one.
 */
export const pageEndpointReadersOf = (
  c: Context,
  config: Pick<HonoAppConfig, 'resolvedSession' | 'recordEndpointRead'>,
  session: SessionInfo | undefined,
  width?: PageReadWidth
): PageEndpointReaders | undefined => {
  const hono = pageReadAppOf(c)
  if (hono === undefined) return undefined
  const reader = planReaderOf(c, config, session)
  return pageEndpointReaders(c, {
    send: callerReadSender(c, hono, width === undefined ? reader : { ...reader, width }),
    record: config.recordEndpointRead ?? (() => undefined),
    reader: reader.asVisitor === true ? 'visitor' : `user:${reader.session?.userId ?? ''}`,
    // The page's own request, as it stands where its readers are made.
    abandoned: servedRequest()?.abandoned,
    waitEnds: servedRequest()?.waitEnds,
  })
}
