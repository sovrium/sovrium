/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import { createNotFoundPageConfig } from '@/presentation/render/page/default-page-configs'
import { DynamicPage } from '@/presentation/render/page/dynamic-page'
import type { App } from '@/domain/models/app'

/**
 * NotFoundPage component - 404 error page
 *
 * This page is displayed when a user navigates to a route that doesn't exist.
 * It provides a clear message and a link back to the homepage.
 *
 * Uses DynamicPage pattern with theme-generated styles for consistency across the application.
 *
 * @param app - The app answering, whose languages and own words the page is written in
 * @param lang - The language the reader is served in, when the request names one
 * @returns React element for 404 error page
 */
export function NotFoundPage({
  app,
  lang,
}: {
  readonly app: App | undefined
  readonly lang: string | undefined
}): Readonly<ReactElement> {
  const pageConfig = createNotFoundPageConfig(app, lang)
  return <DynamicPage page={pageConfig} />
}
