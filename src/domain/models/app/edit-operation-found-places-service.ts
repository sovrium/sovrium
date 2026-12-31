/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a search finds what a person named: a kind of thing, a detail, a page,
 * a form, or a choice of a detail, by any word the app shows for it in any of
 * its languages. The words are matched as every operation matches them.
 */

import { isSameBusinessName } from '@/domain/kernel/matching/business-name-match'
import { entityPlaceOf, opensAsIs, showMeFor, shownAt } from './edit-operation-address-service'
import { holdsName, type NameTiers, type PartSaid } from './edit-operation-said-name-service'
import type { AppParts } from './edit-operation-app-parts-service'
import type { AppPart } from '@/domain/models/api/config'

/** A place found, with the choice the person named when it is one of a detail's. */
export interface FoundPlace extends AppPart {
  readonly choice?: string
  /** Set for the page of one record, opened from the page that lists them. */
  readonly ofOneRecord?: true
}

const withShowMe = (part: FoundPlace, showMe: string | undefined): FoundPlace =>
  showMe === undefined ? part : { ...part, showMe }

/** The parts one of whose shown words passes `matches`, entities first, then details, then pages. */
const partsWhere = (parts: AppParts, matches: (name: string) => boolean): readonly FoundPlace[] => {
  const isFound = (shown: NameTiers): boolean => shown.flat().some(matches)
  return [
    ...parts.entities
      .filter((entity) => isFound(entity.shown) || matches(entity.name))
      .map((entity) => entityPlaceOf(parts, entity)),
    // A detail is found by the names the app SHOWS: once renamed, its old wording
    // is no longer where the person will see it, even though it is still stored so.
    ...parts.entities.flatMap((entity) =>
      entity.fields
        .filter((field) => isFound(field.shown))
        .map((field) =>
          withShowMe(
            { kind: 'field', name: field.display, entity: entity.display },
            showMeFor(parts, entity.name, field.name)
          )
        )
    ),
    ...[...parts.pages, ...parts.forms]
      .filter((screen) => isFound(screen.shown) || matches(screen.name))
      .map((screen) => ({
        kind: 'page' as const,
        name: screen.display,
        ...shownAt(parts, screen),
        ...(opensAsIs(screen.path) ? {} : { ofOneRecord: true as const }),
      })),
  ]
}

/** The details one of whose choices passes `matches`, each with that choice as the app says it. */
const choicesWhere = (parts: AppParts, matches: (name: string) => boolean): readonly FoundPlace[] =>
  parts.entities.flatMap((entity) =>
    entity.fields.flatMap((field) =>
      field.choices
        .filter((words) => words.some(matches))
        .slice(0, 1)
        .map(([choice = '']) =>
          withShowMe(
            { kind: 'field', name: field.display, entity: entity.display, choice },
            showMeFor(parts, entity.name, field.name)
          )
        )
    )
  )

/** The kinds of place a word beside the name asks for. */
const KINDS_SAID: Readonly<Record<PartSaid, readonly AppPart['kind'][]>> = {
  page: ['page'],
  form: ['page'],
  list: ['page', 'entity'],
  detail: ['field'],
}

const placesWhere = (
  parts: AppParts,
  matches: (name: string) => boolean,
  part: PartSaid | undefined
): readonly FoundPlace[] => {
  const found = partsWhere(parts, matches)
  const places = found.length > 0 ? found : choicesWhere(parts, matches)
  const asked =
    part === undefined ? places : places.filter(({ kind }) => KINDS_SAID[part].includes(kind))
  return asked.length > 0 ? asked : places
}

/** The places whose name holds the words of `name`. */
export const placesHolding = (
  parts: AppParts,
  name: string,
  part?: PartSaid
): readonly FoundPlace[] => placesWhere(parts, (known) => holdsName(known, name), part)

/**
 * The places called `name`; when the person said what it is ("page"), those of
 * that kind. A word only a choice is called ("Call") may also be short for a
 * kind of thing or a page ("Calls and meetings"): those follow it.
 */
export const placesCalled = (
  parts: AppParts,
  name: string,
  part?: PartSaid
): readonly FoundPlace[] => {
  const called = placesWhere(parts, (known) => isSameBusinessName(name, known), part)
  if (called.length === 0 || called.some(({ choice }) => choice === undefined)) return called
  const holding = placesHolding(parts, name, part).filter(({ kind }) => kind !== 'field')
  return part !== undefined && holding.length > 0 ? holding : [...called, ...holding]
}
