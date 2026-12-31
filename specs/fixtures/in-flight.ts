/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

/**
 * Helpers for the in-flight (pending) state every control that sends a request
 * shows from the press to the answer: `disabled`, `aria-busy="true"`, the house
 * spinner (`[data-loading="true"]`, the `renderSpinnerMark()` output) inside the
 * control, and a word naming what it does as the control's visible text.
 *
 * A pending state is only observable while its request is open, so every spec
 * holds the request at a gate and releases it when it has looked. Nothing here
 * waits on a timer: the state lasts exactly as long as the gate is shut.
 */

/** What a held request is answered with once the gate opens, instead of the real server. */
export interface HeldAnswer {
  readonly status: number
  readonly body: unknown
}

export interface HeldRequests {
  /**
   * How many matching requests have left the page so far, held or not, read NOW.
   *
   * The count is kept by the route handler in the test process, so it moves only
   * once the browser's request has reached it, which can be after the UI already
   * shows the state that sends it. Read it synchronously only where nothing can
   * still be on its way: a `0` proving nothing was sent, or a read after
   * `release()` and an answer the page has drawn. Right after a press, an
   * in-flight assertion or `pressAgain`, wait with {@link HeldRequests.reached}.
   */
  readonly count: () => number
  /**
   * Wait until exactly `n` matching requests have left the page, failing with
   * the count it saw when the wait runs out. The read for a count that a request
   * still on its way could change: after a press, an `expectInFlight`, or
   * `pressAgain` (`await held.reached(1)`: the first press is counted and the
   * second sent nothing more). It passes the moment the count is `n`, so a
   * second request that leaves later still needs the drawn answer and a final
   * synchronous read after `release()` to be caught.
   */
  readonly reached: (n: number, options?: { readonly timeout?: number }) => Promise<void>
  /** Open the gate: every held request, and every later one, goes on. */
  readonly release: () => void
}

/**
 * Hold every request to `url` sent with `method` until `release()` is called,
 * counting them as they leave the page. With `answer`, each one is answered with
 * that status and JSON body instead of reaching the server, which is how a spec
 * makes the server refuse deterministically.
 */
export async function holdRequests(
  page: Page,
  url: string | RegExp,
  options: { readonly method?: string; readonly answer?: HeldAnswer } = {}
): Promise<HeldRequests> {
  if (typeof url === 'string' && /\/submissions$/.test(url)) {
    // A glob ending in `/submissions` misses `…/submissions?surface=embed` — the
    // URL every form placed on a page with `formRef` posts to — and would hold
    // nothing while the spec asserts a state it never saw.
    throw new Error(
      `holdRequests: '${url}' is a glob that a query string slips past; pass a RegExp ending in \`submissions(\\?|$)\``
    )
  }
  const method = options.method ?? 'POST'
  let sent = 0
  let open!: () => void
  const gate = new Promise<void>((resolve) => {
    open = resolve
  })
  await page.route(url, async (route) => {
    if (route.request().method() !== method) {
      await route.fallback()
      return
    }
    sent += 1
    await gate
    if (options.answer === undefined) {
      await route.continue().catch(() => undefined)
      return
    }
    await route
      .fulfill({
        status: options.answer.status,
        contentType: 'application/json',
        body: JSON.stringify(options.answer.body),
      })
      .catch(() => undefined)
  })
  const label = typeof url === 'string' ? url : String(url)
  const reached = async (n: number, wait: { readonly timeout?: number } = {}): Promise<void> => {
    await expect
      .poll(() => sent, {
        message: `holdRequests(${label}): waited for ${n} ${method} request(s) to leave the page`,
        ...(wait.timeout === undefined ? {} : { timeout: wait.timeout }),
      })
      .toBe(n)
  }
  return { count: () => sent, reached, release: () => open() }
}

/**
 * The control is in flight: disabled, marked busy, drawing exactly one spinner,
 * and reading `word` (the built-in or configured in-flight word).
 */
export async function expectInFlight(control: Locator, word: string): Promise<void> {
  await expect(control).toBeDisabled()
  await expect(control).toHaveAttribute('aria-busy', 'true')
  await expect(control.locator('[data-loading="true"]')).toHaveCount(1)
  await expect(control).toHaveText(word)
}

/**
 * The control is back at rest: enabled, not busy, no spinner, reading `label`.
 * The positive control for every in-flight assertion — a control that never
 * left this state would pass an absence check on its own.
 */
export async function expectAtRest(control: Locator, label: string): Promise<void> {
  await expect(control).toBeEnabled()
  await expect(control).not.toHaveAttribute('aria-busy', 'true')
  await expect(control.locator('[data-loading="true"]')).toHaveCount(0)
  await expect(control).toHaveText(label)
}

/**
 * Record, from now on, the order in which elements matching each named selector
 * are added to the page, so a spec can assert that one piece of feedback came
 * before another (field errors before the `onError` notice).
 */
