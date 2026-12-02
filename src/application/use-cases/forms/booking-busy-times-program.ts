/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The busy times an appointment question's slots are judged against: every
 * source of its `busyTimes`, each address resolved from its variable on the
 * server, read through the per-process copy (`BusyTimesCache`).
 *
 * A source that cannot be read and has no usable copy is unavailable: under
 * `whenUnavailable: close` (the default) the question offers and books
 * nothing ({@link BookingTimesUnavailableError}); under `open` its busy times
 * are ignored and the other sources still apply.
 */

import { Data, Effect } from 'effect'
import { BusyTimesCache, type BusyCopyRequest } from '@/application/ports/services/busy-times-cache'
import { OutboundHttp } from '@/application/ports/services/outbound-http'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import { buildEnvLookup, resolveSecretInString } from '@/domain/models/app/env-reference-service'
import {
  BUSY_TIMES_REFRESH_MS,
  busySourceKey,
  busyWindowOf,
  type BusySourceRead,
} from '@/domain/models/app/forms/form-appointment-busy-service'
import { appointmentRulesOf } from '@/domain/models/app/forms/form-appointment-slot-service'
import { serverNow } from '@/domain/models/process-env/dev-clock'
import { readBusySource } from './read-busy-source'
import type { App } from '@/domain/models/app'
import type { AppointmentField } from '@/domain/models/app/forms/fields/appointment'
import type { BusySpan } from '@/domain/models/app/forms/form-appointment-slot-service'

/** The most sources a question names: every one is read at once. */
const MAX_BUSY_SOURCES = 5

/** No time can be offered or booked: a calendar the question reads cannot be read now. */
export class BookingTimesUnavailableError extends Data.TaggedError(
  'BookingTimesUnavailableError'
) {}

/** The question whose busy times are read, and the app's variables its sources name. */
export interface BusyQuestion {
  readonly formName: string
  readonly field: AppointmentField
  readonly env: App['env']
}

/** One read of each source, bound to its address; never fails. */
const sourceRequests = (
  question: BusyQuestion,
  context: {
    readonly purpose: BusyCopyRequest['purpose']
    readonly processEnv: ProcessEnvShape
    readonly http: OutboundHttp['Service']
  }
): readonly BusyCopyRequest[] => {
  const { field } = question
  const rules = appointmentRulesOf(field)
  const sources = field.busyTimes?.sources ?? []
  if (rules === undefined) return []
  const lookup = buildEnvLookup(question.env, context.processEnv)
  return sources.map((source) => {
    const label = { form: question.formName, question: field.name, source: source.name }
    const address = resolveSecretInString(source.url, lookup)
    const read: Effect.Effect<BusySourceRead> =
      address === ''
        ? Effect.succeed({ ok: false, failure: { kind: 'variable-empty' } })
        : readBusySource({
            address,
            zone: rules.zoneName,
            window: busyWindowOf(rules, serverNow(context.processEnv).getTime()),
          }).pipe(Effect.provideService(OutboundHttp, context.http))
    return {
      key: busySourceKey(label, address),
      label,
      refreshMs: BUSY_TIMES_REFRESH_MS,
      purpose: context.purpose,
      whenUnavailable: field.busyTimes?.whenUnavailable ?? 'close',
      read,
    }
  })
}

const requestsFor = (question: BusyQuestion, purpose: BusyCopyRequest['purpose']) =>
  Effect.gen(function* () {
    const processEnv = yield* ProcessEnv
    const http = yield* OutboundHttp
    return sourceRequests(question, { purpose, processEnv, http })
  })

/**
 * The busy times of a question, every source's, for a slots read (`view`)
 * or for a booking or a move (`confirm`, which reads each source again). An
 * unavailable source under `close` fails with
 * {@link BookingTimesUnavailableError}.
 */
export const readBusyTimes = (question: BusyQuestion, purpose: BusyCopyRequest['purpose']) =>
  Effect.gen(function* () {
    if (question.field.busyTimes === undefined) return [] as readonly BusySpan[]
    const cache = yield* BusyTimesCache
    const requests = yield* requestsFor(question, purpose)
    const lookups = yield* Effect.forEach(requests, (request) => cache.copyOf(request), {
      concurrency: MAX_BUSY_SOURCES,
    })
    const closed = lookups.some(
      (lookup, index) => lookup.kind === 'none' && requests[index]?.whenUnavailable === 'close'
    )
    if (closed) return yield* new BookingTimesUnavailableError()
    return lookups.flatMap((lookup) => (lookup.kind === 'copy' ? lookup.intervals : []))
  }).pipe(Effect.withSpan('forms.read-busy-times', { attributes: { form: question.formName } }))

/**
 * Start a background read of every busy-times source of every form of the
 * app, so the first visitor rarely waits: at a server's start and at each
 * reload. Never waits and never fails.
 */
export const prefetchBusyTimes = Effect.fn('forms.prefetch-busy-times')(function* (
  app: Readonly<App>
) {
  const cache = yield* BusyTimesCache
  const questions = (app.forms ?? []).flatMap((form) =>
    form.fields.flatMap((field) =>
      field.kind === 'appointment' && field.busyTimes !== undefined
        ? [{ formName: form.name, field, env: app.env }]
        : []
    )
  )
  const requests = yield* Effect.forEach(questions, (question) => requestsFor(question, 'view'))
  yield* Effect.forEach(requests.flat(), (request) => cache.prefetch(request), { discard: true })
})
