/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect } from '@playwright/test'
import { holdRequests } from '@/specs/fixtures/in-flight'
import type { HeldAnswer, HeldRequests } from '@/specs/fixtures/in-flight'
import type { Page, Request } from '@playwright/test'

/**
 * Shared instruments of the write-refresh browser specs (the six files beside
 * this one). One definition, imported by all, so "no document load" and "while
 * the answer is held" mean the same thing in every file.
 *
 * HOW A TIME BUDGET IS ASSERTED WITHOUT A CLOCK
 * ---------------------------------------------
 * The contract's targets are "≤ 50 ms after input" for the touched row and the
 * other row lists on an edit or a delete, and "≤ the answer + 300 ms" for the
 * rest. A wall-clock bound in a spec measures the runner's load, so neither is
 * asserted with a timer. Instead:
 *
 * - **Before the answer.** The write is HELD at a gate ({@link holdWrite}) and
 *   the spec asserts the change is already drawn while the gate is shut. A page
 *   that waits for the server cannot pass, however fast the server is: the
 *   answer does not exist yet. That is the deterministic form of "≤ 50 ms after
 *   input" — the clock part is reported by `bun run perf:check --timed`.
 * - **After the answer.** The spec asserts the element did NOT change while the
 *   gate was shut (never optimistic), then releases it and asserts the change
 *   arrives, with the count of follow-up reads it took. The 300 ms is reported by
 *   `perf:check`, not asserted here.
 *
 * WHAT "NO DOCUMENT LOAD" MEANS
 * -----------------------------
 * {@link countDocumentLoads} counts main-frame requests of resource type
 * `document`, from the moment it is armed. The first `page.goto` is made BEFORE
 * arming, so a page that refreshes in place reads 0 and a reload, a native form
 * post or a `location.assign` reads 1 or more. An in-app navigation (the engine
 * swapping the main region from a partial) is a `fetch`, not a document, and
 * reads 0.
 */

/** Count main-frame document requests from now on. */
export function countDocumentLoads(page: Page): { readonly loads: () => number } {
  let loads = 0
  page.on('request', (request) => {
    if (request.resourceType() === 'document' && request.frame() === page.mainFrame()) {
      loads += 1
    }
  })
  return { loads: () => loads }
}

/**
 * Hold every write to `url` sent with `method` until `release()`. With
 * `answer`, each one is answered with that status and JSON body instead of
 * reaching the server, which is how a spec makes the server refuse a write
 * deterministically.
 */
export function holdWrite(
  page: Page,
  url: string | RegExp,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  answer?: HeldAnswer
): Promise<HeldRequests> {
  return holdRequests(page, url, answer === undefined ? { method } : { method, answer })
}

/** Resolve once at least one held write has left the page. */
export async function expectWriteSent(held: HeldRequests): Promise<void> {
  await expect
    .poll(() => held.count(), { message: 'the write never left the page' })
    .toBeGreaterThan(0)
}

/** Record every request matching `predicate` from now on, in order. */
export function recordRequests(
  page: Page,
  predicate: (request: Request) => boolean
): { readonly all: () => readonly Request[] } {
  const seen: Request[] = []
  page.on('request', (request) => {
    if (predicate(request)) seen.push(request)
  })
  return { all: () => seen.slice() }
}

/** A read of one table's records list through the records API. */
export const isRecordsRead =
  (table: string) =>
  (request: Request): boolean =>
    request.method() === 'GET' && new URL(request.url()).pathname === `/api/tables/${table}/records`

/** A batched read (`POST /api/reads`), the one way derived elements read again. */
export const isBatchedRead = (request: Request): boolean =>
  request.method() === 'POST' && new URL(request.url()).pathname === '/api/reads'

/** The table names a batched read asked about, read from its JSON body. */
export function tablesInBatch(request: Request): readonly string[] {
  const body = request.postDataJSON() as {
    readonly reads?: ReadonlyArray<{ readonly path?: string }>
  }
  return (body.reads ?? [])
    .map((entry) => /^\/api\/tables\/([^/?]+)/.exec(entry.path ?? '')?.[1] ?? '')
    .filter((table) => table !== '')
}

/**
 * Keep the page's live connection (`/api/realtime/connection`) open but
 * silent: the page believes it is connected, and no change event ever reaches
 * it. Whatever the page then shows after its own write came from that write's
 * answer, never from the server echoing the change back. Arm it before the
 * first `page.goto`; `opened()` is the positive control that the page did
 * reach for its connection (a page with none would make the silence vacuous).
 */
export async function silenceLiveConnection(
  page: Page
): Promise<{ readonly opened: () => number }> {
  let opened = 0
  await page.routeWebSocket(/\/api\/realtime\/connection/, () => {
    opened += 1
  })
  return { opened: () => opened }
}

/** The header every write of a page carries, a token the page chose (DEC-1665). */
export const MUTATION_ID_HEADER = 'x-sovrium-mutation-id'

/** A pending element: marked busy for assistive technology, and in the DOM for the spec. */
export const PENDING = '[data-pending="true"][aria-busy="true"]'

/** The page's toasts, as `runtime/toast.ts` draws them. */
export const TOAST = '[data-toast]'
