/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Display-category component renderers, prestyled by default.
 *
 * This file gathers:
 *
 *   - `empty-state`   — dashed-border "nothing here yet" module with
 *                       optional title + description
 *
 * `list-item` and `timeline` are in `structural-components.tsx`; the static
 * `table` renderer sits beside the bound one in `island-data-components.tsx`
 * (markup in `static-table-component.tsx`).
 *
 * Each renderer composes its className via
 * {@link mergePrestyle} (defaults → author override) so
 * `props.className` from a schema author appends after the prestyled
 * defaults at the Tailwind cascade.
 */

import { hostComponentType } from '@/presentation/render/registry/island-host-attributes'
import {
  computeEmptyContentClasses,
  computeEmptyDescriptionClasses,
  computeEmptyHeaderClasses,
  computeEmptyMediaClasses,
  computeEmptyStateContainerClasses,
  computeEmptyStateTitleClasses,
} from '../../design/display-default-classes'
import { resolveLucideIcon } from '../elements/lucide-resolver'
import { avatarComponent } from './avatar-component'
import { descriptionListComponent } from './description-list-component'
import { mergePrestyle } from './interactive-prestyle-builders'
import type { ComponentRegistry } from './component-dispatch-config'
import type { ReactElement } from 'react'

/**
 * Display-category renderers: each of these component types carries its own
 * opinionated chrome rather than the unstyled `<div>` fallback of
 * `dispatchComponentType`.
 */
/** The empty's icon, framed in a tile (`emptyMedia: icon`, the default) or bare. */
function renderEmptyMedia(component: unknown): ReactElement | undefined {
  const empty = component as
    { readonly emptyIcon?: unknown; readonly emptyMedia?: unknown } | undefined
  const Icon = resolveLucideIcon(typeof empty?.emptyIcon === 'string' ? empty.emptyIcon : undefined)
  if (Icon === undefined) return undefined
  const variant = empty?.emptyMedia === 'default' ? 'default' : 'icon'
  return (
    <div
      data-slot="empty-icon"
      data-variant={variant}
      aria-hidden="true"
      className={computeEmptyMediaClasses(variant)}
    >
      <Icon aria-hidden="true" />
    </div>
  )
}

export const displayComponents: ComponentRegistry = {
  // `avatar` — a person or a record as a picture, initials, or an overlapping
  // stack of them. Its own module: the fallback chain, the group arithmetic and
  // the presence dot are three decisions, and folding them in here would put
  // this file over the 300-line cap React components are held to.
  avatar: avatarComponent,

  // `description-list` — term/detail pairs as a real `<dl>`. Its own module for
  // the same reason, and because the `<dl>`/`<dt>`/`<dd>` shape is the half of
  // the type that a stylesheet could not have supplied.
  'description-list': descriptionListComponent,

  // `empty` — shadcn/ui's anatomy: a header holding the title and the
  // description, and a content slot under it for what the author adds (a call
  // to action, most often). Each part names itself with `data-slot`. The title
  // is a `<div>`, as shadcn's EmptyTitle is: an empty state sits anywhere in a
  // page, and a heading of a fixed level would break the page outline (RGAA 9.1).
  empty: ({ elementProps, content, renderedChildren, component }) => {
    const media = renderEmptyMedia(component)
    const title = elementProps['emptyTitle'] as string | undefined
    const description = elementProps['emptyDescription'] as string | undefined
    const authorClassName = elementProps['className'] as string | undefined
    const className = mergePrestyle(computeEmptyStateContainerClasses(), authorClassName)
    const body = content || (renderedChildren.length > 0 ? renderedChildren : undefined)
    return (
      <div
        data-testid={elementProps['data-testid'] as string | undefined}
        id={elementProps['id'] as string | undefined}
        className={className}
        data-slot="empty"
        data-component="empty"
        data-component-type={hostComponentType(elementProps)}
        role="status"
      >
        {title || description || media ? (
          <div
            data-slot="empty-header"
            className={computeEmptyHeaderClasses()}
          >
            {media}
            {title ? (
              <div
                data-slot="empty-title"
                className={computeEmptyStateTitleClasses()}
              >
                {title}
              </div>
            ) : undefined}
            {description ? (
              <p
                data-slot="empty-description"
                className={computeEmptyDescriptionClasses()}
              >
                {description}
              </p>
            ) : undefined}
          </div>
        ) : undefined}
        {body === undefined ? undefined : (
          <div
            data-slot="empty-content"
            className={computeEmptyContentClasses()}
          >
            {body}
          </div>
        )}
      </div>
    )
  },
}
