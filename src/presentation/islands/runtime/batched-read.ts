/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isBatchableReadPath } from '@/domain/models/api/tables/batch-read-paths'
import { subscribe } from './event-bus'
import { pageReads } from './page-write-state'
import { takeSeededRefusal } from './seed-page-data'

/**
 * The record reads a page's widgets start together, sent in one request
 * (`POST /api/reads`), each answered exactly as its GET would be.
 *
 * Kept apart from `coalesced-read.ts`, which every island reading a system
 * envelope loads: only the readers that batch (the KPI and chart figures)
 * pay for it. It keeps its own reads in flight, shared by address and
 * forgotten on the same `sovrium:refetch`; a batched answer is a status and
 * a JSON body, so that is all a read here captures, with the wait a refusal
 * names (`Retry-After`), which a rate-limited widget's notice waits out.
 */

/** What a caller reads of an answer: its status, its body, and the wait a refusal names. */
interface CapturedResponse {
  readonly status: number
  readonly body: string
  readonly retryAfter?: string | null
}

const inFlight = new Map<string, Promise<CapturedResponse>>()

/** A read sent alone, as its GET. */
const capture = async (url: string): Promise<CapturedResponse> => {
  const res = await fetch(url, { credentials: 'include' })
  return { status: res.status, body: await res.text(), retryAfter: res.headers.get('retry-after') }
}

const toResponse = ({ status, body, retryAfter }: CapturedResponse): Response =>
  new Response(status === 204 || status === 304 ? null : body, {
    status,
    headers: {
      'content-type': 'application/json',
      ...(retryAfter && { 'retry-after': retryAfter }),
    },
  })

/** The read of `url` shared with any identical one in flight. */
const shareRead = (url: string): Promise<Response> => {
  const key = new URL(url, location.origin).href
  const pending =
    inFlight.get(key) ??
    queueRead(url).finally(() => {
      if (inFlight.get(key) === pending) inFlight.delete(key)
    })
  inFlight.set(key, pending)
  return pending.then(toResponse)
}

/** A read waiting for the end of the turn, and how to hand it its answer. */
interface WaitingRead {
  readonly url: URL
  readonly answer: (captured: Promise<CapturedResponse>) => void
}

let waiting: WaitingRead[] = []
let firstWaitingAt = 0
let sendTimer: ReturnType<typeof setTimeout> | undefined = undefined

/**
 * The longest a read waits for others to join its batch. It binds only while
 * a figure is still mounting ({@link MOUNTING_FIGURE}): islands that mount
 * together commit over a few milliseconds on a fast device and over a few
 * tens on a slow one (measured up to ~40 ms at 6x CPU throttling), well under
 * a round trip.
 */
const MAX_WAIT_MS = 50

/**
 * An island whose figure reads through this batch (a KPI, a chart) that is
 * mounting: its host is mounted, its component has not committed yet, so its
 * first read is still to come. One that never commits (its code failed to
 * load) holds a batch no longer than {@link MAX_WAIT_MS}.
 */
const MOUNTING_FIGURE =
  '[data-island-mounted]:not([data-island-ready]):is([data-island=kpi],[data-island=chart])'

/** The most reads one batch carries; more go out as several batches. */
const BATCH_SIZE = 50

/**
 * Send `reads` as one `POST /api/reads`: their answers in order; or one answer
 * for all of them when the read budget refused the batch (429) or the server
 * failed it (5xx), so each island shows that refusal or that fault as its own
 * GET's, and nothing is sent again as a single read (it would spend the same
 * budget, or multiply the requests to a server already failing); or
 * `undefined` when the batch door itself was refused (a 400, 403, 404, 415, a
 * proxy that does not know it), so each read goes out as its GET, judged by its
 * own rules. A network error rejects every read of the batch.
 */
