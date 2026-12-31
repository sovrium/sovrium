/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test as base } from '@playwright/test'
import type { Browser, BrowserContext, Page } from '@playwright/test'

/**
 * The hermetic guard: no browser request of an E2E run leaves the machine.
 *
 * Every server a spec talks to (the app, MinIO, the AI / webhook / mock stubs, the fake
 * import vendor) listens on a loopback address, so a request to any other host is one
 * the spec never meant to make. It is also one a CI runner may be unable to serve:
 * behind a firewall that DROPS a connection rather than refusing it, the request hangs
 * instead of failing. A hung `<img>`, `<script>` or stylesheet holds the page's `load`
 * event, and `page.goto` (which waits for `load`) times out after its whole navigation
 * budget. Locally the same request simply succeeds, which is why such a spec passes on
 * a laptop and fails only on the runner.
 *
 * Aborting the request instead makes it fail at once, the way it would on a
 * machine with no network: the element shows nothing and the page loads.
 *
 * Two consumers:
 *
 * - `specs/fixtures.ts` guards the `page` fixture of the shared `test`.
 * - The {@link test} exported here guards EVERY context a spec's browser
 *   opens: the built-in `context`/`page` fixtures and the contexts and pages a
 *   spec opens itself with `browser.newContext()` / `browser.newPage()`. It is
 *   built on `@playwright/test`'s own `test`, so it changes nothing else (the
 *   context options of `playwright.config.ts`, the module-level `request`
 *   object). The template specs (`specs/templates/**`) run on it.
 */

/** Whether a browser request stays on this machine (or never leaves the browser). */
export const isLocalRequestUrl = (url: string): boolean => {
  if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) return true
  if (!URL.canParse(url)) return true
  const { hostname } = new URL(url)
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0' ||
    hostname === '[::1]' ||
    hostname.endsWith('.localhost')
  )
}

/**
 * Aborts every request of `target` that would leave the machine.
 *
 * Registered with `route('**\/*')`. Playwright runs route handlers
 * last-registered-first, so register this one FIRST: a later, narrower route
 * (an analytics stub answering 200) still runs before it.
 */
export const blockNonLocalRequests = async (target: Page | BrowserContext): Promise<void> => {
  await target.route('**/*', async (route) => {
    try {
      await (isLocalRequestUrl(route.request().url()) ? route.continue() : route.abort())
    } catch (error) {
      // A spec's own page route answered this request first, and the request
      // still reached this context-level guard: seen when the spec unroutes its
      // handler (in a `finally`) while that handler's answer is in flight. The
      // request is answered, so the backstop has nothing left to do.
      if (!String(error).includes('Route is already handled')) throw error
    }
  })
}

/**
 * The worker's browser, with every context it opens guarded.
 *
 * A proxy rather than a patch of the shared instance: other files running in
 * the same worker on `@playwright/test`'s own fixtures see the browser as it is.
 */
const hermeticBrowser = (browser: Browser): Browser =>
  new Proxy(browser, {
    get(target, property) {
      if (property === 'newContext') {
        return async (...args: Parameters<Browser['newContext']>) => {
          const context = await target.newContext(...args)
          await blockNonLocalRequests(context)
          return context
        }
      }
      if (property === 'newPage') {
        return async (...args: Parameters<Browser['newPage']>) => {
          const page = await target.newPage(...args)
          await blockNonLocalRequests(page.context())
          return page
        }
      }
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })

/**
 * `@playwright/test`'s `test`, with the hermetic guard on every browser context.
 *
 * The built-in `context` fixture opens its context through `browser.newContext`,
 * so overriding `browser` guards the `page` fixture too.
 */
export const test = base.extend<object, { browser: Browser }>({
  browser: [
    async ({ browser }, use) => {
      await use(hermeticBrowser(browser))
    },
    { scope: 'worker' },
  ],
})

export { expect } from '@playwright/test'
