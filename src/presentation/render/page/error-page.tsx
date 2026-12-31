/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import { createErrorPageConfig } from '@/presentation/render/page/default-page-configs'
import { DynamicPage } from '@/presentation/render/page/dynamic-page'
import type { App } from '@/domain/models/app'

/**
 * ErrorPage component - 500 internal server error page
 *
 * This page is displayed when the server encounters an unexpected error.
 * It provides a clear message and a link back to the homepage.
 *
 * Uses DynamicPage pattern with theme-generated styles for consistency across the application.
 *
 * @param app - The app answering, whose languages and own words the page is written in
 * @param lang - The language the reader is served in, when the request names one
 * @param requestId - The id the request was answered under, shown so it can be quoted
 * @returns React element for 500 error page
 */
export function ErrorPage({
  app,
  lang,
  requestId,
}: {
  readonly app: App | undefined
  readonly lang: string | undefined
  readonly requestId: string | undefined
}): Readonly<ReactElement> {
  const pageConfig = createErrorPageConfig(app, lang, requestId)
  return <DynamicPage page={pageConfig} />
}
