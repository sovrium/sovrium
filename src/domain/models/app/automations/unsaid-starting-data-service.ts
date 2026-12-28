/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The data that started a run which has not said which value in it was the
 * password of an account it opened: the name of each value is shown and `***`
 * for every text and number. Shown too, so that whoever reads it still knows
 * whom the run is about, are an email address whose name or the configuration
 * says it is one ({@link isAddressShown}), and the method and the path of the
 * web request that started the run: the configuration names both.
 */

import { isPlainObject } from '@/domain/kernel/config-parsing/plain-object'
import { isBareMailbox } from '@/domain/kernel/sanitize/email-validation'
import { isSecretName } from '../edit-operation-secret-detail-service'

const MASK = '***'

/** A domain made of names, which the end of a password such as `Gen@t.47` is not. */
const DOMAIN = /^(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}$/u

/** `workEmail`, `adresse_mail`, `email-address`, once their separators are gone. */
const ADDRESS_NAME = /mail(?:address)?$/u

/** Whether `name` says by its words that it holds an email address, and no password. */
export const isAddressName = (name: string): boolean =>
  ADDRESS_NAME.test(name.replaceAll(/[^\p{L}\p{N}]/gu, '').toLowerCase()) && !isSecretName(name)

/**
 * The places of the starting data the configurations use, each as
 * {@link placeOf} writes it: those they take an email address from, and those
 * they take a password from. `*.name` is that name wherever it stands.
 */
export interface StartingPlaces {
  readonly addresses: ReadonlySet<string>
  readonly passwords: ReadonlySet<string>
}

/** What no configuration says: a name alone tells an address. */
export const NO_PLACES: StartingPlaces = { addresses: new Set(), passwords: new Set() }

const ENVELOPES: ReadonlySet<string> = new Set(['body', 'input'])

/** `keys` without the envelope a value was sent in: a run reads one value under both. */
const withoutEnvelope = (keys: readonly string[]): string =>
  (keys.length > 1 && ENVELOPES.has(keys[0] ?? '') ? keys.slice(1) : keys).join('.')

/**
 * The place of the starting data a context path (`trigger.data.body.login`)
 * reads, `undefined` for another root. An item of a list stands where its list does.
 */
export const placeOf = (path: string): string | undefined => {
  const [root, ...rest] = path.split('.').filter((segment) => !/^\d+$/.test(segment))
  if (root !== 'trigger' || rest.length === 0) return undefined
  return withoutEnvelope(rest[0] === 'data' ? rest.slice(1) : rest)
}

/** A text with the keys it stands under; an item of a list has those of its list. */
interface PlacedText {
  readonly keys: readonly string[]
  readonly text: string
}

type Shows = (placed: PlacedText) => boolean

const nameOf = (keys: readonly string[]): string => keys.at(-1) ?? ''

/** Whether `text` is one email address and nothing else. */
const isAddress = (text: string): boolean =>
  isBareMailbox(text) && DOMAIN.test(text.slice(text.indexOf('@') + 1))

/**
 * Whether a text that started a run is shown because it is an email address:
 * its name says so by its words, or a configuration takes an address from its
 * place. A place a password is taken from never is, whatever its name.
 */
const isAddressShown =
  ({ addresses, passwords }: StartingPlaces): Shows =>
  ({ keys, text }) => {
    if (!isAddress(text)) return false
    const name = nameOf(keys)
    const place = withoutEnvelope(keys)
    if (passwords.has(place) || passwords.has(`*.${name}`)) return false
    return isAddressName(name) || addresses.has(place)
  }

/**
 * Whether a text a step answered is shown: it is an address the starting data
 * shows (`known`), or its name in the answer says so by its words.
 */
const isAnswerShown =
  (known: ReadonlySet<string>): Shows =>
  ({ keys, text }) =>
    known.has(text) || (isAddress(text) && isAddressName(nameOf(keys)))

/** Whether a text says nothing: it is empty, or already the three stars. */
const isBlank = (text: string): boolean => text === '' || text === MASK

