/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A request takes its turn once its body has arrived
 * (`middleware/request-admission.ts`): a body still arriving holds no turn,
 * so a slow sender never keeps a reader's page load waiting. A body that is no
 * file is judged on the way, once, before anything parses it: its size, and how
 * many whole numbers its JSON objects leave out
 * (`domain/kernel/format/json-left-out-numbers.ts`). Which rule holds a body is
 * the composition root's to say (`application/ports/contracts/request-body-rule.ts`).
 *
 * The body is read ahead of the route (`request-body-watch.ts`): the request
 * itself keeps its body whole, for whatever reads it downstream (a route's
 * parsed JSON, a form, a raw stream), and nothing is read twice from the sender. The
 * listener's guard still holds the body to its deadline and its silence rule
 * (`request-idle-guard.ts`), and the listener to its own ceiling.
 *
 * A HELD body (`kind: 'held'`) is always read to its end, or to the byte that
 * passes its limit: one declaring a larger length is refused unread. Nothing
 * past the limit is buffered.
 *
 * A FILE's body (`kind: 'file'`) is awaited only within the size of an
 * ordinary body: anything larger is written to storage as it arrives, and
 * holding it in memory to admit it would cost what streaming saves. One that
 * declares a larger length takes its turn on arrival; one of unknown length
 * (sent in chunks) is read up to that size and, past it, takes its turn at
 * once, its route refusing it or storing it. A route that writes its body to
 * storage as it arrives (a bucket upload, which bounds its own body phase, or a
 * form post carrying files, spooled and refused as they arrive) takes its turn
 * on arrival when the body's length is unknown: its work is done while the body
 * arrives, and a refusal is answered before the rest is sent.
 *
 * Memory: what is read ahead is kept for the route in one buffer, in proportion
 * to its bytes however many pieces they came in: at most the limit, plus the
 * one piece that crossed it, per arriving body. How many bodies arrive at once
 * is bounded by the listener's connections, each cut by the idle guard when it
 * falls silent or outlives its deadline. A request the listener does not watch
 * (one the server sends itself) is read on a copy of its stream.
 */

import { createFormLeftOutNumbersCounter } from '@/domain/kernel/format/form-left-out-numbers'
import { createLeftOutNumbersCounter } from '@/domain/kernel/format/json-left-out-numbers'
import { readAheadOf } from './request-body-watch'
import type { RequestBodyRule } from '@/application/ports/contracts/request-body-rule'

/**
 * What awaiting a body came to: arrived (or not awaited), its sender gone
 * first, or refused by the rule that holds it.
 */
export type BodyArrival = 'arrived' | 'gone' | 'refused'

/** One slice of the body, judged: `true` once the rest need not be read. */
type SliceJudge = (slice: Uint8Array) => boolean

/** What reading a body needs: when to stop, and what stopping or ending means. */
interface Reading {
  readonly stopsAt: SliceJudge
  readonly stopped: BodyArrival
  readonly ended: () => BodyArrival
}

/** The declared length of `request`'s body: none when it is sent in chunks. */
const declaredLengthOf = (request: Request): number | undefined => {
  const length = request.headers.get('content-length')
  return length === null ? undefined : Number(length)
}

/** Stops at the slice that carries the body past `limitBytes`. */
const pastBytes = (limitBytes: number): SliceJudge => {
  const read = { bytes: 0 }
  return (slice) => {
    read.bytes += slice.byteLength
    return read.bytes > limitBytes
  }
}

/** How a file's body is awaited, or `undefined` when it takes its turn on arrival. */
const fileReading = (
  request: Request,
  awaitedBytes: number,
  streams: boolean
): Reading | undefined => {
  const declared = declaredLengthOf(request)
  const awaited =
    declared === undefined
      ? !streams
      : Number.isInteger(declared) && declared > 0 && declared <= awaitedBytes
  return awaited
    ? { stopsAt: pastBytes(awaitedBytes), stopped: 'arrived', ended: () => 'arrived' }
    : undefined
}

