/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The address an answer offers to see a change on: always one that opens as it
 * is. The page of one record (`/quotes/:id`) has an address only once a record
 * is chosen, so the page that lists those records is offered in its place, and
 * no answer says the address with its parameter. Pure.
 */

import type { AppParts, EntityPart } from './edit-operation-app-parts-service'
import type { ScreenPart } from './edit-operation-screen-parts-service'
import type { AppPart } from '@/domain/models/api/config'

/** Whether an address opens as it is: nothing in it is filled in from a record. */
export const opensAsIs = (path: string): boolean => !/[:*]/.test(path)

/** The page that shows `table` (and `field`, when given) best: a page that opens as it is, else a form. */
export const showMeFor = (parts: AppParts, table: string, field?: string): string | undefined => {
  const showing = [...parts.pages, ...parts.forms].filter(
    (screen) => screen.shows.has(table) && opensAsIs(screen.path)
  )
  const withField = showing.find((screen) => {
    const shown = screen.shows.get(table)
    return field === undefined || shown === 'all' || (shown ?? []).includes(field)
  })
  return (withField ?? showing[0])?.path
}

/** `entity` as a place a search found: its page, and the name of every one of its details. */
export const entityPlaceOf = (parts: AppParts, entity: EntityPart): AppPart => {
  const showMe = showMeFor(parts, entity.name)
  return {
    kind: 'entity',
    name: entity.display,
    ...(showMe === undefined ? {} : { showMe }),
    ...(entity.fields.length === 0 ? {} : { details: entity.fields.map((field) => field.display) }),
  }
}

/** Where a page or a form is seen: its address, or for one record's page, that of the list it is opened from. */
export const addressOf = (parts: AppParts, screen: ScreenPart): string | undefined =>
  opensAsIs(screen.path)
    ? screen.path
    : [...screen.shows.keys()]
        .map((table) => showMeFor(parts, table))
        .find((path) => path !== undefined)

/** Where a page or a form is seen, as an answer carries it. */
export const shownAt = (parts: AppParts, screen: ScreenPart): { readonly showMe?: string } => {
  const showMe = addressOf(parts, screen)
  return showMe === undefined ? {} : { showMe }
}

/** ` at /quotes`, or nothing for a page of one record, whose address nobody can open as it is. */
export const atAddress = ({ path }: Pick<ScreenPart, 'path'>): string =>
  opensAsIs(path) ? ` at ${path}` : ''
