/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The answers of a form's address and location questions, as the server
 * reads, checks and stores them.
 *
 * - An **address** (`inputType: address`) is one object holding the parts
 *   filled in, keyed `street`, `line2`, `city`, `region`, `postalCode` and
 *   `country`, and `latitude` and `longitude` when a suggestion was picked. A
 *   page posts each part as `name[part]`, folded here into the object; an empty
 *   part is left out. A required address needs every part it asks but `line2` and `region`.
 *   A part longer than 200 characters, a key that is not a part, or a part that
 *   is not text is refused.
 * - A **location** (`inputType: location`, or a table field bound to a
 *   `geolocation` column) is `{ latitude, longitude }`, with `accuracy` in
 *   whole metres when the device gave it. A page posts `name[latitude]`,
 *   `name[longitude]` and `name[accuracy]`. A latitude outside -90 to 90 or a
 *   longitude outside -180 to 180 is refused.
 *
 * Nothing here trusts the control: whatever the client sends is checked.
 */

import { FORM_ADDRESS_PARTS } from './fields/standalone'

/** One part of an address. */
export type AddressPart = (typeof FORM_ADDRESS_PARTS)[number]

/** An address or a location question, posted under `name`. */
export type PlaceQuestion =
  | {
      readonly kind: 'address'
      readonly name: string
      readonly parts: ReadonlyArray<AddressPart>
      readonly required: boolean
    }
  | { readonly kind: 'location'; readonly name: string }

/** The parts of a form field this reading needs. */
export interface PlaceField {
  readonly kind: string
  readonly name?: string
  readonly column?: string
  readonly inputType?: string
  readonly required?: boolean
  readonly address?: { readonly parts?: ReadonlyArray<AddressPart> }
}

/** A column of the table a form writes, as far as its type goes. */
export interface PlaceColumn {
  readonly name: string
  readonly type?: string
}

/** The longest part of an address, in characters. */
export const MAX_ADDRESS_PART_LENGTH = 200

/** The coordinates a picked suggestion keeps beside the parts. */
const COORDINATES = ['latitude', 'longitude'] as const

/** The parts an address asks, in the order it draws them. */
export const addressPartsOf = (
  address: { readonly parts?: ReadonlyArray<AddressPart> } | undefined
): ReadonlyArray<AddressPart> =>
  address?.parts === undefined
    ? FORM_ADDRESS_PARTS
    : FORM_ADDRESS_PARTS.filter((part) => address.parts?.includes(part) === true)

/** The address or location question a field asks, if it asks one. */
export const placeQuestionOf = (
  field: PlaceField,
  columns: ReadonlyArray<PlaceColumn> = []
): PlaceQuestion | undefined => {
  if (field.kind === 'table-field' && field.column !== undefined) {
    const type = columns.find((column) => column.name === field.column)?.type
    return type === 'geolocation' ? { kind: 'location', name: field.column } : undefined
  }
  if (field.kind !== 'standalone' || field.name === undefined) return undefined
  if (field.inputType === 'location') return { kind: 'location', name: field.name }
  if (field.inputType !== 'address') return undefined
  return {
    kind: 'address',
    name: field.name,
    parts: addressPartsOf(field.address),
    required: field.required === true,
  }
}

/** Every address and location question of a form, in its order. */
export const placeQuestionsOf = (
  fields: ReadonlyArray<PlaceField>,
  columns: ReadonlyArray<PlaceColumn> = []
): ReadonlyArray<PlaceQuestion> =>
  fields.flatMap((field) => {
    const question = placeQuestionOf(field, columns)
    return question === undefined ? [] : [question]
  })

/** The column type that holds each kind of place answer. */
const PLACE_COLUMN_TYPES: Readonly<Record<string, string>> = {
  address: 'json',
  location: 'geolocation',
}

/**
 * The standalone addresses and locations named after a column of their kind:
 * an address named after a `json` column, a location after a `geolocation`
 * column. Each is written into that column with no `submitTo.mapping`.
 */