const sendBatch = async (
  reads: readonly WaitingRead[]
): Promise<readonly CapturedResponse[] | CapturedResponse | undefined> => {
  const body = JSON.stringify({
    reads: reads.map(({ url }, n) => ({
      key: String(n),
      path: url.pathname,
      query: Object.fromEntries(
        [...new Set(url.searchParams.keys())].map((name) => [name, url.searchParams.getAll(name)])
      ),
    })),
  })
  const res = await fetch('/api/reads', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body,
  })
  if (res.status === 429 || res.status >= 500)
    return {
      status: res.status,
      body: await res.text(),
      retryAfter: res.headers.get('retry-after'),
    }
  if (res.status !== 200) return undefined
  const parsed = (await res.json().catch(() => undefined)) as
    | { readonly answers?: readonly { readonly status: number; readonly body: unknown }[] }
    | undefined
  const answers = parsed?.answers
  if (answers?.length !== reads.length) return undefined
  return answers.map(({ status, body }) => ({
    status,
    body: JSON.stringify(body),
  }))
}

/**
 * Answer every read waiting, together in batches. Islands mounted in one pass
 * commit from separate tasks (each once its code has loaded), so while a
 * figure is still mounting the batch stays open for its read, up to
 * {@link MAX_WAIT_MS}; with nothing mounting it goes at once.
 */
const sendWaiting = (): void => {
  if (Date.now() - firstWaitingAt < MAX_WAIT_MS && document.querySelector(MOUNTING_FIGURE)) {
    sendTimer = setTimeout(sendWaiting, 0)
    return
  }
  const reads = waiting
  waiting = []
  Array.from({ length: Math.ceil(reads.length / BATCH_SIZE) }, (_, n) =>
    reads.slice(n * BATCH_SIZE, (n + 1) * BATCH_SIZE)
  ).forEach((batch) => {
    const answered = sendBatch(batch)
    batch.forEach((read, n) =>
      read.answer(
        answered.then((answers) => {
          const answer = answers !== undefined && 'status' in answers ? answers : answers?.[n]
          return answer === undefined ? capture(read.url.href) : answer
        })
      )
    )
  })
}

/** Wait for a turn in which no other read starts, then go out with every read waiting. */
const queueRead = (url: string): Promise<CapturedResponse> =>
  new Promise((resolve) => {
    const now = Date.now()
    if (waiting.length === 0) firstWaitingAt = now
    // Widgets that mount together start their reads over a few consecutive
    // turns: each new read waits one more turn, for at most MAX_WAIT_MS.
    if (now - firstWaitingAt < MAX_WAIT_MS) {
      clearTimeout(sendTimer)
      sendTimer = setTimeout(sendWaiting, 0)
    }
    waiting = [...waiting, { url: new URL(url, location.origin), answer: resolve }]
  })

/** The address of a table's aggregate read with `query`. */
export const aggregateReadUrl = (
  table: string,
  query: Readonly<Record<string, string>>
): string => {
  const search = new URLSearchParams(query).toString()
  return `/api/tables/${table}/aggregate${search === '' ? '' : `?${search}`}`
}

/**
 * A credentialed record read, except that the reads
 * started together, in consecutive turns of the event loop, go out in one
 * `POST /api/reads`, each answered exactly as its GET would be. A read the
 * batch endpoint does not answer goes out as its GET.
 */
export function fetchBatchedRead(url: string): Promise<Response> {
  // A refusal the page's data block carries is this read's answer: nothing is sent.
  const refused = takeSeededRefusal(url)
  if (refused !== undefined) return Promise.resolve(toResponse(refused))
  const { origin, pathname } = new URL(url, location.origin)
  return origin === location.origin && isBatchableReadPath(pathname)
    ? shareRead(url)
    : fetch(url, { credentials: 'include' })
}

/**
 * The door of a system source's read, for the elements that batch: a read
 * model's read (`/api/read-models/<name>`) goes out with the page's batch, so
 * the ones a page's data block left out cost one request together. `undefined`
 * for any other endpoint, which is read as it always was.
 */
export const systemReadDoor = (
  endpoint: string | undefined
): typeof fetchBatchedRead | undefined =>
  endpoint?.startsWith('/api/read-models/') ? fetchBatchedRead : undefined

// A re-read a write asked for must not join a read sent before the write:
// forgotten on a `sovrium:refetch`, and by the write runtime before
// it reads again what a write concerns. A figure read outside the query cache
// (the sidebar badge) joins the batch after a write.
const forget = (): void => inFlight.clear()
subscribe('sovrium:refetch', forget)
pageReads.batched = fetchBatchedRead
pageReads.forget = forget
