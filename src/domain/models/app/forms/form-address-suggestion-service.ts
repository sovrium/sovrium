/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An address question's suggestions, as the server asks the operator's
 * geocoder (a Nominatim-compatible `/search` endpoint) and reads its answer.
 *
 * The lookup carries the typed text and the form's own settings, nothing that
 * identifies the respondent: `q`, `format=jsonv2`, `addressdetails=1`,
 * `limit=5`, `accept-language` (the form's language) and `countrycodes` when
 * the question narrows its countries.
 */

/** The most suggestions one lookup answers. */
export const MAX_ADDRESS_SUGGESTIONS = 5

/**
 * The longest label and the longest part a suggestion may carry. A result
 * holding a longer one is left out of the answer, not cut: a cut address
 * misleads. The wire contract states the same bounds.
 */
export const ADDRESS_SUGGESTION_BOUNDS = { label: 300, part: 200 } as const

/** The shortest and the longest text a lookup is asked for. */
export const ADDRESS_QUERY_LENGTH = { min: 3, max: 200 } as const

/** One suggestion, split into the parts an address question asks. */
export interface AddressSuggestionParts {
  readonly label: string
  readonly street?: string
  readonly city?: string
  readonly region?: string
  readonly postalCode?: string
  readonly country?: string
  readonly latitude: number
  readonly longitude: number
}

/** The geocoder address of one lookup: its endpoint, the typed text and the form's settings. */
export const addressLookupUrl = (
  endpoint: string,
  lookup: {
    readonly query: string
    readonly language: string
    readonly countries?: ReadonlyArray<string>
  }
): string => {
  const params = new URLSearchParams([
    ['q', lookup.query],
    ['format', 'jsonv2'],
    ['addressdetails', '1'],
    ['limit', String(MAX_ADDRESS_SUGGESTIONS)],
    ['accept-language', lookup.language],
    ...(lookup.countries === undefined || lookup.countries.length === 0
      ? []
      : [['countrycodes', lookup.countries.join(',')] as [string, string]]),
  ])
  return `${endpoint.split(/[?#]/)[0] ?? endpoint}?${params.toString()}`
}

/** A text field of a result, trimmed, or nothing. */
const textOf = (record: Readonly<Record<string, unknown>>, key: string): string | undefined => {
  const value = record[key]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** The first of `keys` a record holds as text. */
const firstOf = (
  record: Readonly<Record<string, unknown>>,
  keys: ReadonlyArray<string>
): string | undefined => keys.map((key) => textOf(record, key)).find((value) => value !== undefined)

/** A coordinate written as a geocoder writes one: a number, or its text. */
const coordinateOf = (value: unknown): number | undefined => {
  const number = typeof value === 'string' ? Number(value) : value
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined
}

/** The parts present, the empty ones left out. */
const present = (
  parts: Readonly<Record<string, string | undefined>>
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(parts).filter((entry): entry is [string, string] => entry[1] !== undefined)
  )

/** One result of the geocoder as a suggestion, or nothing when it has no coordinates. */
const suggestionOf = (result: unknown): AddressSuggestionParts | undefined => {
  if (typeof result !== 'object' || result === null) return undefined
  const record = result as Readonly<Record<string, unknown>>
  const latitude = coordinateOf(record['lat'])
  const longitude = coordinateOf(record['lon'])
  const label = textOf(record, 'display_name')
  if (latitude === undefined || longitude === undefined || label === undefined) return undefined
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return undefined
  const parts = partsOf(addressOf(record))
  if (!withinBounds(label, parts)) return undefined
  return { label, ...parts, latitude, longitude }
}

/** True when the label and every part fit the bounds of {@link ADDRESS_SUGGESTION_BOUNDS}. */
const withinBounds = (label: string, parts: Readonly<Record<string, string>>): boolean =>
  label.length <= ADDRESS_SUGGESTION_BOUNDS.label &&
  Object.values(parts).every((part) => part.length <= ADDRESS_SUGGESTION_BOUNDS.part)

/**
 * True when a `Content-Type` names JSON: `application/json` or a `+json`
 * type, its parameters ignored, in any letter case. A missing type is not JSON.
 */
export const isJsonMediaType = (contentType: string | null | undefined): boolean => {
  const media = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  const [type = '', subtype = '', ...rest] = media.split('/')
  if (type === '' || rest.length > 0) return false
  return media === 'application/json' || (subtype.endsWith('+json') && subtype.length > 5)
}

/** A result's `address` details, or none. */
const addressOf = (
  record: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const { address } = record
  return typeof address === 'object' && address !== null
    ? (address as Readonly<Record<string, unknown>>)
    : {}
}

/** The address parts a result's details hold. */
const partsOf = (address: Readonly<Record<string, unknown>>): Readonly<Record<string, string>> => {
  const road = firstOf(address, ['road', 'pedestrian', 'footway', 'street'])
  const street = [textOf(address, 'house_number'), road].filter(Boolean).join(' ')
  return present({
    street: road === undefined ? undefined : street,
    city: firstOf(address, ['city', 'town', 'village', 'municipality', 'hamlet']),
    region: firstOf(address, ['state', 'province', 'region', 'county']),
    postalCode: textOf(address, 'postcode'),
    country: textOf(address, 'country'),
  })
}

/**
 * The suggestions a geocoder's answer holds, best first, at most
 * {@link MAX_ADDRESS_SUGGESTIONS}; `undefined` when the answer is not a list.
 */
export const readGeocoderAnswer = (
  answer: unknown
): ReadonlyArray<AddressSuggestionParts> | undefined =>
  Array.isArray(answer)
    ? answer
        .map(suggestionOf)
        .filter((suggestion): suggestion is AddressSuggestionParts => suggestion !== undefined)
        .slice(0, MAX_ADDRESS_SUGGESTIONS)
    : undefined

/** True when a typed text is one a lookup is asked for: 3 to 200 characters. */
export const isAddressQuery = (query: string): boolean =>
  query.trim().length >= ADDRESS_QUERY_LENGTH.min && query.length <= ADDRESS_QUERY_LENGTH.max
