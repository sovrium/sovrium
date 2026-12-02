/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `drawer.navigation` — Previous / Next through the list that opened the
 * drawer, and a link to the record's own page.
 *
 * THE LIST IS THE OPENER'S, NOT THE TABLE'S. A grid filtered to open orders
 * and sorted by reference hands the drawer the ids it shows, in that order,
 * with the row it opens (`sovrium:open-drawer` `detail.siblings`). Stepping
 * re-dispatches the same event for the neighbour, so the drawer's own open
 * path — fetch, address, title — is the one a click already takes, and the
 * address follows each step.
 *
 * A drawer reached by its address alone (`?record=`) knows no list: it draws
 * the full-page link and no steps.
 */

import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import {
  substituteRecordVars,
  withDisplayLabels,
} from '@/domain/models/app/pages/substitute-record-vars'
import { ChevronLeftGlyph, ChevronRightGlyph } from '@/presentation/design/record-sheet-glyphs'
import { dispatch } from '@/presentation/islands/runtime/event-bus'
import { ScaledWord } from '@/presentation/islands/runtime/scaled-word'
import { SHEET_ICON_CONTROL_CLASS } from './record-drawer-header-slot'
import { openingPlace } from './record-drawer-opening-list'
import type { DrawerBuiltInLabels } from './record-drawer-labels'
import type { RawRecord } from './record-drawer-record-read'
import type { ReactElement } from 'react'

/** The drawer's `navigation` option as the server forwards it. */
export interface DrawerNavigationProps {
  readonly navigation?: {
    /** Step through the opening list's rows. */
    readonly siblings?: boolean
    /** The record's own page, with `$record.<field>` tokens (`/orders/$record.id`). */
    readonly fullPage?: string
  }
}

/** The English words, which a page in another language receives resolved from the host. */
const ENGLISH_WORDS = {
  previous: 'Previous',
  next: 'Next',
  fullPage: 'Open full page',
  navigation: 'Record navigation',
}

/** The record's own page, its `$record.*` filled, once the record has loaded. */
const fullPageHref = (fullPage: string | undefined, record: RawRecord): string | undefined =>
  fullPage === undefined || record['id'] === undefined
    ? undefined
    : toSafeRedirectPath(substituteRecordVars(fullPage, withDisplayLabels(record)))

/** Previous and Next: square icon buttons, each named by its word. */
function StepButtons({
  previous,
  next,
  first,
  last,
  onStep,
}: {
  readonly previous: string
  readonly next: string
  readonly first: boolean
  readonly last: boolean
  readonly onStep: (by: -1 | 1) => void
}): ReactElement {
  return (
    <>
      <button
        type="button"
        aria-label={previous}
        className={SHEET_ICON_CONTROL_CLASS}
        disabled={first}
        onClick={() => onStep(-1)}
      >
        <ChevronLeftGlyph />
        <ScaledWord word={previous} />
      </button>
      <button
        type="button"
        aria-label={next}
        className={SHEET_ICON_CONTROL_CLASS}
        disabled={last}
        onClick={() => onStep(1)}
      >
        <ChevronRightGlyph />
        <ScaledWord word={next} />
      </button>
    </>
  )
}

export function DrawerNavigation({
  id,
  navigation,
  record,
  recordId,
  labels,
  guard = (leave) => leave(),
}: {
  readonly id: string | undefined
  readonly navigation: NonNullable<DrawerNavigationProps['navigation']>
  readonly record: RawRecord
  readonly recordId: string | undefined
  /** The page-language words; English when the host gave none. */
  readonly labels?: DrawerBuiltInLabels | undefined
  /** Holds a step while the sheet asks before dropping an unsaved edit. */
  readonly guard?: ((leave: () => void) => void) | undefined
}): ReactElement {
  const words = { ...ENGLISH_WORDS, ...labels }
  const { siblings, index, offset, total } = openingPlace(id, recordId)
  const stepTo = (next: string | undefined): void => {
    if (id && next !== undefined)
      guard(() =>
        dispatch('sovrium:open-drawer', { id, record: { id: next }, siblings, offset, total })
      )
  }
  const href = fullPageHref(navigation.fullPage, record)
  return (
    <nav
      aria-label={words.navigation}
      className="flex items-center gap-1"
    >
      {navigation.siblings === true && index !== -1 && (
        <StepButtons
          previous={words.previous}
          next={words.next}
          first={index === 0}
          last={index === siblings.length - 1}
          onStep={(by) => stepTo(siblings[index + by])}
        />
      )}
      {href !== undefined && (
        <a
          href={href}
          className="text-foreground ml-auto text-sm font-medium underline underline-offset-2"
        >
          {words.fullPage}
        </a>
      )}
    </nav>
  )
}
