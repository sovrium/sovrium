/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The stream of security events to the operator's SIEM
 * (`SOVRIUM_SECURITY_EVENTS_SYSLOG`, `SOVRIUM_SECURITY_EVENTS_OTLP_ENDPOINT`).
 *
 * Delivery never holds a request: {@link publishSecurityEvent} offers the event
 * to an in-memory queue of at most {@link QUEUE_CAPACITY} events and returns.
 * When the queue is full the OLDEST event is dropped (the newest are what an
 * investigation needs), and each one dropped is counted. A background fiber
 * takes the queue in batches and sends each batch to every destination, each
 * send under its own abort timeout; a send that fails is logged once with its
 * cause and the number of events dropped so far, and the stream goes on.
 *
 * The stream is a resource with the server's lifetime (standing rule E3):
 * {@link SecurityEventStreamLive} acquires the queue and its fiber when the
 * domain runtime builds and, on release, flushes what is queued within
 * {@link FLUSH_BOUND_MS} before letting go. Each runtime owns its own
 * publisher, the {@link SecurityEventPublisher} service of that runtime: the
 * emitters outside an Effect (the Better Auth hooks, the account gate) read it
 * from the runtime's context they were built with, the audit store from the
 * context it runs in. Two servers in one process never share one, and with no
 * destination set the service is the no-op default.
 *
 * The destinations are the operator's own endpoints, so they are reached as
 * configured, outside the egress allow-list (as the AI provider and the mail
 * server are). TLS verification stays on. The OTLP headers are a secret: they
 * are sent and never logged.
 */

import { lookup } from 'node:dns/promises'
import { Context, Data, Effect, Layer, Queue } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  parseSecurityEventsConfig,
  type SecurityEventsOtlp,
  type SecurityEventsSyslog,
} from '@/domain/models/process-env/telemetry/security-events'
import { withFetchTimeout } from '@/infrastructure/egress/with-fetch-timeout'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { securityEventOf, type SecurityEvent, type SecurityEventInput } from './security-event'
import { octetCounted, otlpLogsBody, syslogMessage } from './security-event-wire'

/** The most events held while the destination is slow or down. */
export const QUEUE_CAPACITY = 1000
/** The most events one send carries. */
const BATCH_SIZE = 100
/** How long one send may take before it is aborted. */
const SEND_TIMEOUT_MS = 5000
/** How long the release waits to flush what is still queued. */
const FLUSH_BOUND_MS = 3000

/** A batch the destination did not take. */
class SecurityEventDeliveryError extends Data.TaggedError('SecurityEventDeliveryError')<{
  readonly cause: unknown
}> {}

/** One runtime's publisher: whether a destination is set, and how an event is offered. */
export interface SecurityEventPublisherShape {
  readonly streaming: boolean
  /** Offer one event, without waiting. Only the allow-listed fields of `input` are read. */
  readonly publish: (input: SecurityEventInput) => void
}

/** The publisher of a runtime that streams nothing. */
const NO_STREAM: SecurityEventPublisherShape = { streaming: false, publish: () => undefined }

/** Events raised outside any runtime's publisher while the environment names a destination. */
const outsideRuntime = { dropped: 0 }

/**
 * The publisher of an emitter that holds no runtime's: when the process's
 * environment names a destination, each event it raises is counted as dropped
 * and logged (the first, then every hundredth), never lost uncounted.
 */
export const OUTSIDE_RUNTIME_PUBLISHER: SecurityEventPublisherShape = {
  streaming: false,
  publish: () => {
    const reading = parseSecurityEventsConfig(process.env)
    if (!reading.ok || (reading.syslog === undefined && reading.otlp === undefined)) return
    outsideRuntime.dropped += 1
    if (outsideRuntime.dropped % 100 === 1) {
      logWarning('[security-events] an event raised outside a server runtime was dropped', {
        dropped: String(outsideRuntime.dropped),
      })
    }
  },
}

/** How many events {@link OUTSIDE_RUNTIME_PUBLISHER} has counted as dropped in this process. */
export const droppedOutsideRuntime = (): number => outsideRuntime.dropped

/**
 * The security-event publisher of the runtime an Effect runs in: the no-op one
 * unless the runtime's environment names a destination
 * ({@link SecurityEventStreamLive}); outside any runtime built with the stream,
 * the one counting what it is handed as dropped.
 */
export const SecurityEventPublisher = Context.Reference<SecurityEventPublisherShape>(
  'sovrium/SecurityEventPublisher',
  { defaultValue: () => OUTSIDE_RUNTIME_PUBLISHER }
)

/**
 * The publisher a runtime's resolved services hold; without one (no context, or
 * a runtime built without the stream), the one counting events as dropped.
 */
