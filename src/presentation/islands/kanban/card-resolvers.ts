/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveRecordColor } from '@/domain/kernel/color/record-color'
import {
  cardPathClick,
  openCardDrawer,
  opensCurrentPage,
  seekFromCard,
} from '../runtime/card-click'
import { resolveImageSource, substitute } from './card-template'
import type { TableRecord } from '../runtime/types'
import type { OptionChipColors } from '@/domain/kernel/color/option-chip-color'
import type { KanbanCard } from '@/domain/models/app/pages/components/component-types/data/kanban/schema'

/**
 * What activating a card does, or `undefined` when the card declares no click
 * — or declares a navigate path that does not stay on this site.
 *
 * The three verbs a grid row takes: `navigate` follows the path with the card's
 * `$record.*` values (a `$param.*` token was already filled from the page
 * address at render), `seek` moves a player on the page to the moment the
 * card names, and `openSheet` opens the named drawer on the card's
 * record — the drawer then names the record in the address (`?record=<id>`),
 * as it does for a grid row click. `table` is the board's bound table, which
 * the drawer needs to bind the record to its own table's forms alone.
 */
export function resolveCardActivation(
  onClick: KanbanCard['onClick'],
  record: TableRecord,
  table?: string
): (() => void) | undefined {
  if (!onClick) return undefined
  if ('action' in onClick) {
    const { component } = onClick
    return () => openCardDrawer(component, record, table)
  }
  if (onClick.type === 'seek') {
    return () => seekFromCard(onClick, (template) => substitute(template, record))
  }
  return cardPathClick(substitute(onClick.path, record))
}

/** `'page'` when the card's `navigate` click opens the page being read, its `aria-current`. */
export function resolveCardCurrent(
  onClick: KanbanCard['onClick'],
  record: TableRecord
): 'page' | undefined {
  return onClick &&
    !('action' in onClick) &&
    onClick.type !== 'seek' &&
    opensCurrentPage(substitute(onClick.path, record))
    ? 'page'
    : undefined
}

/** Resolve `colorField` to a stringified value or undefined when missing. */
export function resolveDataColor(card: KanbanCard, record: TableRecord): string | undefined {
  if (card.colorField === undefined) return undefined
  const colorValue = record[card.colorField]
  if (colorValue === null || colorValue === undefined || colorValue === '') return undefined
  return String(colorValue)
}

/**
 * Resolve the fill / label / border a card should PAINT for its `colorField`
 * value: {@link resolveDataColor} only puts the raw value in a `data-color`
 * attribute.
 *
 * ADR-024 A7 makes a `colorField` hue record DATA, so the author's declaration
 * must reach the pixel.
 *
 * **Do not invent a colour.** This call passes an EMPTY fallback palette while
 * calendar and timeline pass a real one, and the asymmetry is the rule: those
 * two paint a hue per value whatever the author declared, while a kanban card
 * paints one only when it was declared. Declared colour is an opt-in, and an
 * opt-in that repaints the surfaces that declined it is not one.
 *
 * So a board whose `colorField` names an UNCOLOURED field keeps monochrome
 * cards, with only the `data-color` attribute marking the value. Declared
 * colours still paint — that half is not optional.
 */
export function resolveCardColors(
  card: KanbanCard,
  record: TableRecord,
  optionColors: Readonly<Record<string, string>> | undefined
): OptionChipColors | undefined {
  const value = resolveDataColor(card, record)
  return value === undefined ? undefined : resolveRecordColor(value, optionColors, [])
}

/** Resolve `coverImage` template to a usable URL or undefined. */
export function resolveCoverImage(card: KanbanCard, record: TableRecord): string | undefined {
  // An attachment field draws its (first) file, as a gallery card's cover does.
  return card.coverImage === undefined ? undefined : resolveImageSource(card.coverImage, record)
}
