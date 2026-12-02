/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the console's Organisation graph names a PAGE: its title as its readers
 * know it, and its address beneath. Pure, over the decoded app.
 */

import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import type { App } from '@/domain/models/app'

type AppPage = NonNullable<App['pages']>[number]

/**
 * The words a page is known by: its title as its browser tab reads it, without
 * the app's name the title repeats (« By category · Northwind Depot » reads
 * « By category »). A page declaring no title keeps its name.
 *
 * Only a TRAILING app name is dropped, with the separator before it, and only
 * when words remain: a page titled with the app's name alone keeps it.
 */
export const pageLabel = (page: AppPage, app: App): string => {
  const declared = page.meta?.title
  if (declared === undefined) return page.name
  const title = resolveTranslationPattern(declared, app.languages?.default ?? '', app.languages)
  const appNames = [app.displayName, app.name].filter((name): name is string => name !== undefined)
  const shortened = appNames
    .filter((name) => title.endsWith(name))
    .map((name) => title.slice(0, title.length - name.length).replace(/[\s·|:•\-–—]+$/u, ''))
    .find((rest) => rest.trim().length > 0)
  return (shortened ?? title).trim() || page.name
}

/** A page's address, in the app's default language when it declares one per language. */
export const pageAddress = (page: AppPage, app: App): { readonly detail?: string } => {
  const { path } = page
  const address =
    typeof path === 'string'
      ? path
      : (path[app.languages?.default ?? ''] ?? Object.values(path).find((entry) => entry !== ''))
  return address === undefined || address === '' ? {} : { detail: address }
}
