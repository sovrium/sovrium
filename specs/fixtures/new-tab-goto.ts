/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { BrowserContext, Page } from '@playwright/test'

/** The server each context's pages navigate relative addresses against, the latest boot's. */
const serverOf = new WeakMap<BrowserContext, string>()

/**
 * Let a tab the spec opens itself (`context.newPage()`, a popup) navigate to a
 * relative address, as the fixture's own page does.
 *
 * The boot fixtures resolve `page.goto('/x')` by patching the fixture's page: the
 * context was created before the server's address was known, so its `baseURL` cannot be
 * set, and a second tab would get no patch ("invalid URL"). This patches every page the
 * context opens from now on, against the address of the server booted LAST, so a
 * re-boot moves the new tabs with it.
 */
export const followServerInNewTabs = (page: Page, serverUrl: string): void => {
  const context = page.context()
  const listening = serverOf.has(context)
  serverOf.set(context, serverUrl)
  if (listening) return
  context.on('page', (opened) => {
    const goto = opened.goto.bind(opened)
    opened.goto = (url: string, options?: Parameters<Page['goto']>[1]) =>
      goto(url.startsWith('/') ? `${serverOf.get(context) ?? ''}${url}` : url, options)
  })
}
