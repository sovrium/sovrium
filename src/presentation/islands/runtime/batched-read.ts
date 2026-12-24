/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isBatchableReadPath } from '@/domain/models/api/tables/batch-read-paths'
import { subscribe } from './event-bus'
import { pageReads } from './page-write-state'
import { leftOut, readKeyOfAddress, takeSeededRefusal } from './seed-page-data'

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

/**
 * A read in flight, shared by address: how many readers still wait for it,
 * and how to stop it once none does.
 */
interface SharedRead {
  readonly answer: Promise<CapturedResponse>
  readonly stop: AbortController
  readers: number
}

const inFlight = new Map<string, SharedRead>()

/** A read sent alone, as its GET, until `signal` aborts. */
const capture = async (url: string, signal: AbortSignal): Promise<CapturedResponse> => {
  const res = await fetch(url, { credentials: 'include', signal })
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

/**
 * Rejected when `signal` aborts: the read's own query lost its reader (TanStack
 * aborts the query a newer question replaced). Raced against a shared read, it
 * gives up that reader only: the read goes on for the others.
 */
const givenUp = (signal: AbortSignal): Promise<never> =>
  new Promise((_, reject) => {
    signal.throwIfAborted()
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })

/**
 * An abort that fires once every one of `signals` has: a request several reads
 * share is given up when the last of them is, never sooner.
 */
const whenAllAborted = (signals: readonly AbortSignal[]): AbortSignal => {
  const all = new AbortController()
  let left = signals.length
  const leave = (): void => {
    left -= 1
    if (left === 0) all.abort()
  }
  signals.forEach((signal) =>
    signal.aborted ? leave() : signal.addEventListener('abort', leave, { once: true })
  )
  return all.signal
}

/** The read of `url` shared with any identical one in flight, until `signal` gives it up. */
const shareRead = (url: string, signal: AbortSignal | undefined): Promise<Response> => {
  if (signal?.aborted) return Promise.reject(signal.reason)
  const key = new URL(url, location.origin).href
  const shared = inFlight.get(key) ?? startRead(key, url)
  shared.readers += 1
  // A read with no reader to leave (a write's re-read) holds its request to the end.
  if (!signal) return shared.answer.then(toResponse)
  // The last reader to leave stops the read in the browser.
  signal.addEventListener(
    'abort',
    () => {
      shared.readers -= 1
      if (shared.readers > 0) return
      if (inFlight.get(key) === shared) inFlight.delete(key)
      shared.stop.abort()
    },
    { once: true }
  )
  return Promise.race([shared.answer, givenUp(signal)]).then(toResponse)
}

/** Send `url` with the next batch, shared under `key` while it is in flight. */
const startRead = (key: string, url: string): SharedRead => {
  const stop = new AbortController()
  const shared: SharedRead = {
    stop,
    readers: 0,
    answer: queueRead(url, stop.signal).finally(() => {
      if (inFlight.get(key) === shared) inFlight.delete(key)
    }),
  }
  // Given up by every reader, the read rejects with nobody left to hear it.
  shared.answer.catch(() => undefined)
  inFlight.set(key, shared)
  return shared
}

/** A read waiting for the end of the turn, and how to hand it its answer. */
interface WaitingRead {
  readonly url: URL
  /** Aborted once every reader of this read has left. */
  readonly signal: AbortSignal
  readonly answer: (captured: Promise<CapturedResponse>) => void
}

let waiting: WaitingRead[] = []
let firstWaitingAt = 0
let sendTimer: ReturnType<typeof setTimeout> | undefined = undefined
/** Whether the batch waiting now stays open for a read the page's data block left out. */
let waitingForOwed = false

/**
 * The longest the batch after load stays open for the reads the page's data
 * block left out, counted from the first read an island asked of the page:
 * the horizon the server's own wait uses. A widget that never asks holds
 * nobody longer; one that asks later goes alone.
 */
const OWED_WAIT_MS = 1000

/** When an island first asked a read of a page's data block, and the keys asked since. */
const askedOf = new WeakMap<Element, { readonly at: number; readonly keys: Set<string> }>()

/** The data block of the page shown (`render/page/page-data-payload.tsx`), if it carries one. */
const pageDataBlock = (): Element | null =>
  document.querySelector('script#sovrium-page-data[type="application/json"]')

/** Note that an island asked for `url`: a planned read the page's block left out is owed no longer. */
const noteAsked = (url: string): void => {
  const block = pageDataBlock()
  if (block === null) return
  const key = readKeyOfAddress(url)
  const asked = askedOf.get(block)
  if (asked === undefined) askedOf.set(block, { at: Date.now(), keys: new Set([key]) })
  else asked.keys.add(key)
}

/**
 * Whether an island of the page shown still owes a read its data block left
 * out, within {@link OWED_WAIT_MS} of the first read an island asked of it: its
 * host names a planned read (`data-planned-read`) the block left out while it
 * may still seed (`leftOut`: once the page wrote, nothing is owed), it has asked none of its planned reads yet, and its component has not
 * committed (one that committed without asking reads through another door, or
 * not at all). The plan named these reads on the hosts; nothing is worked out here.
 */
const owesLeftOutRead = (): boolean => {
  const block = pageDataBlock()
  if (block === null) return false
  const asked = askedOf.get(block)
  if (asked !== undefined && Date.now() - asked.at >= OWED_WAIT_MS) return false
  return Array.from(
    document.querySelectorAll('[data-planned-read]:not([data-island-ready])'),
    (host) => (host.getAttribute('data-planned-read') ?? '').split(' ').filter(Boolean)
  ).some((keys) => keys.some((key) => leftOut(key)) && !keys.some((key) => asked?.keys.has(key)))
}

/**
 * How often a batch kept open for a left-out read looks again whether one is
 * still owed (an island may commit without asking). A read that joins it is
 * looked at on the next turn.
 */
const OWED_LOOK_MS = 16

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
  reads: readonly WaitingRead[],
  signal: AbortSignal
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
    signal,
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
 * Answer every read waiting, together in batches. After load, while an island
 * still owes a read the page's data block left out (`owesLeftOutRead`), the
 * batch stays open for it, up to {@link OWED_WAIT_MS}: on a slow device a grid
 * and a chart start their reads hundreds of milliseconds apart. Islands
 * mounted in one pass commit from separate tasks, so while a figure is still
 * mounting the batch stays open for its read, up to {@link MAX_WAIT_MS}; with
 * nothing owed and nothing mounting it goes at once.
 */
const sendWaiting = (): void => {
  const open = Date.now() - firstWaitingAt
  waitingForOwed = open < OWED_WAIT_MS && owesLeftOutRead()
  if (waitingForOwed) {
    sendTimer = setTimeout(sendWaiting, OWED_LOOK_MS)
    return
  }
  if (open < MAX_WAIT_MS && document.querySelector(MOUNTING_FIGURE)) {
    sendTimer = setTimeout(sendWaiting, 0)
    return
  }
  // A read every reader left before it went out is not sent at all.
  const reads = waiting.filter((read) => {
    if (read.signal.aborted) read.answer(Promise.reject(read.signal.reason))
    return !read.signal.aborted
  })
  waiting = []
  Array.from({ length: Math.ceil(reads.length / BATCH_SIZE) }, (_, n) =>
    reads.slice(n * BATCH_SIZE, (n + 1) * BATCH_SIZE)
  ).forEach((batch) => {
    // The batch goes on while any of its reads has a reader, and stops once none has.
    const answered = sendBatch(batch, whenAllAborted(batch.map((read) => read.signal)))
    batch.forEach((read, n) =>
      read.answer(
        answered.then((answers) => {
          const answer = answers !== undefined && 'status' in answers ? answers : answers?.[n]
          return answer === undefined ? capture(read.url.href, read.signal) : answer
        })
      )
    )
  })
}

/** Wait for a turn in which no other read starts, then go out with every read waiting. */
const queueRead = (url: string, signal: AbortSignal): Promise<CapturedResponse> =>
  new Promise((resolve) => {
    const now = Date.now()
    if (waiting.length === 0) firstWaitingAt = now
    // Widgets that mount together start their reads over a few consecutive
    // turns: each new read waits one more turn, for at most MAX_WAIT_MS, or is
    // looked at on the next turn while the batch is open for a left-out read.
    if (now - firstWaitingAt < MAX_WAIT_MS || waitingForOwed) {
      clearTimeout(sendTimer)
      sendTimer = setTimeout(sendWaiting, 0)
    }
    waiting = [...waiting, { url: new URL(url, location.origin), signal, answer: resolve }]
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
 * batch endpoint does not answer goes out as its GET. `signal` is the read's
 * query's, required so no caller forgets it: its reader gives up when it
 * aborts, and once every reader of a request has, the request is aborted in
 * the browser, which stops it on the server. `undefined` only for a read no
 * reader can leave (a write's re-read).
 */
export function fetchBatchedRead(url: string, signal: AbortSignal | undefined): Promise<Response> {
  // Asked: a read the page's data block left out is owed by its island no longer.
  noteAsked(url)
  // A refusal the page's data block carries is this read's answer: nothing is sent.
  const refused = takeSeededRefusal(url)
  if (refused !== undefined) return Promise.resolve(toResponse(refused))
  const { origin, pathname } = new URL(url, location.origin)
  return origin === location.origin && isBatchableReadPath(pathname)
    ? shareRead(url, signal)
    : fetch(url, { credentials: 'include', signal })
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
pageReads.flush = () => {
  clearTimeout(sendTimer)
  firstWaitingAt = 0
  waitingForOwed = false
  sendWaiting()
}
