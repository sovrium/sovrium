/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The listeners behind `action-signals.ts`: what an explore session watches
 * besides the DOM. Kept thin — every decision about what the counts MEAN is in
 * the pure module.
 *
 * - **Clipboard**: an init script replaces `navigator.clipboard.writeText` /
 *   `write` and wraps `document.execCommand('copy')` with counters, so a Copy
 *   button is observable (and never touches the machine's real clipboard).
 * - **Popups**: a tab the action opened is recorded with its URL once it
 *   commits, then closed — the session never keeps a second page.
 * - **File choosers, downloads**: counted; a download is cancelled.
 * - **Requests**: every request of the main page, by bucket, the dev
 *   live-reload stream excluded; main-frame navigations counted apart.
 */

import { isIgnoredForSettle } from '../page-settle'
import {
  NO_REQUESTS,
  requestTypeOf,
  type ActionSignals,
  type RequestCounts,
} from './action-signals'
import type { BrowserContext, Page } from '@playwright/test'

const POPUP_COMMIT_MS = 2000

/** Installed before any page script runs; counts into `window.__exploreClipboard`. */
const CLIPBOARD_STUB = `(() => {
  window.__exploreClipboard = 0;
  const bump = () => { window.__exploreClipboard += 1; };
  const clipboard = {
    writeText: () => { bump(); return Promise.resolve(); },
    write: () => { bump(); return Promise.resolve(); },
    readText: () => Promise.resolve(''),
    read: () => Promise.resolve([]),
  };
  try { Object.defineProperty(navigator, 'clipboard', { configurable: true, get: () => clipboard }); } catch {}
  const exec = document.execCommand.bind(document);
  document.execCommand = (command, ...rest) => {
    if (String(command).toLowerCase() === 'copy') { bump(); return true; }
    return exec(command, ...rest);
  };
})();`

export interface SignalRecorder {
  /** Start a fresh window: called right before the action. */
  readonly reset: () => Promise<void>
  /** The window so far; `pixelDiff` and `focusTarget` are filled by the caller. */
  readonly read: () => Promise<Omit<ActionSignals, 'pixelDiff' | 'focusTarget'>>
}

/** Install the clipboard stub on a context: before its first page. */
export const installClipboardStub = async (context: BrowserContext): Promise<void> => {
  await context.addInitScript({ content: CLIPBOARD_STUB })
}

/** Watch one page (and the tabs it opens). Call after the page has loaded. */
export const recordSignals = (context: BrowserContext, page: Page): SignalRecorder => {
  let counts: { -readonly [K in keyof RequestCounts]: number } = { ...NO_REQUESTS }
  let documentLoads = 0
  let fileChoosers = 0
  let popups: string[] = []
  let downloads: string[] = []
  page.on('request', (request) => {
    if (isIgnoredForSettle(request.url())) return
    counts[requestTypeOf(request.resourceType())] += 1
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documentLoads += 1
  })
  page.on('filechooser', () => {
    fileChoosers += 1
  })
  page.on('download', (download) => {
    downloads.push(download.suggestedFilename())
    void download.cancel().catch(() => undefined)
  })
  context.on('page', (popup) => {
    if (popup === page) return
    const sink = popups
    const index = sink.push(popup.url()) - 1
    void popup
      .waitForURL((u) => u.href !== 'about:blank', {
        timeout: POPUP_COMMIT_MS,
        waitUntil: 'commit',
      })
      .catch(() => undefined)
      .then(() => {
        sink[index] = popup.url()
        return popup.close()
      })
      .catch(() => undefined)
  })
  return {
    reset: async () => {
      counts = { ...NO_REQUESTS }
      documentLoads = 0
      fileChoosers = 0
      popups = []
      downloads = []
      await page
        .evaluate(() => {
          ;(window as unknown as { __exploreClipboard?: number }).__exploreClipboard = 0
        })
        .catch(() => undefined)
    },
    read: async () => ({
      urlAfter: page.url(),
      documentLoads,
      popups: [...popups],
      fileChoosers,
      clipboardWrites: await page
        .evaluate(
          () => (window as unknown as { __exploreClipboard?: number }).__exploreClipboard ?? 0
        )
        .catch(() => 0),
      downloads: [...downloads],
      requestsByType: { ...counts },
    }),
  }
}

/** The focused element, as `tag#id[aria-label]` — for a skip link's verdict. */
export const focusedElementOf = (page: Page): Promise<string> =>
  page
    .evaluate(() => {
      const el = document.activeElement
      if (el === null || el === document.body) return 'body'
      const id = el.id === '' ? '' : `#${el.id}`
      const label = el.getAttribute('aria-label')
      return `${el.tagName.toLowerCase()}${id}${label === null ? '' : `[${label}]`}`
    })
    .catch(() => 'unknown')