export const placeColumnsOf = (
  form: { readonly fields: ReadonlyArray<PlaceField> },
  columns: ReadonlyArray<PlaceColumn>
): readonly string[] =>
  form.fields.flatMap((field) => {
    if (field.kind !== 'standalone' || field.name === undefined) return []
    const type = PLACE_COLUMN_TYPES[field.inputType ?? '']
    const column = columns.find((candidate) => candidate.name === field.name)
    return type !== undefined && column?.type === type ? [field.name] : []
  })

/** The key a page posts one part of a question under (`name[street]`). */
export const placePartKey = (name: string, part: string): string => `${name}[${part}]`

/** True when a posted value holds nothing. */
const isBlank = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === 'string' && value.trim() === '')

/** A box's number, written as a page writes one; the text as posted otherwise. */
const numberOf = (value: unknown): unknown => {
  if (typeof value !== 'string') return value
  const text = value.trim()
  return /^-?\d+(?:\.\d+)?$/.test(text) ? Number(text) : value
}

/** The keys a page posts for a question. */
const postedKeysOf = (question: PlaceQuestion): ReadonlyArray<string> =>
  question.kind === 'address'
    ? [...FORM_ADDRESS_PARTS, ...COORDINATES]
    : [...COORDINATES, 'accuracy']

/** A posted part as the answer keeps it: text trimmed, a coordinate as its number. */
const partValue = (key: string, value: unknown): unknown => {
  if ((COORDINATES as readonly string[]).includes(key) || key === 'accuracy') {
    const number = numberOf(value)
    return key === 'accuracy' && typeof number === 'number' ? Math.round(number) : number
  }
  return typeof value === 'string' ? value.trim() : value
}

/**
 * The body with a question's posted parts (`name[street]`, `name[latitude]`)
 * folded into its one answer, each part left out when empty; a JSON client's
 * object has its coordinates read as numbers. A question posted neither way is
 * left as it is.
 */
export const foldPlaceAnswer = (
  question: PlaceQuestion,
  body: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const keys = postedKeysOf(question)
  const posted = keys.filter((key) => Object.hasOwn(body, placePartKey(question.name, key)))
  if (posted.length === 0) {
    const value = body[question.name]
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return body
    const read = Object.fromEntries(
      Object.entries(value as Readonly<Record<string, unknown>>).map(([key, part]) => [
        key,
        (COORDINATES as readonly string[]).includes(key) ? numberOf(part) : part,
      ])
    )
    return { ...body, [question.name]: read }
  }
  const rest = Object.fromEntries(
    Object.entries(body).filter(
      ([key]) =>
        key !== question.name && !keys.some((part) => key === placePartKey(question.name, part))
    )
  )
  const answer = Object.fromEntries(
    posted.flatMap((key) => {
      const value = body[placePartKey(question.name, key)]
      return isBlank(value) ? [] : [[key, partValue(key, value)] as const]
    })
  )
  return Object.keys(answer).length === 0 ? rest : { ...rest, [question.name]: answer }
}

/** The catalogue sentence a refused answer is worded with, naming its question by `{label}`. */
export type PlaceRefusalKey =
  | 'form.invalidAddressNamed'
  | 'form.invalidLocationNamed'
  | 'form.addressStreetMissingNamed'
  | 'form.addressCityMissingNamed'
  | 'form.addressPostalCodeMissingNamed'
  | 'form.addressCountryMissingNamed'

/**
 * The parts a required address may still leave empty: the second line, and the
 * region, which many countries' postal addresses do not carry.
 */
export const OPTIONAL_ADDRESS_PARTS: ReadonlyArray<AddressPart> = ['line2', 'region']

type OptionalPartsExcluded = Exclude<AddressPart, 'line2' | 'region'>

/** The sentence an address left without one of its parts is refused with. */
const MISSING_PART: Readonly<Record<OptionalPartsExcluded, PlaceRefusalKey>> = {
  street: 'form.addressStreetMissingNamed',
  city: 'form.addressCityMissingNamed',
  postalCode: 'form.addressPostalCodeMissingNamed',
  country: 'form.addressCountryMissingNamed',
}

