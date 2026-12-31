/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  mayCreate,
  type RecordCreateOffer,
} from '@/domain/models/app/pages/record-create-offer-service'
import { CREATABLE_TABLES_KEY } from '@/presentation/render/props/related-create-gates'
import {
  componentFields,
  entryAsComponent,
  mapComponentChildren,
  rewriteComponent,
  type ComponentEntry,
} from './component-rewrite'
import { rewriteComponentSlots } from './component-slot-walk'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'

/** The components drawing a record's own controls; a grid does in the panel its row expands to. */
const DRAWS_RECORD_CONTROLS: ReadonlySet<unknown> = new Set(['form', 'sheet', 'table'])

/** Every table a link of the app may create a record in (`allowCreate`). */
const creatableByLink = (app: App): readonly string[] => [
  ...new Set(
    (app.tables ?? []).flatMap((table) =>
      table.fields.flatMap((field) => {
        const { allowCreate, relatedTable } = field as {
          readonly allowCreate?: unknown
          readonly relatedTable?: unknown
        }
        return allowCreate === true && typeof relatedTable === 'string' ? [relatedTable] : []
      })
    )
  ),
]

/**
 * Stamp each sheet, form and grid, at any depth, with the tables its reader may
 * create a record in from a link's picker, judged as the records API judges the
 * create ({@link mayCreate}). The write is checked again there. A page nobody is
 * offered a creation on comes back by reference.
 */
export function markRelatedCreates(
  components: readonly Component[],
  ctx: RecordCreateOffer
): readonly Component[] {
  const creatable = creatableByLink(ctx.app).filter((table) => mayCreate(table, ctx))
  if (creatable.length === 0) return components
  const mark = (component: Component): Component => {
    const walked = rewriteComponentSlots(
      Array.isArray(component.children) ? mapComponentChildren(component, markAll) : component,
      markAll
    )
    const { type, props } = componentFields(component)
    if (!DRAWS_RECORD_CONTROLS.has(type)) return walked
    return rewriteComponent(walked, {
      props: { ...(props as object | undefined), [CREATABLE_TABLES_KEY]: creatable },
    })
  }
  const markAll = (entries: readonly ComponentEntry[]): readonly ComponentEntry[] =>
    entries.map((child) => (typeof child === 'string' ? child : mark(entryAsComponent(child))))
  return components.map(mark)
}
