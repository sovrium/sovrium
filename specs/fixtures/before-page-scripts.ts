/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The moment between a page's markup arriving and its scripts running.
 *
 * A form the engine draws is wired by a script — the shared bundle under
 * `/assets/`, or an inline `<script>` the page carries. Until that script has
 * run, a submit is the browser's own: a form with no `method` sends its fields
 * as a GET query string to its `action`, or to the page's own address, and so
 * writes them into the history, the server log and every proxy on the way.
 *
 * `holdPageScripts` models a browser that has the page but has not run any of
 * its scripts: every script request is aborted, and every `<script>` element is
 * taken out of the documents the page loads. `release()` lets them through
 * again. The press helpers act as a person does — at a button's position,
 * whether or not the page considers it ready — because a locator click waits
 * for the button to be enabled, which is exactly the state under test.
 */

import { expect } from '@playwright/test'
import type { Locator, Page, Route } from '@playwright/test'

const SCRIPT_ELEMENT = /<script\b[^>]*>[\s\S]*?<\/script>/gi

/** Abort every script, and serve every document without its `<script>` elements. */
export const holdPageScripts = async (page: Page): Promise<() => Promise<void>> => {
  const hold = async (route: Route): Promise<void> => {
    const kind = route.request().resourceType()
    if (kind === 'script') return route.abort()
    if (kind !== 'document') return route.continue()
    const response = await route.fetch()
    const body = (await response.text()).replace(SCRIPT_ELEMENT, '')
    return route.fulfill({ response, body })
  }
  await page.route('**/*', hold)
  return () => page.unroute('**/*', hold)
}

/** Press where a control is drawn, as a person would — whether or not it is enabled. */
export const pressAt = async (page: Page, target: Locator): Promise<void> => {
  const box = await target.boundingBox()
  expect(box, 'the control is drawn on the page').not.toBeNull()
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2)
}

/**
 * Give a submit the moment it needs to leave the page, if it is going to: a
 * press does not wait for the navigation it starts, so an address read straight
 * after it would read the page BEFORE a leaking GET lands.
 */
export const settleAfterSubmit = async (page: Page): Promise<void> => {
  await page
    .waitForEvent('framenavigated', {
      predicate: (frame) => frame === page.mainFrame(),
      timeout: 2000,
    })
    .catch(() => undefined)
  await page.waitForLoadState('load')
}

/** Every request, from now on, whose URL contains `needle` — a value leaking into an address. */
export const requestsNaming = (page: Page, needle: string): (() => readonly string[]) => {
  const urls: string[] = []
  page.on('request', (request) => {
    const raw = request.url()
    const url = (() => {
      try {
        return decodeURIComponent(raw.replace(/\+/g, ' '))
      } catch {
        return raw
      }
    })()
    if (url.includes(needle)) urls.push(`${request.method()} ${request.url()}`)
  })
  return () => urls
}
