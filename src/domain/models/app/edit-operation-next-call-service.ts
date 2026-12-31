/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The next call a refusal hands over, when the call refused was close to one
 * that works: a kind of thing the app has, sent as new, is given its detail
 * with `add_field`; a link to nothing in the app is the same detail as text; a
 * kind of thing the app lacks is added with `add_entities`; a detail asked for
 * again is set with `change`; a rule for "each person" keeps them to their own
 * records. The call is shown as a model sends it, in compact JSON, so the
 * refusal is never a dead end.
 */

import { kindOfType, type EntityPart } from './edit-operation-app-parts-service'

type ArgumentObject = Readonly<Record<string, unknown>>

const isRecord = (value: unknown): value is ArgumentObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The `add_field` call giving `entity` the detail `detail`, as a model sends it. */
export const addFieldCall = (entity: string, detail: ArgumentObject): string =>
  JSON.stringify({ entity, ...detail })

/**
 * What `add_entities` says of `has`, a kind of thing the app has, sent as new:
 * nothing was changed, and the call that gives it its detail (`detail`, the
 * first one sent for it, when one was). `alone` is whether it was the only
 * kind of thing sent.
 */
export const alreadyHasWords = (
  has: string,
  alone: boolean,
  detail: ArgumentObject | undefined
): string => {
  const example = detail === undefined ? '' : `, as in ${addFieldCall(has, detail)}`
  const next = alone
    ? `To add details to it, call add_field${example}.`
    : `Call add_entities again without it, then add its details with add_field${example}.`
  return `This app already has ${has}, so nothing was changed. ${next}`
}

/** What `add_entities` says of `has`, a kind of thing the app has, named beside the list. */
export const alreadyInAppWords = (has: string, detailName: string): string =>
  `${has} is already in the app: to add a detail to it, call add_field, as in ${addFieldCall(has, { name: detailName, kind: 'text' })}. Nothing was changed.`

/** The `add_field` call recording `detailName` on `entity` as text, said after a link to nothing. */
export const asTextCallWords = (entity: string, detailName: string): string =>
  `To record ${detailName} as text instead, call add_field, as in ${addFieldCall(entity, { name: detailName, kind: 'text' })}.`

/**
 * The `name` sent beside `entities` and the name of the first entry, when an
 * `add_entities` call carries both; `undefined` otherwise.
 */
export const nameBesideList = (
  args: unknown
): { readonly name: string; readonly first: string } | undefined => {
  if (!isRecord(args)) return undefined
  const { name, entities } = args
  const [entry] = Array.isArray(entities) ? entities : []
  const first = isRecord(entry) ? entry['name'] : undefined
  return typeof name === 'string' && typeof first === 'string' && first.trim() !== ''
    ? { name, first }
    : undefined
}

/** The `add_entities` call adding `said`, a kind of thing the app lacks, as a model sends it. */
export const addEntitiesCallWords = (said: string): string =>
  `If it is new, add it first: add_entities ${JSON.stringify({ entities: [{ name: said }] })}.`

/** The `change` call setting how `detail` of `entity`, a detail the app has, works. */
export const changeDetailCallWords = (detail: string, entity: string): string =>
  `To set how it works: change ${JSON.stringify({ thing: detail, in: entity, setting: 'default' })} (or required, unique, choices).`

/** The most details a name found nowhere is answered with. */
const DETAILS_OFFERED = 10

/**
 * The details of the app, for a name found nowhere (said in another language,
 * or in the person's own words): each kind of thing with its details, and the
 * details the latest added first, as the suggestions.
 */
export const appDetailsOf = (
  entities: readonly EntityPart[]
): { readonly words: string; readonly latestFirst: readonly string[] } => ({
  words: entities
    .filter((entity) => entity.fields.length > 0)
    .map((entity) => `${entity.display} have ${entity.fields.map((f) => f.display).join(', ')}.`)
    .join(' '),
  latestFirst: [
    ...new Set(
      entities.toReversed().flatMap((entity) => entity.fields.toReversed().map((f) => f.display))
    ),
  ].slice(0, DETAILS_OFFERED),
})

/**
 * The `set_access` arguments keeping each signed-in person to the records of
 * `entity` they hold, through its first person detail; `undefined` when it has none.
 */
export const ownRecordsCall = (entity: EntityPart): string | undefined => {
  const person = entity.fields.find((field) => kindOfType(field.type) === 'person')
  return person === undefined
    ? undefined
    : JSON.stringify({
        who: 'signed-in',
        if: [{ detail: person.display, is: 'equal-to', value: 'me' }],
      })
}

/** The `add_entities` call that makes the kind of thing `name`, as a model sends it. */
const newKindCall = (name: string): string =>
  JSON.stringify({ entities: [{ name, fields: [{ name: 'Name', kind: 'text' }] }] })

/** A page of `said` in an app that tracks nothing: the `add_entities` call first, then the page again. */
export const addEntitiesFirstWords = (said: string): string =>
  `To show it, add it first with add_entities, as in ${newKindCall(said)}, then call add_page again.`

/**
 * What `add_page` sent without its kind of thing says: the missing argument,
 * the kinds of thing the app tracks (or that it tracks none yet, with the call
 * that makes one), never the general refusal.
 */
export const pageWithoutEntityWords = (known: readonly string[]): string => {
  const missing = '"entity" is missing: the kind of thing the page shows.'
  if (known.length === 0)
    return `${missing} This app tracks nothing yet: add one first with add_entities, as in ${newKindCall('Rooms')}, then call add_page with its name. Nothing was changed.`
  const listed = known.slice(0, 5).map((name) => `"${name}"`)
  return `${missing} This app tracks ${listed.join(', ')}: call add_page again with one of them, as in ${JSON.stringify({ pattern: 'list', entity: known[0] })}. Nothing was changed.`
}
