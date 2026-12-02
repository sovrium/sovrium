/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import {
  computeTocLinkClasses,
  computeTocListClasses,
} from '@/presentation/design/navigation-default-classes'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { BACKLINK_ENTRIES_KEY } from '@/presentation/render/resolve/backlinks-resolver'
import { omitInternalMarkers } from '../props/internal-marker-props'
import type { ComponentRenderer } from './component-dispatch-config'
import type { BacklinkEntry } from '@/presentation/render/resolve/backlinks-resolver'
import type { ReactElement } from 'react'

/** The heading's classes: the quiet label of a side list, as the « On this page » column. */
const HEADING_CLASSES = 'mb-2 text-sm font-medium'

/**
 * Renderer for `{ type: 'backlinks' }`: the pages that link to this one,
 * under « Linked from », each a link to that page.
 *
 * The entries arrive on a render-time `backlinkEntries` field, already judged
 * for this reader by `resolvePageBacklinks` (`backlinks-resolver.ts`), which
 * also removes a component left with none. Absent entries draw nothing at all,
 * never an empty section: a reader cannot tell « nobody links here » from
 * « nobody she may see links here ». It is drawn on the server, with no island.
 */
export const backlinksComponent: ComponentRenderer<'backlinks'> = (config): ReactElement | null => {
  const component = config.component as Readonly<Record<string, unknown>> | undefined
  const entries = (component?.[BACKLINK_ENTRIES_KEY] as readonly BacklinkEntry[] | undefined) ?? []
  if (entries.length === 0) return null
  const heading = resolveInterpreterString(
    'recordDrawer.linkedFrom',
    config.currentLang,
    config.languages
  )
  const {
    'data-testid': dataTestId,
    className,
    ...rest
  } = omitInternalMarkers(config.elementPropsWithSpacing) as Record<string, unknown>
  return (
    <section
      {...rest}
      aria-label={heading}
      data-slot="backlinks"
      className={resolveClasses('', className as string | undefined) || undefined}
      data-testid={dataTestId as string | undefined}
    >
      <h2 className={HEADING_CLASSES}>{heading}</h2>
      <ul
        data-slot="backlinks-list"
        className={computeTocListClasses()}
      >
        {entries.map((entry) => (
          <li key={entry.href}>
            <a
              href={entry.href}
              data-slot="backlinks-link"
              className={computeTocLinkClasses()}
            >
              {entry.label}
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}