/** A number from `min` to `max`. */
const isWithin = (value: unknown, min: number, max: number): boolean =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max

/** True when an object holds a point on the globe, and nothing that is not part of one. */
const isPoint = (value: Readonly<Record<string, unknown>>, extra: ReadonlyArray<string>): boolean =>
  isWithin(value['latitude'], -90, 90) &&
  isWithin(value['longitude'], -180, 180) &&
  Object.keys(value).every((key) => [...COORDINATES, ...extra].includes(key))

/** Why an address answer is refused, if it is. */
const addressFault = (
  question: Extract<PlaceQuestion, { readonly kind: 'address' }>,
  value: Readonly<Record<string, unknown>>
): PlaceRefusalKey | undefined => {
  const { latitude, longitude, ...parts } = value
  const coordinates =
    latitude === undefined && longitude === undefined ? undefined : { latitude, longitude }
  const wellFormed =
    Object.entries(parts).every(
      ([key, part]) =>
        (FORM_ADDRESS_PARTS as readonly string[]).includes(key) &&
        typeof part === 'string' &&
        part.length <= MAX_ADDRESS_PART_LENGTH
    ) &&
    (coordinates === undefined || isPoint(coordinates, []))
  if (!wellFormed) return 'form.invalidAddressNamed'
  if (!question.required) return undefined
  const missing = question.parts.find(
    (part): part is OptionalPartsExcluded =>
      !OPTIONAL_ADDRESS_PARTS.includes(part) && isBlank(parts[part])
  )
  return missing === undefined ? undefined : MISSING_PART[missing]
}

/**
 * Why a question's answer is refused, if it is; an empty answer is left to the
 * required check.
 */
export const placeFault = (
  question: PlaceQuestion,
  value: unknown
): PlaceRefusalKey | undefined => {
  if (isBlank(value)) return undefined
  const invalid =
    question.kind === 'address' ? 'form.invalidAddressNamed' : 'form.invalidLocationNamed'
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return invalid
  const answer = value as Readonly<Record<string, unknown>>
  if (question.kind === 'address') return addressFault(question, answer)
  const { accuracy } = answer
  const accurate = accuracy === undefined || isWithin(accuracy, 0, Number.MAX_SAFE_INTEGER)
  return isPoint(answer, ['accuracy']) && accurate ? undefined : invalid
}

/** A text part of an address answer, or `''`. */
const textPart = (value: Readonly<Record<string, unknown>>, part: AddressPart): string => {
  const text = value[part]
  return typeof text === 'string' ? text.trim() : ''
}

/**
 * An address read on one line, as the review step, the answer copy and a
 * recall show it: « 12 Rue de la Pantoufle Rêveuse, 75002 Paris, France ».
 * `undefined` for any value that is not an address.
 */
export const addressText = (value: unknown): string | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const answer = value as Readonly<Record<string, unknown>>
  const town = [textPart(answer, 'postalCode'), textPart(answer, 'city')].filter(Boolean).join(' ')
  const line = [
    textPart(answer, 'street'),
    textPart(answer, 'line2'),
    town,
    textPart(answer, 'region'),
    textPart(answer, 'country'),
  ].filter((part) => part !== '')
  return line.length === 0 ? undefined : line.join(', ')
}

/** A location read as its two coordinates (« 48.8566, 2.3522 »); `undefined` for any other value. */
export const locationText = (value: unknown): string | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { latitude, longitude } = value as Readonly<Record<string, unknown>>
  return typeof latitude === 'number' && typeof longitude === 'number'
    ? `${latitude}, ${longitude}`
    : undefined
}

/**
 * A location as a `geolocation` column stores it: the point `(latitude,longitude)`.
 * `undefined` for any value that is not a location.
 */
export const geolocationPoint = (value: unknown): string | undefined => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { latitude, longitude } = value as Readonly<Record<string, unknown>>
  return isWithin(latitude, -90, 90) && isWithin(longitude, -180, 180)
    ? `(${String(latitude)},${String(longitude)})`
    : undefined
}