const textsUnder = (keys: readonly string[], data: unknown, shows: Shows): readonly string[] => {
  if (typeof data === 'number') return shows({ keys, text: String(data) }) ? [] : [String(data)]
  if (typeof data === 'string') return isBlank(data) || shows({ keys, text: data }) ? [] : [data]
  if (Array.isArray(data)) return data.flatMap((item) => textsUnder(keys, item, shows))
  return isPlainObject(data)
    ? Object.entries(data).flatMap(([key, value]) => textsUnder([...keys, key], value, shows))
    : []
}

const hiddenUnder = (keys: readonly string[], data: unknown, shows: Shows): unknown => {
  if (typeof data === 'number') return shows({ keys, text: String(data) }) ? data : MASK
  if (typeof data === 'string') return isBlank(data) || shows({ keys, text: data }) ? data : MASK
  if (Array.isArray(data)) return data.map((item) => hiddenUnder(keys, item, shows))
  if (!isPlainObject(data)) return data
  return Object.fromEntries(
    Object.entries(data).map(([key, value]) => [key, hiddenUnder([...keys, key], value, shows)])
  )
}

const nothingShown: Shows = () => false

/** Every text and number `data` holds, as a text. */
export const textsOf = (data: unknown): readonly string[] => textsUnder([], data, nothingShown)

const NO_TEXT: ReadonlySet<string> = new Set()

/** `data` with the name of each value kept, and `***` for each text and number but the `kept` texts. */
export const withTextsHidden = (data: unknown, kept: ReadonlySet<string> = NO_TEXT): unknown =>
  hiddenUnder([], data, ({ text }) => kept.has(text))

/** {@link textsOf} for an answer, but the addresses it shows; `known` are those its run does. */
export const answeredTextsOf = (data: unknown, known: ReadonlySet<string>): readonly string[] =>
  textsUnder([], data, isAnswerShown(known))

/** {@link withTextsHidden} for an answer, but the addresses it shows; `known` are those its run does. */
export const withAnswerHidden = (data: unknown, known: ReadonlySet<string>): unknown =>
  hiddenUnder([], data, isAnswerShown(known))

const METHODS: ReadonlySet<string> = new Set([
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
])

/**
 * The method and the path of the web request a run started from: a request is
 * routed by both, so neither holds anything its sender chose. A query is theirs.
 */
export const requestLineOf = (data: unknown): Readonly<Record<string, string>> => {
  if (!isPlainObject(data)) return {}
  const { method, path } = data
  if (typeof method !== 'string' || !METHODS.has(method)) return {}
  return typeof path === 'string' && !path.includes('?') ? { method, path } : { method }
}

const withoutRequestLine = (data: unknown): unknown => {
  const line = requestLineOf(data)
  return isPlainObject(data)
    ? Object.fromEntries(Object.entries(data).filter(([name]) => !Object.hasOwn(line, name)))
    : data
}

/** Every text and number that started a run and that it does not show. */
export const startingTextsOf = (data: unknown, places: StartingPlaces): readonly string[] =>
  textsUnder([], withoutRequestLine(data), isAddressShown(places))

const withRequestLine = (data: unknown, hidden: unknown): unknown =>
  isPlainObject(hidden) ? { ...hidden, ...requestLineOf(data) } : hidden

/** The data that started a run, with the name of each value and what may be shown of it. */
export const withStartingTextsHidden = (data: unknown, places: StartingPlaces): unknown =>
  withRequestLine(data, hiddenUnder([], data, isAddressShown(places)))

/** {@link withStartingTextsHidden} for a run whose data is not kept: an address is hidden too. */
export const withStartingDataHidden = (data: unknown): unknown =>
  withRequestLine(data, withTextsHidden(data))

/**
 * The email addresses the starting data shows, and holds under no other name:
 * they read the same everywhere else in the run.
 */
export const shownAddressesOf = (data: unknown, places: StartingPlaces): ReadonlySet<string> => {
  const hidden = new Set(startingTextsOf(data, places))
  return new Set(textsOf(data).filter((text) => isAddress(text) && !hidden.has(text)))
}
