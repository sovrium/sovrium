/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MAIN_REGION_ID } from '@/presentation/render/page/main-region'
import {
  componentField,
  entryAsComponent,
  keyOf,
  mapComponentChildren,
  rewriteComponent,
  type ComponentEntry,
} from '@/presentation/render/resolve/component-rewrite'
import type { Components } from '@/domain/models/app/components'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * What a record page's main region says it draws: the table its own record
 * comes from, then the tables behind its computed values this reader is shown
 * (`data-reads`), and that record's id (`data-record`). Only what the page
 * already tells its reader; absent keys stay off.
 */
export type RegionReads = {
  readonly 'data-reads'?: string | undefined
  readonly 'data-record'?: string | undefined
}

/** Whether `component` is a `main` container naming itself the page's main region. */
const isOwnRegion = (component: Component): boolean =>
  component.type === 'container' &&
  (component as { readonly element?: unknown }).element === 'main' &&
  keyOf(componentField(component, 'props'), 'id') === MAIN_REGION_ID

/** The defined keys of `reads`, so an absent table or record writes no attribute. */
const definedOf = (reads: RegionReads): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(reads).filter((entry): entry is [string, string] => entry[1] !== undefined)
  )

/** `entries` with every own main region among them, at any depth, stamped with `stamp`. */
const stampEntries = (
  entries: readonly ComponentEntry[],
  stamp: Readonly<Record<string, string>>
): readonly ComponentEntry[] =>
  entries.map((entry) => {
    if (typeof entry === 'string') return entry
    const component = entryAsComponent(entry)
    const walked = Array.isArray(component.children)
      ? mapComponentChildren(component, (children) => stampEntries(children, stamp))
      : component
    if (!isOwnRegion(walked)) return walked
    const props = componentField(walked, 'props') as Readonly<Record<string, unknown>> | undefined
    return rewriteComponent(walked, { props: { ...props, ...stamp } })
  })

/**
 * A page that declares its own main region (an app shell's `main` container)
 * draws it from its components, not from the engine's `<main>`: that region
 * carries what the page reads, as the engine's own does (`page-main.tsx`), so a
 * write to the page's record draws it again in place and a delete of it moves
 * the reader away. Stamped on the page's tree and on the templates it places,
 * since the region may come from either; every other node is left as it was.
 */
export function stampOwnRegion<Entry extends object>(
  pageComponents: readonly Entry[],
  components: Components | undefined,
  reads: RegionReads
): { readonly pageComponents: readonly Entry[]; readonly components?: Components } {
  const stamp = definedOf(reads)
  if (Object.keys(stamp).length === 0) return { pageComponents, components }
  return {
    // Only a matching container is rewritten, so each entry keeps its own kind.
    pageComponents: stampEntries(
      pageComponents as readonly ComponentEntry[],
      stamp
    ) as readonly Entry[],
    ...(components !== undefined && {
      components: stampEntries(components as readonly ComponentEntry[], stamp) as Components,
    }),
  }
}
