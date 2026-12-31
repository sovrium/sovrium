/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The page or form an app already has that shows what `add_page` was asked
 * for, so the same page is never made twice. A page is the same when it holds,
 * inside the frame it wears, that one component and nothing else (a list placed beside others on a page
 * the person built is not a page of its own), over the same kind of thing with
 * no filter, laid out on the same detail, for the same people. A title alone
 * never tells two pages apart.
 */

import { requiresOnlyASession, toPermissionValue } from './auth/permission-evaluation'
import { shownInside } from './edit-operation-page-frame-service'
import type { ScreenPart } from './edit-operation-screen-parts-service'

type Fields = Readonly<Record<string, unknown>>

const isRecord = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const recordAt = (node: Fields, key: string): Fields | undefined => {
  const value = node[key]
  return isRecord(value) ? value : undefined
}

/** Who opens a screen: signed-in people when it requires a session, anyone when it requires nothing. */
const sameAudience = (screen: ScreenPart, forAnyone: boolean): boolean => {
  const { access } = screen.raw
  if (forAnyone) return access === undefined
  return isRecord(access) && requiresOnlyASession(toPermissionValue(access['require']))
}

/** The detail a board or a calendar is laid out on, as written. */
const layoutOf = (component: Fields): unknown =>
  component['type'] === 'kanban'
    ? recordAt(component, 'kanbanGroupBy')?.['field']
    : component['dateField']

/**
 * The same component: the same type, over the same kind of thing with no
 * filter, laid out on the same detail. `wanted` is the component `add_page`
 * would write, which carries no filter.
 */
const sameComponent = (written: unknown, wanted: Fields): boolean => {
  if (!isRecord(written) || written['type'] !== wanted['type']) return false
  const source = recordAt(written, 'dataSource')
  return (
    source !== undefined &&
    source['filter'] === undefined &&
    source['table'] === recordAt(wanted, 'dataSource')?.['table'] &&
    layoutOf(written) === layoutOf(wanted)
  )
}

/** A page of its own holding exactly the component asked for, for the same people. */
export const samePageOf = (
  pages: readonly ScreenPart[],
  wanted: Fields,
  forAnyone: boolean
): ScreenPart | undefined =>
  pages.find((page) => {
    const [only, ...others] = shownInside(page.components)
    return others.length === 0 && sameComponent(only, wanted) && sameAudience(page, forAnyone)
  })

/** A form adding records to the same kind of thing, for the same people. */
export const sameFormOf = (
  forms: readonly ScreenPart[],
  table: string,
  forAnyone: boolean
): ScreenPart | undefined =>
  forms.find(
    (form) => recordAt(form.raw, 'submitTo')?.['table'] === table && sameAudience(form, forAnyone)
  )
