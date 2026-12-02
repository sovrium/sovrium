/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SystemReadFailedError } from '@/domain/errors/system-read-failed-error'
import { isReadableOwnApiEndpoint } from '@/domain/kernel/url/readable-own-api-endpoint'
import {
  callerReadSender,
  type CallerReadOptions,
  type CallerReadSend,
} from './caller-read-dispatch'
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
 * or the deadline passing, a failed read, which rejects with
 * `SystemReadFailedError` (the page answers 503, a section its own "could not
 * load" alert). Only one of this app's read endpoints is ever read, and one
 * that keeps the path the page declares when the reader knows it
 * (`isReadableOwnApiEndpoint`): an endpoint on another origin, outside `/api/`,
 * one a filled-in value was refused for, or whose path would resolve elsewhere
 * is never read and answers no data.
 */

/** The longest one render read may take: past it the read has failed, and is aborted. */
const RENDER_READ_TIMEOUT_MS = 8000

type OwnApiAnswer =
  | { readonly kind: 'answered'; readonly body: unknown }
  | { readonly kind: 'none' }
  | { readonly kind: 'failed' }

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

/** `send`'s answer, or a failure once the deadline passes (the read is then aborted). */
const answerWithin = async (send: CallerReadSend, target: URL): Promise<OwnApiAnswer> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), RENDER_READ_TIMEOUT_MS)
  const deadline = new Promise<OwnApiAnswer>((resolve) => {
    controller.signal.addEventListener('abort', () => resolve({ kind: 'failed' }), { once: true })
  })
  const read = send(target.pathname, queryOf(target), controller.signal).then(
    ({ status, body }): OwnApiAnswer =>
      status >= 500
        ? { kind: 'failed' }
        : status >= 200 && status < 300
          ? { kind: 'answered', body }
          : { kind: 'none' },
    (): OwnApiAnswer => ({ kind: 'failed' })
  )
  try {
    return await Promise.race([read, deadline])
  } finally {
    clearTimeout(timer)
  }
}

/** How a render's read is timed in the page's timings (`HonoAppConfig.recordEndpointRead`). */
type RecordEndpointRead = NonNullable<HonoAppConfig['recordEndpointRead']>

/** What one render read is sent and timed with. */
interface ReadChannel {
  readonly send: CallerReadSend
  readonly record: RecordEndpointRead
  /** Who `send` reads as, as a memo key: `visitor`, or the reader's own tag. */
  readonly reader: string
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
  { send, record, reader }: ReadChannel,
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
  const answer = answerWithin(send, target).then((settled) => {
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
 * no endpoint (as a static render without a server would).
 */
export const pageEndpointReadersOf = (
  c: Context,
  config: Pick<HonoAppConfig, 'resolvedSession' | 'recordEndpointRead'>,
  session: SessionInfo | undefined
): PageEndpointReaders | undefined => {
  const hono = pageReadAppOf(c)
  if (hono === undefined) return undefined
  const reader = planReaderOf(c, config, session)
  return pageEndpointReaders(c, {
    send: callerReadSender(c, hono, reader),
    record: config.recordEndpointRead ?? (() => undefined),
    reader: reader.asVisitor === true ? 'visitor' : `user:${reader.session?.userId ?? ''}`,
  })
}
