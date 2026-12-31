/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isOperatorConsoleApp } from '@/domain/models/app/admin/admin-data-nav'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { isSpecimenDrawing } from '@/presentation/render/page/specimen-drawing'
import type { App } from '@/domain/models/app'
import type { Languages } from '@/domain/models/app/languages'

/** The engine string naming the progress bar of a navigation still on its way. */
const LOADING_KEY = 'navigation.loading'

/**
 * Whether an app's pages take part in in-page navigation: never the operator
 * console's, nor a mounted app's, nor a specimen the console draws of the
 * operator's own template (a design-system frame, served under `/_admin`).
 */
export const appNavigates = (app: App, basePath: string | undefined): boolean =>
  !isOperatorConsoleApp(app) && basePath === undefined && !isSpecimenDrawing()

/**
 * The root-element attributes of a page taking part in in-page navigation:
 * `data-sovrium-navigation`, naming the app — a static build's navigation swaps
 * only a fetched document carrying the same marker — and, when the page
 * language words it differently from English, the progress bar's name, which
 * the navigation reads in the browser. Nothing for a page that does not take
 * part.
 */
export function navigationAttributes(
  marker: string | undefined,
  lang: string,
  languages: Languages | undefined
): Readonly<Record<string, string>> {
  if (marker === undefined) return {}
  const loading = resolveInterpreterString(LOADING_KEY, lang, languages)
  return {
    'data-sovrium-navigation': marker,
    ...(loading === resolveInterpreterString(LOADING_KEY, 'en', undefined)
      ? {}
      : { 'data-navigation-loading-label': loading }),
  }
}
