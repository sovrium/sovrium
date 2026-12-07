/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The places a node holds components besides its `children`, each resolved by
 * the same child-list pass the data-source resolver applies to `children`
 * (`data-source-resolver.ts`): every slot its type declares (a card's
 * `footer`), every `responsive.<bp>.children`, and the component a `specimen`
 * draws. A component placed in any of them answers the same gates as the same
 * component written among `children`.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { componentField, keyOf, rewriteComponent } from './component-rewrite'
import { rewriteSlotListsAsync, type ComponentListEntry } from './component-slot-walk'
import {
  SINGLE_RECORD_NOT_FOUND,
  UNAUTHORIZED,
  type DataSourceSectionResult,
} from './data-source-contracts'
import type { Component } from '@/domain/models/app/pages/components'

/** An answer for the whole page rather than for one list: a 401, or a record that does not exist. */
export type PageSentinel = typeof UNAUTHORIZED | typeof SINGLE_RECORD_NOT_FOUND

export const isSentinel = (value: unknown): value is PageSentinel =>
  value === UNAUTHORIZED || value === SINGLE_RECORD_NOT_FOUND

/** The child-list pass: an unchanged list comes back by reference. */
export type ResolveList = (
  entries: readonly ComponentListEntry[]
) => Promise<readonly unknown[] | PageSentinel>

/**
 * The same pass over every `responsive.<bp>.children`. A breakpoint's children
 * are drawn server-side like the node's own (and reference expansion already
 * inlines templates there), so a grid placed in one must answer the same gates
 * as the grid written in `children`.
 */
async function resolveResponsive(
  host: Component,
  resolveList: ResolveList
): Promise<DataSourceSectionResult> {
  const responsive = componentField(host, 'responsive')
  if (typeof responsive !== 'object' || responsive === null) return host
  const entries: readonly (readonly [string, unknown])[] = Object.entries(responsive)
  const variants = await Promise.all(
    entries.map(async ([, variant]) => {
      if (!isRecord(variant)) return variant
      const { children } = variant
      if (!Array.isArray(children) || children.length === 0) return variant
      const resolved = await resolveList(children as readonly ComponentListEntry[])
      if (isSentinel(resolved)) return resolved
      return resolved === children ? variant : { ...variant, children: resolved }
    })
  )
  const sentinel = variants.find(isSentinel)
  if (sentinel !== undefined) return sentinel
  if (variants.every((variant, index) => variant === entries[index]?.[1])) return host
  const next = Object.fromEntries(entries.map(([breakpoint], i) => [breakpoint, variants[i]]))
  return rewriteComponent(host, { responsive: next })
}

/**
 * A specimen's component, drawn on the page and printed in its snippet, is
 * resolved as a child is: a data component in it answers its reader's table
 * read gate, and a dropped one leaves both the drawing and the snippet.
 */
async function resolveSpecimenComponent(
  host: DataSourceSectionResult,
  resolveList: ResolveList
): Promise<DataSourceSectionResult> {
  if (isSentinel(host) || keyOf(host, 'type') !== 'specimen') return host
  const specimen = host as Component
  const drawn = keyOf(specimen, 'component')
  if (typeof drawn !== 'object' || drawn === null) return host
  const resolved = await resolveList([drawn as ComponentListEntry])
  if (isSentinel(resolved)) return resolved
  return resolved[0] === drawn ? host : rewriteComponent(specimen, { component: resolved[0] })
}

/**
 * `host` with its slots, its breakpoints' children and its specimen component
 * passed through `resolveList`, or the page's sentinel when one of them
 * answers for the page. `host` itself when nothing changed.
 */
export async function resolvePlacedLists(
  host: Component,
  resolveList: ResolveList
): Promise<DataSourceSectionResult> {
  const withSlots = await rewriteSlotListsAsync(
    host,
    (entries) => resolveList(entries) as Promise<readonly ComponentListEntry[] | PageSentinel>,
    isSentinel
  )
  if (isSentinel(withSlots)) return withSlots
  return resolveSpecimenComponent(await resolveResponsive(withSlots, resolveList), resolveList)
}
