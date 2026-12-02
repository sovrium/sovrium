/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An address question's suggestions, asked of the operator's geocoder on the
 * respondent's behalf, so her browser never contacts it.
 *
 * The lookup leaves through the guarded egress: listed private hosts only
 * (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`; the global lift does not open it),
 * no redirect followed, one 3-second deadline for the whole exchange. It
 * carries the typed text and the form's settings, an `Accept` and a fixed
 * `User-Agent`, and nothing of the caller: no cookie, no `Authorization`, no
 * `Referer`, no forwarded address, no trace header, not her own user agent or
 * languages. Every failure is one error whose reason is for the operator's
 * log, never for the caller, and never holds the typed text.
 */

import { Data, Effect } from 'effect'
import { OutboundHttp, outboundText } from '@/application/ports/services/outbound-http'
import {
  addressLookupUrl,
  isJsonMediaType,
  readGeocoderAnswer,
  type AddressSuggestionParts,
} from '@/domain/models/app/forms/form-address-suggestion-service'

/** The geocoder could not be asked, did not answer in time, or answered no list. */
export class AddressSuggestionsUnavailableError extends Data.TaggedError(
  'AddressSuggestionsUnavailableError'
)<{
  /** Why, for the operator's log: never the typed text, never sent to the caller. */
  readonly reason: string
  /** The class of the transport error the exchange failed with, when it failed with one. */
  readonly errorClass?: string
}> {}

/** The class of a transport error: its tag, else its constructor's name. */
const classOf = (error: unknown): string | undefined => {
  if (typeof error !== 'object' || error === null) return undefined
  const tag = (error as { readonly _tag?: unknown })._tag
  return typeof tag === 'string' ? tag : error.constructor.name
}

/** How long one lookup may take, whole exchange included. */
const LOOKUP_TIMEOUT_MS = 3000

/** The largest geocoder answer read, in bytes. */
const ANSWER_MAX_BYTES = 256 * 1024

/** What one lookup asks. */
export interface AddressLookup {
  /** The operator's `GEOCODER_URL`. */
  readonly endpoint: string
  readonly query: string
  /** The form's language. */
  readonly language: string
  /** The countries the question narrows its suggestions to. */
  readonly countries?: ReadonlyArray<string>
}

/** The JSON of a geocoder's answer, or the reason it holds none. */
const parsed = (
  text: string
): { readonly ok: true; readonly value: unknown } | { readonly ok: false } => {
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return { ok: false }
  }
}

const unavailable = (reason: string) =>
  Effect.fail(new AddressSuggestionsUnavailableError({ reason }))

/** The suggestions the operator's geocoder gives for one typed text, best first. */
export const addressSuggestionsProgram = (
  lookup: AddressLookup
): Effect.Effect<
  ReadonlyArray<AddressSuggestionParts>,
  AddressSuggestionsUnavailableError,
  OutboundHttp
> =>
  Effect.gen(function* () {
    const { guardedFetch } = yield* OutboundHttp
    const sent = yield* guardedFetch(
      addressLookupUrl(lookup.endpoint, lookup),
      { method: 'GET', headers: { Accept: 'application/json', 'User-Agent': 'Sovrium' } },
      {
        timeoutMs: LOOKUP_TIMEOUT_MS,
        maxBodyBytes: ANSWER_MAX_BYTES,
        wholeDeadline: true,
        followRedirects: false,
        listedPrivateHostsOnly: true,
      }
    ).pipe(
      Effect.mapError((error) => {
        const errorClass = classOf(error)
        return new AddressSuggestionsUnavailableError({
          reason: 'the geocoder did not answer',
          ...(errorClass === undefined ? {} : { errorClass }),
        })
      })
    )
    if (!sent.ok) return yield* unavailable(`the outbound check refused it (${sent.reason})`)
    const { response } = sent
    if (!response.ok) return yield* unavailable(`the geocoder answered ${response.status}`)
    if (response.truncated) return yield* unavailable('the answer was too large')
    const mediaType = response.headers.get('content-type')
    if (!isJsonMediaType(mediaType)) {
      return yield* unavailable(`the geocoder answered ${mediaType ?? 'no media type'}, not JSON`)
    }
    const json = parsed(outboundText(response))
    const suggestions = json.ok ? readGeocoderAnswer(json.value) : undefined
    if (suggestions === undefined) return yield* unavailable('the answer was not a list')
    return suggestions
  }).pipe(Effect.withSpan('forms.address-suggestions'))
