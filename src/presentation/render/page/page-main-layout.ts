/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a page's top-level components are laid out around its main region: the
 * leading banner, the closing footer, the overlays, and whether the page names
 * its own main region. Read by `PageMain`, which draws them, and by
 * `page-sections.ts`, which decides which of them may arrive after the rest.
 */

import { MAIN_REGION_ID } from '@/presentation/render/page/main-region'
import { componentField, keyOf } from '@/presentation/render/resolve/component-rewrite'
import { someComponentInTree } from '@/presentation/render/resolve/component-template-walker'
import type { Components } from '@/domain/models/app/components'
import type {
  ComponentReference,
  SimpleComponentReference,
} from '@/domain/models/app/components/reference'
import type { Component } from '@/domain/models/app/pages/components'

export type PageComponent = Component | SimpleComponentReference | ComponentReference

export type PageSections = ReadonlyArray<PageComponent>

/** The fields of a component, or of the template a reference places, that say what it draws. */
export function drawnNode(
  component: PageComponent,
  components: Components | undefined
): { readonly type?: unknown; readonly element?: unknown } | undefined {
  const node = component as { readonly type?: unknown; readonly element?: unknown }
  if (typeof node.type === 'string') return node
  const name = (component as { readonly component?: unknown }).component
  return components?.find((candidate) => candidate.name === name) as
    { readonly type?: unknown; readonly element?: unknown } | undefined
}

/** Whether a page component renders as a container drawn as `element`, directly or through its template. */
export function isContainerDrawnAs(
  component: PageComponent,
  components: Components | undefined,
  element: 'header' | 'footer'
): boolean {
  const node = drawnNode(component, components)
  return node?.type === 'container' && node.element === element
}

/** Component types drawn above the page wherever they are declared: they never hold a footer in place. */
export const OVERLAY_TYPES: ReadonlySet<unknown> = new Set([
  'dialog',
  'alert-dialog',
  'sheet',
  'drawer',
  'bottom-drawer',
  'record-drawer',
  'toast',
  // The ⌘K palette the engine places on every page, a dialog until it opens.
  'command',
])

/** How many of the page's first components form its banner. */
export function leadingBannerCount(
  pageComponents: ReadonlyArray<PageComponent>,
  components: Components | undefined
): number {
  const firstBody = pageComponents.findIndex((c) => !isContainerDrawnAs(c, components, 'header'))
  return firstBody === -1 ? pageComponents.length : firstBody
}

/**
 * Split off the page's closing footer: the trailing run of `footer`
 * containers, ignoring the overlays declared after it, which stay where they
 * are. A footer followed by any other component is part of the content and
 * stays in place.
 */
export function splitTrailingFooter(
  body: PageSections,
  components: Components | undefined
): { readonly content: PageSections; readonly footer: PageSections } {
  const overlaysFrom =
    body.findLastIndex((c) => !OVERLAY_TYPES.has(drawnNode(c, components)?.type)) + 1
  const footerFrom =
    body.slice(0, overlaysFrom).findLastIndex((c) => !isContainerDrawnAs(c, components, 'footer')) +
    1
  return {
    content: [...body.slice(0, footerFrom), ...body.slice(overlaysFrom)],
    footer: body.slice(footerFrom, overlaysFrom),
  }
}

/**
 * Whether the page names its OWN main region: a `container` drawn as `main`
 * whose `id` is the skip target, anywhere in its tree (templates included). An
 * app shell does this when its sidebar and header share one layout with the
 * content, so only the content column can be the landmark.
 */
export function declaresMainRegion(
  pageComponents: ReadonlyArray<PageComponent>,
  components: Components | undefined
): boolean {
  return someComponentInTree(
    pageComponents,
    components,
    (item) =>
      item.type === 'container' &&
      item.element === 'main' &&
      keyOf(componentField(item, 'props'), 'id') === MAIN_REGION_ID
  )
}