export async function recordArrivalOrder(
  page: Page,
  selectors: Readonly<Record<string, string>>
): Promise<() => Promise<readonly string[]>> {
  await page.evaluate((watched) => {
    const seen: string[] = []
    ;(window as unknown as { __arrivals: string[] }).__arrivals = seen
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of Array.from(mutation.addedNodes)) {
          if (!(node instanceof Element)) continue
          for (const [name, selector] of Object.entries(watched)) {
            if ((node.matches(selector) || node.querySelector(selector)) && !seen.includes(name)) {
              seen.push(name)
            }
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true })
  }, selectors)
  return () =>
    page.evaluate(() => (window as unknown as { __arrivals: string[] }).__arrivals.slice())
}

/**
 * Press `control` the way an impatient reader does — a real mouse press at its
 * centre — whatever state it is in. A locator click would wait for an enabled
 * control and never press a busy one, which is exactly the press under test.
 */
export async function pressAgain(page: Page, control: Locator): Promise<void> {
  const box = await control.boundingBox()
  if (box === null) throw new Error('the control to press again is not on screen')
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

/**
 * Log, from now on, the message of every toast the page shows (`[data-toast]`),
 * in arrival order. A toast dismisses itself after a few seconds, so a
 * retrying `toHaveCount(0)` would pass once a wrongly shown toast had simply
 * gone; the log keeps every toast that was ever shown.
 */
export async function recordToasts(page: Page): Promise<() => Promise<readonly string[]>> {
  await page.evaluate(() => {
    const shown: string[] = []
    const seen = new WeakSet<Element>()
    ;(window as unknown as { __toasts: string[] }).__toasts = shown
    const take = (element: Element) => {
      const toasts = element.matches('[data-toast]')
        ? [element]
        : Array.from(element.querySelectorAll('[data-toast]'))
      for (const toast of toasts) {
        if (seen.has(toast)) continue
        seen.add(toast)
        shown.push((toast.querySelector('[data-toast-message]') ?? toast).textContent?.trim() ?? '')
      }
    }
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of Array.from(mutation.addedNodes)) {
          if (node instanceof Element) take(node)
        }
      }
    }).observe(document.body, { childList: true, subtree: true })
  })
  return () => page.evaluate(() => (window as unknown as { __toasts: string[] }).__toasts.slice())
}

/**
 * Watch, from now on, whether the control `selector` names is given back — on
 * the page and no longer `data-pending` — before the page goes away. A control
 * whose success leaves the page must stay in flight until it does; once the
 * page has gone no locator can say what it looked like in between, so an
 * observer inside the page reports a release on the console the moment it
 * happens, and the report outlives the page. The whole document is observed,
 * so a control an island redraws as a new node is still seen.
 */
export async function watchPendingRelease(page: Page, selector: string): Promise<() => boolean> {
  let released = false
  page.on('console', (message) => {
    if (message.text() === 'sovrium-spec: pending released') released = true
  })
  await page.evaluate((watched) => {
    const check = () => {
      const control = document.querySelector(watched)
      if (control !== null && control.getAttribute('data-pending') !== 'true') {
        console.log('sovrium-spec: pending released')
      }
    }
    new MutationObserver(check).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-pending'],
    })
  }, selector)
  return () => released
}

/**
 * Fire the `pageshow` a browser fires when it shows a page again from its
 * back-forward cache (`persisted: true`). Headless Chromium does not keep pages
 * in that cache under automation, so the event is the part of a return a spec
 * can reproduce.
 */
export async function showAgainFromCache(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
  })
}

/**
 * Watch, from now on, whether the overlay `selector` names starts to close —
 * leaves the page, stops being rendered, or is marked closing (`data-closed`,
 * `data-ending-style`). A closing overlay stays visible for its exit animation,
 * and a click aimed at its backdrop then lands on whatever is under it, so a
 * later `toBeVisible()` can pass on a dialog that did close (or was opened
 * again by that click). The flag, set inside the page the moment it happens,
 * is the measurement.
 */
export async function watchDismissal(
  page: Page,
  selector: string
): Promise<() => Promise<boolean>> {
  await page.evaluate((watched) => {
    const state = { closed: false }
    ;(window as unknown as { __dismissal: { closed: boolean } }).__dismissal = state
    const check = () => {
      const overlay = document.querySelector(watched)
      if (
        overlay === null ||
        !overlay.checkVisibility() ||
        overlay.hasAttribute('data-closed') ||
        overlay.hasAttribute('data-ending-style')
      ) {
        state.closed = true
      }
    }
    new MutationObserver(check).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
    })
  }, selector)
  return () =>
    page.evaluate(
      () => (window as unknown as { __dismissal: { closed: boolean } }).__dismissal.closed
    )
}