export const securityEventPublisherOf = (
  context: Context.Context<never> | undefined
): SecurityEventPublisherShape =>
  context === undefined
    ? OUTSIDE_RUNTIME_PUBLISHER
    : Context.getOrElse(context, SecurityEventPublisher, () => OUTSIDE_RUNTIME_PUBLISHER)

/** Send a batch to the OTLP/HTTP logs endpoint, under an abort timeout. */
const sendOtlp = async (otlp: SecurityEventsOtlp, events: readonly SecurityEvent[]) => {
  const response = await withFetchTimeout(
    otlp.url,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...otlp.headers },
      body: otlpLogsBody(events),
    },
    SEND_TIMEOUT_MS
  )
  if (!response.ok) throw new Error(`the OTLP endpoint answered ${response.status}`)
}

/** The destination's host as a socket names it: an IPv6 literal without its brackets. */
const bareHost = (syslog: SecurityEventsSyslog): string => syslog.host.replace(/^\[|\]$/g, '')

/** What a stream send writes into: Bun's socket, as far as this module uses it. */
interface StreamSocket {
  readonly write: (data: Uint8Array) => number
  readonly flush: () => void
  readonly end: () => void
}

/**
 * Send a batch over a stream transport (TCP, TLS), octet-counted, on one
 * connection, settling only once every byte is written:
 *
 *  - over TLS nothing is written before the handshake is done, and a failed
 *    handshake fails the batch;
 *  - a write the socket takes in part is completed on `drain` before the send
 *    settles, so a message is never cut; a refused write fails the batch;
 *  - a send that times out ends its socket (a socket that opens after the
 *    timeout is ended as it opens) and clears its timer, leaving nothing behind.
 *
 * A failure rejects, so the batch counts as dropped (`deliver`).
 */
export const sendStream = (
  syslog: SecurityEventsSyslog,
  events: readonly SecurityEvent[],
  // A unit test trusts its own certificate and shortens the wait; the product passes neither.
  options: { readonly ca?: string; readonly timeoutMs?: number } = {}
) =>
  new Promise<void>((resolve, reject) => {
    const payload = Buffer.from(
      events.map((event) => octetCounted(syslogMessage(event))).join(''),
      'utf8'
    )
    const send = streamSend(payload, options.timeoutMs ?? SEND_TIMEOUT_MS, (error) =>
      error === undefined
        ? resolve()
        : reject(error instanceof Error ? error : new Error(String(error)))
    )
    const tls = syslog.transport === 'tls'
    Bun.connect({
      hostname: bareHost(syslog),
      port: syslog.port,
      tls: tls && options.ca !== undefined ? { ca: options.ca } : tls,
      socket: send.handlers(syslog.transport === 'tls'),
    }).then(send.opened, send.finish)
  })

/** One stream send's state: what is written, its timer, its socket, and how it settles. */
const streamSend = (payload: Buffer, timeoutMs: number, settle: (error?: unknown) => void) => {
  let sent = 0
  let settled = false
  let socket: StreamSocket | undefined
  const finish = (error?: unknown): void => {
    if (settled) return
    settled = true
    clearTimeout(timer)
    socket?.end()
    settle(error)
  }
  const timer = setTimeout(() => finish(new Error('the syslog connection timed out')), timeoutMs)
  const writeRest = (target: StreamSocket): void => {
    if (settled) return
    const written = target.write(payload.subarray(sent))
    if (written < 0) return finish(new Error('the syslog connection refused the write'))
    sent += written
    if (sent < payload.length) return undefined // the rest goes on `drain`
    target.flush()
    return finish()
  }
  const handlers = (tls: boolean) => ({
    open: (opened: StreamSocket) => {
      socket = opened
      if (!tls) writeRest(opened)
    },
    handshake: (opened: StreamSocket, success: boolean, error: Error | null) =>
      success ? writeRest(opened) : finish(error ?? new Error('the TLS handshake failed')),
    drain: (opened: StreamSocket) => writeRest(opened),
    data: () => undefined,
    error: (_opened: StreamSocket, error: Error) => finish(error),
    close: () => {
      if (sent < payload.length) finish(new Error('the syslog connection closed mid-batch'))
    },
    connectError: (_opened: StreamSocket, error: Error) => finish(error),
  })
  /** The socket as `connect` resolves it: one that opened after a timeout is let go at once. */
  const opened = (target: StreamSocket): void => {
    socket = target
    if (settled) target.end()
  }
  return { handlers, opened, finish }
}

/**
 * Resolve a host name within `timeoutMs`: a resolver that does not answer
 * fails the batch (counted as dropped) rather than holding the delivery fiber.
 */
