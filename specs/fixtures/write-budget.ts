/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import type { APIRequestContext, Page } from '@playwright/test'

/**
 * Spending the records write budget, so a spec can watch what a page does with
 * the write that comes next.
 *
 * Every `POST`, `PATCH`, `PUT` and `DELETE` under `/api/tables/*` draws on one
 * budget per caller: a signed-in caller by their user, anyone else by address
 * (an API key by its key). Its size is `RATE_LIMIT_WRITES` (120 a window by
 * default) and its window `RATE_LIMIT_WINDOW_SECONDS` (`rateLimitWindowSeconds`
 * on `startServerWithSchema`). A spec lowers the budget through the server's
 * environment — spread {@link WRITE_BUDGET_ENV} into `startServerWithSchema`'s
 * `env` — so it reaches the refusal in a dozen writes rather than a hundred,
 * and {@link spendWriteBudget} spends exactly that many.
 *
 * The spending writes change nothing: each asks for the deletion of no record
 * at all, which the route refuses. They are counted all the same, because the limiter
 * counts a write before the route reads it. Pass the BROWSER's request context
 * (`page.request`) so the writes are counted against the same caller the page
 * is: it shares the page's cookies, and comes from the same address.
 */

/** The write budget a spec boots its server with, kept small so spending it is quick. */
export const TEST_WRITE_BUDGET = 10

/** The server environment that sets the write budget to {@link TEST_WRITE_BUDGET}. */
export const WRITE_BUDGET_ENV = { RATE_LIMIT_WRITES: String(TEST_WRITE_BUDGET) } as const

/** A write that is counted and changes nothing. */
const idleWrite = (request: APIRequestContext, table: string) =>
  request.post(`/api/tables/${encodeURIComponent(table)}/records/batch/delete`, {
    data: { ids: [] },
  })

/**
 * Spend the whole write budget of the caller behind `request` — `budget`
 * writes, the `RATE_LIMIT_WRITES` the server was booted with — then prove the
 * next write is refused. Returns the seconds the refusal asks to wait
 * (`Retry-After`), which every spec reading a "retry in N s" message compares
 * against.
 */
export const spendWriteBudget = async (
  request: APIRequestContext,
  table: string,
  budget: number = TEST_WRITE_BUDGET
): Promise<number> => {
  for (let sent = 0; sent < budget; sent += 10) {
    const batch = Math.min(10, budget - sent)
    await Promise.all(Array.from({ length: batch }, () => idleWrite(request, table)))
  }
  // Control: the budget really is spent, and the refusal names how long to wait
  const refused = await idleWrite(request, table)
  expect(refused.status(), 'the write after the budget').toBe(429)
  const retryAfter = Number(refused.headers()['retry-after'])
  expect(retryAfter, 'Retry-After on the refusal').toBeGreaterThan(0)
  return retryAfter
}

/** The toasts the page is showing, as their message nodes. */
export const toastMessages = (page: Page) =>
  page.locator('[data-sonner-toaster] [data-toast-message]')

/**
 * A rate-limit toast in English: says the requests were too many, and how many
 * seconds to wait — a whole number no larger than the refusal's `Retry-After`.
 */
export const expectRateLimitToast = async (
  page: Page,
  options: { readonly retryAfter: number; readonly language?: 'en' | 'fr' }
): Promise<void> => {
  const words = options.language === 'fr' ? /trop de requêtes/i : /too many requests/i
  const toast = toastMessages(page).filter({ hasText: words })
  await expect(toast).toHaveCount(1)
  const seconds = Number(/(\d+)\s*s\b/.exec((await toast.textContent()) ?? '')?.[1] ?? 'NaN')
  expect(seconds, 'the seconds the toast names').toBeGreaterThan(0)
  expect(seconds).toBeLessThanOrEqual(options.retryAfter)
}

/** The body of the page carries no raw API answer. */
export const expectNoRawJson = async (page: Page): Promise<void> => {
  const body = (await page.locator('body').textContent()) ?? ''
  expect(body).not.toMatch(/"success"\s*:\s*false/)
  expect(body).not.toMatch(/"code"\s*:\s*"/)
}
