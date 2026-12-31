/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /api/forms/:name/address-suggestions?q=` — the suggestions an address
 * question offers, asked of the operator's geocoder (`GEOCODER_URL`) by this
 * server, so the respondent's browser never contacts it.
 *
 * - **404** for a form that does not exist, that its gates refuse this caller
 *   (a draft, a country rule, a role expiry, its access rule, its password:
 *   the same gate its own submission passes), that takes no answers now (past
 *   its closing time, before its opening time, at its answer cap), that asks
 *   no address with suggestions, or whose operator named no geocoder. The
 *   geocoder is not asked.
 * - **400** for a typed text shorter than 3 or longer than 200 characters,
 *   measured without its surrounding spaces, which it is forwarded without.
 * - Every answer carries `Cache-Control: no-store`.
 * - **429** with `Retry-After` past 30 lookups a minute from one client address
 *   on one form; another form keeps its own count.
 * - **503** with one fixed body for every failure of the geocoder: never its
 *   address, its status or its words. The reason goes to the operator's log,
 *   without the typed text.
 */

import { Context, Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { ServerEnv } from '@/application/ports/services/server-env'
import {
  addressSuggestionsProgram,
  type AddressLookup,
} from '@/application/use-cases/forms/address-suggestions-program'
import { hasReachedSubmissionCap } from '@/application/use-cases/forms/submit-form-ledger'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { ApiErrorCode } from '@/domain/models/api/error'
import {
  addressSuggestionsQuerySchema,
  addressSuggestionsResponseSchema,
  addressSuggestionsUnavailableSchema,
} from '@/domain/models/api/forms/forms'
import { evaluateAvailabilityWindow } from '@/domain/models/app/forms/form-availability-flow'
import { geocoderUrlOf } from '@/domain/models/process-env/geocoder'
import { logWarning } from '@/infrastructure/logging/logger'
import { publishedDomainContext } from '@/infrastructure/logging/request-effect'
import {
  createSlidingWindowLimiter,
  type SlidingWindowLimiter,
} from '@/infrastructure/process/sliding-window-limiter'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import { errorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import { rateLimitedResponse } from '@/presentation/api/runtime/rate-limit-response'
import { evaluateFormAccessForRequest } from './access-gate'
import { registerBookingRoutes } from './booking-routes'
import { servedFormOf } from './draft-form-gate'
import { runFormProgram } from './form-program'
import { registerFormResultPages } from './quiz-result-handler'
import type { FormRenderers } from './form-renderers'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context as HonoContext, Hono } from 'hono'

/** 30 lookups a minute from one client address on one form. */
const LOOKUP_WINDOW = { windowMs: 60_000, maxRequests: 30 } as const

/** The one body every geocoder failure is answered with. */
const UNAVAILABLE = decodeSafe(addressSuggestionsUnavailableSchema)(
  errorBody({
    error: 'address_suggestions_unavailable',
    message: 'Address suggestions are unavailable.',
    code: ApiErrorCode.SERVICE_UNAVAILABLE,
  })
)

/**
 * Lookups by form and client address, per running server: held by the
 * server's own services, which a reload keeps, so a restart starts with none.
 */
const lookupsByServer = new WeakMap<object, SlidingWindowLimiter>()

/** The holder of a request served outside a server's services: this process. */
const OUTSIDE_A_SERVER = {}

const lookupsOf = (c: HonoContext): SlidingWindowLimiter => {
  const services = publishedDomainContext(c)
  const server = services === undefined ? OUTSIDE_A_SERVER : Context.get(services, ServerEnv)
  const known = lookupsByServer.get(server)
  if (known !== undefined) return known
  const fresh = createSlidingWindowLimiter()
  lookupsByServer.set(server, fresh)
  return fresh
}

/** The countries the form's first address question with suggestions narrows to, or nothing. */
const suggestingAddressOf = (
  form: Readonly<Form>
): { readonly countries?: ReadonlyArray<string> } | undefined => {
  const question = form.fields.find(
    (field) =>
      field.kind === 'standalone' &&
      field.inputType === 'address' &&
      field.address?.autocomplete === true
  )
  if (question?.kind !== 'standalone') return undefined
  const countries = question.address?.countries
  return countries === undefined ? {} : { countries }
}

/** The form's language: a `lang` the app declares, else its default, else English. */
const languageOf = (c: HonoContext, app: Readonly<App>): string => {
  const asked = c.req.query('lang')
  const declared = (app.languages?.supported ?? []).some((language) => language.code === asked)
  return (declared ? asked : undefined) ?? app.languages?.default ?? 'en'
}

/**
 * Whether the form takes answers now: its page draws its closed notice
 * instead of its questions past `closesAt`, before `opensAt` and at its
 * `maxSubmissions` cap, and its suggestions answer as a missing form's do.
 */
const takesAnswers = (form: Readonly<Form>) =>
  evaluateAvailabilityWindow(form.availability, Date.now()).kind === 'open'
    ? Effect.map(hasReachedSubmissionCap(form), (full) => !full)
    : Effect.succeed(false)

/** The form this caller may ask suggestions of, the same gate its submission passes; or none. */
const suggestingFormOf = (c: HonoContext, app: Readonly<App>, name: string) =>
  Effect.gen(function* () {
    const form = yield* servedFormOf(c, app, name)
    if (form === undefined || suggestingAddressOf(form) === undefined) return undefined
    if (!(yield* takesAnswers(form))) return undefined
    const { decision } = yield* evaluateFormAccessForRequest(c, form, app)
    return decision.kind === 'allow' ? form : undefined
  })

/**
 * The 503 every failure gets. Its reason, and the transport error's class
 * when there is one, go to the operator's log on one warning line: no stack
 * trace, never the typed text, and nothing to the error tracker. Thirty
 * lookups a minute per address and form bound how often it is written.
 */
const unavailable = (
  c: HonoContext,
  failure: { readonly reason: string; readonly errorClass?: string }
): Response => {
  logWarning(`[forms] address suggestions are unavailable: ${failure.reason}`, {
    'sovrium.form.name': c.req.param('name') ?? '',
    ...(failure.errorClass === undefined ? {} : { 'error.type': failure.errorClass }),
  })
  return c.json(UNAVAILABLE.success ? UNAVAILABLE.data : {}, 503)
}

/** The lookup one request asks, once its form and its text are accepted. */
const lookupFor = (
  c: HonoContext,
  app: Readonly<App>,
  form: Readonly<Form>,
  asked: { readonly endpoint: string; readonly query: string }
): AddressLookup => ({
  ...asked,
  language: languageOf(c, app),
  ...suggestingAddressOf(form),
})

/** `GET /api/forms/:name/address-suggestions?q=` */
export const handleAddressSuggestions = (c: HonoContext, app: App): Promise<Response> => {
  // Every answer is this caller's, of this instant: no cache keeps one.
  c.header('Cache-Control', 'no-store')
  return runFormProgram(
    c,
    Effect.gen(function* () {
      const endpoint = geocoderUrlOf(yield* ProcessEnv)
      const form =
        endpoint === undefined
          ? undefined
          : yield* suggestingFormOf(c, app, c.req.param('name') ?? '')
      if (endpoint === undefined || form === undefined) return notFound(c)
      // Measured and forwarded without its surrounding spaces.
      const query = decodeSafe(addressSuggestionsQuerySchema)({
        q: (c.req.query('q') ?? '').trim(),
      })
      if (!query.success) {
        return c.json(
          errorBody({
            error: 'address_query_length',
            message: 'Type from 3 to 200 characters.',
            code: ApiErrorCode.VALIDATION_ERROR,
          }),
          400
        )
      }
      const decision = lookupsOf(c).consume(
        `${form.name}\u0000${getRequestRateLimitKey(c)}`,
        LOOKUP_WINDOW
      )
      if (decision.limited) return rateLimitedResponse(c, decision.retryAfter)
      const result = yield* addressSuggestionsProgram(
        lookupFor(c, app, form, { endpoint, query: query.data.q })
      ).pipe(Effect.result)
      if (result._tag === 'Failure') return unavailable(c, result.failure)
      const answer = decodeSafe(addressSuggestionsResponseSchema)({ suggestions: result.success })
      return answer.success
        ? c.json(answer.data, 200)
        : unavailable(c, { reason: 'the suggestions broke their contract' })
    })
  )
}

/** A form's result pages, the address suggestions its address questions ask, and its bookings. */
export const registerFormReadPages = (
  honoApp: Hono,
  app: App,
  renderers: Readonly<FormRenderers>
): void => {
  registerFormResultPages(honoApp, app, renderers)
  honoApp.get('/api/forms/:name/address-suggestions', (c) => handleAddressSuggestions(c, app))
  registerBookingRoutes(honoApp, app, renderers)
}