export const boundedLookup = (
  host: string,
  timeoutMs: number,
  resolve: (host: string) => Promise<{ readonly address: string; readonly family: number }> = lookup
): Promise<{ readonly address: string; readonly family: number }> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`resolving ${host} timed out`)), timeoutMs)
  })
  return Promise.race([resolve(host), expired]).finally(() => clearTimeout(timer))
}

/**
 * Send a batch over UDP, one datagram per message. A destination named by its
 * host name is resolved when sending, as `tcp://` and `tls://` are, and the
 * socket is opened in the family of the address it resolved to. A datagram
 * the socket does not take fails the batch.
 */
const sendDatagrams = async (syslog: SecurityEventsSyslog, events: readonly SecurityEvent[]) => {
  const { address, family } = await boundedLookup(bareHost(syslog), SEND_TIMEOUT_MS)
  const socket = await Bun.udpSocket({ hostname: family === 6 ? '::' : '0.0.0.0' })
  try {
    const refused = events.filter(
      (event) => !socket.send(syslogMessage(event), syslog.port, address)
    ).length
    if (refused > 0) throw new Error(`${refused} syslog datagram(s) were not sent`)
  } finally {
    socket.close()
  }
}

/** Send a batch to the syslog destination. */
const sendSyslog = (syslog: SecurityEventsSyslog, events: readonly SecurityEvent[]) =>
  syslog.transport === 'udp' ? sendDatagrams(syslog, events) : sendStream(syslog, events)

interface Destinations {
  readonly syslog: SecurityEventsSyslog | undefined
  readonly otlp: SecurityEventsOtlp | undefined
}

/** Send one batch to every destination; a failure is logged, never thrown. */
const deliver =
  (destinations: Destinations, dropped: { count: number }) =>
  (events: readonly SecurityEvent[]): Effect.Effect<void> => {
    const sends = [
      ...(destinations.otlp === undefined ? [] : [() => sendOtlp(destinations.otlp!, events)]),
      ...(destinations.syslog === undefined
        ? []
        : [() => sendSyslog(destinations.syslog!, events)]),
    ]
    return Effect.forEach(sends, (send) =>
      Effect.tryPromise({
        try: send,
        catch: (cause) => new SecurityEventDeliveryError({ cause }),
      }).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => {
            dropped.count += events.length
            logError('[security-events] a batch could not be delivered', cause, {
              events: String(events.length),
              dropped: String(dropped.count),
            })
          })
        ),
        // effect-swallow: an unreachable SIEM must never stop the server or a request; the loss is logged and counted above.
        Effect.ignore
      )
    ).pipe(Effect.asVoid)
  }

/**
 * The stream for the configured destinations: the queue, the delivery fiber,
 * the registered publisher, and the flush on release. Nothing at all when no
 * destination is set.
 */
const acquireStream = (destinations: Destinations) =>
  Effect.gen(function* () {
    const queue = yield* Queue.sliding<SecurityEvent>(QUEUE_CAPACITY)
    const dropped = { count: 0 }
    const send = deliver(destinations, dropped)
    const publish = (event: SecurityEvent): void => {
      if (Queue.sizeUnsafe(queue) >= QUEUE_CAPACITY) {
        dropped.count += 1
        if (dropped.count % 100 === 1) {
          logWarning('[security-events] the queue is full; the oldest events are dropped', {
            dropped: String(dropped.count),
          })
        }
      }
      Queue.offerUnsafe(queue, event)
    }
    yield* Effect.forkScoped(
      Effect.forever(Effect.flatMap(Queue.takeBetween(queue, 1, BATCH_SIZE), send))
    )
    yield* Effect.addFinalizer(() =>
      Queue.clear(queue).pipe(
        Effect.flatMap((rest) => (rest.length === 0 ? Effect.void : send(rest))),
        Effect.timeout(FLUSH_BOUND_MS),
        // effect-swallow: a flush that cannot finish within its bound must not hold the shutdown; what it could not send is lost by design.
        Effect.ignore
      )
    )
    return {
      streaming: true,
      publish: (input: SecurityEventInput) => publish(securityEventOf(input)),
    } satisfies SecurityEventPublisherShape
  })

/**
 * The security-event stream of one server, read from the environment once.
 * A value that cannot be read is refused at start by the operator-env check
 * (`validate-security-events-env.ts`), so here it reads as no destination.
 */
export const SecurityEventStreamLive = Layer.effect(
  SecurityEventPublisher,
  Effect.flatMap(ProcessEnv, (env) => {
    // The environment the domain runtime hands this server, never the process's own.
    const reading = parseSecurityEventsConfig(env)
    if (!reading.ok || (reading.syslog === undefined && reading.otlp === undefined)) {
      return Effect.succeed(NO_STREAM)
    }
    return acquireStream({ syslog: reading.syslog, otlp: reading.otlp })
  })
)
