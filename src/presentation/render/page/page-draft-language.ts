/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { withGridKeys } from '@/domain/models/app/pages/components/component-types/data/table/view-state-key-service'
import {
  DRAFT_ROBOTS_DIRECTIVE,
  isPagePublishedIn,
} from '@/domain/models/app/pages/page-languages-service'
import { findStampedDeclaredPage } from '@/domain/models/app/pages/record-control-service'
import { expandMatchedPageReferences } from '@/presentation/render/resolve/component-reference-expansion'
import { resolvePageLanguage } from './page-lang-resolver'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

/**
 * The matched page as drawn in the language it was asked for: itself where it
 * is published; in a draft language, marked not to be indexed when the instance
 * previews drafts, otherwise `undefined`, the answer of an address that does not exist.
 */
const draftOrPublished = <M extends { readonly page: Page }>(
  found: M | undefined,
  app: App,
  options:
    | {
        readonly detectedLanguage?: string
        readonly urlLanguage?: string
        readonly servesDraftLanguages?: boolean
      }
    | undefined
): M | undefined => {
  if (found === undefined) return undefined
  const { page } = found
  const { lang } = resolvePageLanguage(
    page,
    app.languages,
    options?.detectedLanguage,
    options?.urlLanguage
  )
  if (isPagePublishedIn(page, app.languages, lang)) return found
  if (options?.servesDraftLanguages !== true) return undefined
  // A page with no `meta` gains one holding the directive alone, which the head reads as any.
  const meta = { ...page.meta, robots: DRAFT_ROBOTS_DIRECTIVE } as Page['meta']
  return { ...found, page: { ...page, meta } }
}

/** The match with each of its page's grids carrying the key a reader's arrangement is kept under. */
const withKeyedGrids = <M extends { readonly page: Page }>(found: M | undefined): M | undefined =>
  found === undefined ? undefined : { ...found, page: withGridKeys(found.page) }

/**
 * The declared page `path` names, its grids keyed as declared, its
 * `{ component }` references inlined, as drawn in the language it was asked
 * for (see {@link draftOrPublished}).
 */
export const matchedPageInLanguage = (
  app: App,
  path: string,
  options: Parameters<typeof draftOrPublished>[2]
) =>
  draftOrPublished(
    expandMatchedPageReferences(withKeyedGrids(findStampedDeclaredPage(app, path)), app.components),
    app,
    options
  )
