/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What `where_is` says of what it found: where each place is, every detail of
 * each kind of thing found, and, for a name the app does not have yet, what
 * it has instead and the ways to add it.
 */

import { SUMMARY_MAX_BYTES, type OperationFound } from '@/domain/models/api/config'
import { fitSummary } from './edit-operation-plan-service'
import type { AppParts } from './edit-operation-app-parts-service'
import type { FoundPlace } from './edit-operation-found-places-service'

const encoder = new TextEncoder()

/** Whether `summary` is short enough to be said whole. */
const fits = (summary: string): boolean => encoder.encode(summary).length <= SUMMARY_MAX_BYTES

const describePlace = (place: FoundPlace): string => {
  if (place.ofOneRecord === true)
    return `${place.name} is the page of one record${place.showMe === undefined ? '' : `, opened from ${place.showMe}`}.`
  const what =
    place.kind === 'field'
      ? place.choice === undefined
        ? `${place.name} is a detail of ${place.entity ?? ''}`
        : `${place.choice} is a choice of ${place.name} in ${place.entity ?? ''}`
      : place.kind === 'page'
        ? `${place.name} is a page`
        : `${place.name} is a kind of thing the app tracks`
  return place.showMe === undefined ? `${what}.` : `${what}, shown on ${place.showMe}.`
}

/**
 * The answer naming `places`, after `lead` when there is one, with every detail
 * of each kind of thing found: in the summary when it is the only one and they
 * fit there, else counted in it and named whole in `details` of its place.
 */
export const foundPlaces = (places: readonly FoundPlace[], lead?: string): OperationFound => {
  const say = (detailsOf: (details: readonly string[]) => string): string =>
    [
      ...(lead === undefined ? [] : [lead]),
      ...places
        .slice(0, 4)
        .flatMap((place) =>
          place.details === undefined
            ? [describePlace(place)]
            : [describePlace(place), detailsOf(place.details)]
        ),
    ].join(' ')
  const listed = say((details) => `Its details: ${details.join(', ')}.`)
  if (places.filter((place) => place.kind === 'entity').length <= 1 && fits(listed))
    return {
      status: 'found',
      summary: listed,
      places: places.map(
        ({ details: _said, choice: _choice, ofOneRecord: _one, ...place }) => place
      ),
    }
  const counted = say(
    ({ length }) => `It has ${length === 1 ? 'one detail' : `${length} details`}.`
  )
  return {
    status: 'found',
    summary: fitSummary(counted),
    places: places.map(({ choice: _choice, ofOneRecord: _one, ...place }) => place),
  }
}

/**
 * What an empty search says: the name is not in the app yet, every kind of
 * thing the app has with its details while the summary fits (details leave
 * from the end first, then kinds, the rest counted), and three ways on: a page
 * of only some records, kept by `if` on a detail, a new detail added with
 * `add_field`, or a new kind of thing added with `add_entities`. An app that
 * tracks nothing yet can only take it as a kind of
 * thing of its own.
 */
export const notYetWords = (parts: AppParts, query: string): string => {
  const opening = `Nothing in this app is called "${query}" yet.`
  const kinds = parts.entities
  if (kinds.length === 0)
    return fitSummary(
      `${opening} It tracks nothing yet: add it as a kind of thing with add_entities. Nothing was changed.`
    )
  const said = (listed: string) =>
    `${opening} In the app: ${listed}. To show only some records, call add_page with "if" on one of their details; to record it on a kind of thing, add it there as a detail with add_field (a name is text); to keep track of a new kind of thing, add_entities. Nothing was changed.`
  const withDetails = (entity: AppParts['entities'][number], count: number) =>
    count === 0
      ? entity.display
      : `${entity.display} (${entity.fields
          .slice(0, count)
          .map((field) => field.display)
          .join(', ')})`
  const most = Math.max(0, ...kinds.map((entity) => entity.fields.length))
  const detailed = Array.from({ length: most + 1 }, (_, dropped) =>
    kinds.map((entity) => withDetails(entity, most - dropped)).join(', ')
  )
  const counted = kinds.map((_, index) => {
    const count = kinds.length - index
    const rest = kinds.length - count
    return `${kinds
      .slice(0, count)
      .map((entity) => entity.display)
      .join(', ')}${rest > 0 ? `, and ${rest} more` : ''}`
  })
  const lists = [...detailed, ...counted]
  const fitting = lists.find((listed) => fits(said(listed)))
  return fitSummary(said(fitting ?? lists.at(-1) ?? ''))
}