/** How a held body is read: every byte counted, up to the limit or the bound. */
const heldReading = (rule: Extract<RequestBodyRule, { readonly kind: 'held' }>): Reading => {
  const tooLong = pastBytes(rule.maxBytes)
  const counters = [
    ...(rule.json ? [createLeftOutNumbersCounter()] : []),
    ...(rule.urlEncoded ? [createFormLeftOutNumbersCounter()] : []),
  ]
  return {
    stopsAt: (slice) => tooLong(slice) || counters.some((counter) => counter.take(slice)),
    stopped: 'refused',
    ended: () => (counters.some((counter) => counter.isOver()) ? 'refused' : 'arrived'),
  }
}

/** A body read ahead of its route: its next part (none at its end), and how to let go of it early. */
interface AheadReader {
  readonly next: () => Promise<Uint8Array | undefined>
  readonly letGo: () => void
}

/**
 * Read `ahead` to its end, or until a slice stops it or `state` says its
 * request has gone. A loop, not a recursion: a body sent in many tiny chunks
 * must not build one pending frame per chunk.
 */
const drain = async (
  ahead: AheadReader,
  reading: Reading,
  state: { readonly gone: boolean }
): Promise<BodyArrival> => {
  while (!state.gone) {
    const slice = await ahead.next()
    if (slice === undefined) return reading.ended()
    if (reading.stopsAt(slice)) {
      ahead.letGo()
      return reading.stopped
    }
  }
  return 'gone'
}

/** A reader over a copy of `request`'s body, `undefined` when it has been read already. */
const copyOf = (request: Request): AheadReader | undefined => {
  try {
    const copy = request.clone().body?.getReader()
    if (copy === undefined) return undefined
    return {
      next: async () => (await copy.read()).value,
      letGo: () => void copy.cancel().catch(() => undefined),
    }
  } catch {
    // A body already read is whole: nothing to wait for.
    return undefined
  }
}

/** How `request`'s body is read ahead of its route, which still reads it whole. */
const aheadOf = (request: Request): AheadReader | undefined => {
  const ahead = request.bodyUsed ? undefined : readAheadOf(request)
  return ahead === undefined ? copyOf(request) : { next: ahead.next, letGo: () => undefined }
}

/** Settles when `gone` aborts, until `stop` is called. */
const leaving = (gone: AbortSignal) => {
  const listening: { stop: () => void } = { stop: () => undefined }
  const left = new Promise<BodyArrival>((resolve) => {
    const onGone = (): void => resolve('gone')
    gone.addEventListener('abort', onGone, { once: true })
    listening.stop = () => gone.removeEventListener('abort', onGone)
  })
  return { left, stop: () => listening.stop() }
}

/** Read `request`'s body ahead as `reading` says, or until `gone` aborts. */
const readUntil = async (
  request: Request,
  reading: Reading,
  gone: AbortSignal
): Promise<BodyArrival> => {
  const ahead = aheadOf(request)
  if (ahead === undefined) return 'arrived'
  const leave = leaving(gone)
  const state = { gone: false }
  const arrived = drain(ahead, reading, state).catch((): BodyArrival => 'arrived')
  const outcome = await Promise.race([arrived, leave.left])
  leave.stop()
  if (outcome === 'gone') {
    // Read no further: nothing more of it is kept.
    state.gone = true
    ahead.letGo()
  }
  return outcome
}

/**
 * Wait until `request`'s body has arrived in full and passed `rule`, or until
 * `gone` aborts (see the module note). A body that fails to arrive is the
 * route's to answer: it counts as arrived here, and no route can parse it.
 */
export const bodyArrival = async (
  request: Request,
  rule: RequestBodyRule,
  gone: AbortSignal,
  streams = false
): Promise<BodyArrival> => {
  if (request.body === null) return 'arrived'
  if (rule.kind === 'held' && (declaredLengthOf(request) ?? 0) > rule.maxBytes) return 'refused'
  const reading =
    rule.kind === 'held' ? heldReading(rule) : fileReading(request, rule.awaitedBytes, streams)
  if (reading === undefined) return 'arrived'
  return gone.aborted ? 'gone' : readUntil(request, reading, gone)
}
