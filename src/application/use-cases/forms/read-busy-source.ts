/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One read of one of the host's calendars: its feed fetched through the
 * guarded egress, then read as busy intervals.
 *
 * The request is a `GET` with no cookie and no credential (the address is
 * the credential); only a host and port `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`
 * lists may be private or loopback, whatever `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`
 * says; every redirect hop is judged by the same rule; one deadline covers
 * every hop and the body; the body is read up to 5 MiB, past which nothing
 * of it is used. A failure is a value, never an error: the caller decides
 * what an unavailable calendar means.
 *
 * Nothing here logs, and no span attribute names the address or the body.
 */

import { Effect } from 'effect'
import { OutboundHttp, outboundText } from '@/application/ports/services/outbound-http'
import {
  beginBusyRead,
  continueBusyRead,
  type BusyReadFailure,
  type BusyReadResult,
  type BusyReadStep,
} from '@/domain/kernel/format/icalendar-busy'
import {
  BUSY_READ_DEADLINE_MS,
  BUSY_READ_MAX_BYTES,
  busyReadAddress,
  busyRefusalFailure,
  isCalendarType,
  opensACalendar,
  type BusySourceFailure,
  type BusySourceRead,
} from '@/domain/models/app/forms/form-appointment-busy-service'
import type { OutboundResponse } from '@/application/ports/services/outbound-http'

const failed = (failure: BusySourceFailure): BusySourceRead => ({ ok: false, failure })

/** A transport failure: the deadline aborted it, or the host could not be reached. */
const transportFailure = (cause: unknown): BusySourceRead => {
  const name =
    typeof cause === 'object' && cause !== null && 'name' in cause ? String(cause.name) : ''
  return failed({
    kind: name === 'AbortError' || name === 'TimeoutError' ? 'timed-out' : 'unreachable',
  })
}

/** A reader's failure in a read's words: past 250,000 lines, the feed is larger than its bound. */
const READ_FAILURES: Readonly<Record<BusyReadFailure, BusySourceFailure>> = {
  'not-a-calendar': { kind: 'not-a-calendar' },
  'too-many-lines': { kind: 'too-large' },
  'too-many-components': { kind: 'too-many-events' },
  'too-many-dates': { kind: 'too-many-dates' },
  'too-many-busy-times': { kind: 'too-many-busy-times' },
}

/** A read driven step by step, leaving the event loop to other work between two steps. */
const readYielding = (step: BusyReadStep): Effect.Effect<BusyReadResult> =>
  step.done
    ? Effect.succeed(step.result)
    : Effect.flatMap(Effect.yieldNow, () => readYielding(continueBusyRead(step.state)))

/** Why the answer is not one to read, if it is not. */
const answerRefusal = (response: OutboundResponse): BusySourceFailure | undefined => {
  if (response.status !== 200) return { kind: 'answered', status: response.status }
  if (response.truncated) return { kind: 'too-large' }
  return isCalendarType(response.headers.get('content-type'))
    ? undefined
    : { kind: 'not-a-calendar-type' }
}

/**
 * The answer read as busy times, or the first rule it breaks. The read
 * yields between its chunks, so a large calendar never holds the server.
 */
const answerRead = (
  response: OutboundResponse,
  read: { readonly zone: string; readonly window: { readonly from: number; readonly to: number } }
): Effect.Effect<BusySourceRead> => {
  const refused = answerRefusal(response)
  if (refused !== undefined) return Effect.succeed(failed(refused))
  const body = outboundText(response)
  if (!opensACalendar(body)) return Effect.succeed(failed({ kind: 'not-a-calendar' }))
  // Begun at once, so no closure holds the body: each step holds only what is left to read.
  return Effect.map(readYielding(beginBusyRead(body, read)), (result) =>
    result.ok
      ? {
          ok: true,
          intervals: result.intervals,
          unreadRules: result.unreadRules,
          malformed: result.malformed,
        }
      : failed(READ_FAILURES[result.reason])
  )
}

/**
 * Read the busy times at `address` (already resolved from its variable),
 * kept within `window`, a floating time read in `zone`.
 */
export const readBusySource = (input: {
  readonly address: string
  readonly zone: string
  readonly window: { readonly from: number; readonly to: number }
}): Effect.Effect<BusySourceRead, never, OutboundHttp> => {
  const address = busyReadAddress(input.address)
  if (!address.ok) return Effect.succeed(failed({ kind: 'address-refused' }))
  return OutboundHttp.use(({ guardedFetch }) =>
    guardedFetch(
      address.url,
      {
        method: 'GET',
        headers: { Accept: 'text/calendar, text/plain;q=0.5' },
        credentials: 'omit',
      },
      {
        timeoutMs: BUSY_READ_DEADLINE_MS,
        maxBodyBytes: BUSY_READ_MAX_BYTES,
        wholeDeadline: true,
        listedPrivateHostsOnly: true,
      }
    )
  ).pipe(
    Effect.flatMap((sent) =>
      sent.ok
        ? answerRead(sent.response, input)
        : Effect.succeed(failed(busyRefusalFailure(sent.message)))
    ),
    Effect.catchTag('OutboundTransportError', ({ cause }) =>
      Effect.succeed(transportFailure(cause))
    ),
    Effect.withSpan('forms.read-busy-source')
  )
}
