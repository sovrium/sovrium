/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { findPageRoute } from '@/domain/kernel/matching/localized-path'
import { validateLanguageSubdirectory } from '@/domain/models/app/languages/language-detection'
import type { Page } from './page'
import type { App } from '@/domain/models/app'

/** Whether a page names a shared password in its extended `access`. */
export const hasSharedPassword = (page: Readonly<Page>): boolean =>
  typeof page.access === 'object' &&
  !Array.isArray(page.access) &&
  'password' in page.access &&
  page.access.password !== undefined

/**
 * The page behind a shared password that a `GET` of `path` would draw, or
 * nothing: the address as written, its markdown twin (`<path>.md`), and the
 * address under a declared `/{lang}/` prefix, so no doorway into the page
 * escapes its prompt.
 */
export const passwordPageAt = (app: App, path: string): Page | undefined => {
  const bare = path.endsWith('.md') ? path.slice(0, -'.md'.length) : path
  const language = validateLanguageSubdirectory(app, bare)
  const unprefixed = language === undefined ? bare : bare.slice(language.length + 1) || '/'
  return [bare, unprefixed]
    .map((address) => findPageRoute(app.pages ?? [], address)?.page)
    .find((page): page is Page => page !== undefined && hasSharedPassword(page))
}
