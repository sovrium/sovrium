/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Page, Request, Response } from '@playwright/test'

/**
 * OBSERVE THE ANSWERS A PAGE'S WIDGETS START FROM, WHICHEVER DOOR THEY TOOK.
 *
 * A widget's first answer reaches the browser by one of three doors: the page's
 * data block (`script#sovrium-page-data`, the answers the server read as the
 * reader while drawing the page), a direct `GET` the widget sends after load,
 * or an entry of a batched read (`POST /api/reads`). A spec that says "the
 * board read its table" or "four tiles cost one read of the endpoint" states
 * what reached the widget, never which door carried it: the server answering
 * in the page is the same read, made earlier.
 */

/** One answer a page received for a read, and the door it came through. */
export interface ReceivedAnswer {
  /** The read's path, without its query (`/api/tables/tasks/records`). */
  readonly path: string
  /** The read's query parameters, a repeated one as its first value. */
  readonly query: Readonly<Record<string, string>>
  readonly status: number
  readonly body: unknown
  readonly door: 'block' | 'get' | 'batch'
}

/** Which reads a spec is watching: a path prefix, or a test over a path. */
export type ReadMatcher = string | RegExp | ((path: string) => boolean)

const PAGE_DATA_BLOCK = /<script\b[^>]*\bid="sovrium-page-data"[^>]*>([\s\S]*?)<\/script>/

const matches = (matcher: ReadMatcher, path: string): boolean =>
  typeof matcher === 'string'
    ? path.startsWith(matcher)
    : matcher instanceof RegExp
      ? matcher.test(path)
      : matcher(path)

const queryOf = (params: URLSearchParams): Readonly<Record<string, string>> =>
  Object.fromEntries([...new Set(params.keys())].map((name) => [name, params.get(name) ?? '']))

/** A batch entry's query, its list values read as their first value. */
const batchQueryOf = (query: unknown): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.entries((query ?? {}) as Readonly<Record<string, unknown>>).map(([name, value]) => [
      name,
      String(Array.isArray(value) ? value[0] : value),
    ])
  )

interface BatchEntry {
  readonly key: string
  readonly path: string
  readonly query?: unknown
}

const batchEntries = (request: Request): readonly BatchEntry[] => {
  try {
    const body = request.postDataJSON() as { readonly reads?: unknown } | null
    return Array.isArray(body?.reads) ? (body.reads as readonly BatchEntry[]) : []
  } catch {
    return []
  }
}

const isDocument = (response: Response): boolean =>
  (response.headers()['content-type'] ?? '').startsWith('text/html')

/** The answers a page's (or a partial's) HTML hands in through its data block. */
const blockAnswers = async (response: Response): Promise<readonly ReceivedAnswer[]> => {
  const html = await response.text().catch(() => '')
  const block = PAGE_DATA_BLOCK.exec(html)
  if (block?.[1] === undefined) return []
  const { answers } = JSON.parse(block[1]) as {
    readonly answers?: Readonly<Record<string, { readonly status: number; readonly body: unknown }>>
  }
  return Object.entries(answers ?? {}).map(([key, answer]) => {
    const url = new URL(key, 'http://page.invalid')
    return {
      path: url.pathname,
      query: queryOf(url.searchParams),
      status: answer.status,
      body: answer.body,
      door: 'block' as const,
    }
  })
}

/** Every read answer one response carried: the block's, a GET's own, or a batch's entries. */
const answersIn = async (response: Response): Promise<readonly ReceivedAnswer[]> => {
  const request = response.request()
  const url = new URL(response.url())
  if (request.method() === 'GET' && url.pathname.startsWith('/api/')) {
    return [
      {
        path: url.pathname,
        query: queryOf(url.searchParams),
        status: response.status(),
        body: await response.json().catch(() => undefined),
        door: 'get',
      },
    ]
  }
  if (request.method() === 'POST' && url.pathname === '/api/reads') {
    const entries = batchEntries(request)
    if (response.status() !== 200) return []
    const { answers } = (await response.json().catch(() => ({ answers: [] }))) as {
      readonly answers: readonly {
        readonly key: string
        readonly status: number
        readonly body: unknown
      }[]
    }
    return entries.flatMap((entry) => {
      const answer = answers.find((candidate) => candidate.key === entry.key)
      return answer === undefined
        ? []
        : [
            {
              path: entry.path,
              query: batchQueryOf(entry.query),
              status: answer.status,
              body: answer.body,
              door: 'batch' as const,
            },
          ]
    })
  }
  if (request.method() === 'GET' && isDocument(response)) return blockAnswers(response)
  return []
}

/**
 * Wait for the first answer of a read matching `matcher` to reach the page, by
 * any door. Call it before the navigation or action that brings it, as with
 * `page.waitForResponse`, and await it after.
 */
export const waitForAnswer = async (
  page: Page,
  matcher: ReadMatcher,
  options: { readonly timeout?: number } = {}
): Promise<ReceivedAnswer> => {
  const found: { answer?: ReceivedAnswer } = {}
  await page.waitForResponse(
    async (response) => {
      const answer = (await answersIn(response)).find((candidate) =>
        matches(matcher, candidate.path)
      )
      if (answer !== undefined) found.answer = answer
      return answer !== undefined
    },
    options.timeout === undefined ? {} : { timeout: options.timeout }
  )
  if (found.answer === undefined) throw new Error('no answer matched')
  return found.answer
}

/**
 * Start recording every answer of a read matching `matcher` the page receives,
 * by any door, before it navigates. `answers()` reads them afterwards; bodies
 * are read after the action, never inside the listener.
 */
export const recordAnswers = (
  page: Page,
  matcher: ReadMatcher
): { readonly answers: () => Promise<readonly ReceivedAnswer[]> } => {
  const responses: Response[] = []
  page.on('response', (response) => {
    const url = new URL(response.url())
    const method = response.request().method()
    if (
      (method === 'GET' && (url.pathname.startsWith('/api/') || isDocument(response))) ||
      (method === 'POST' && url.pathname === '/api/reads')
    ) {
      responses.push(response)
    }
  })
  return {
    answers: async () =>
      (await Promise.all(responses.map(answersIn)))
        .flat()
        .filter((answer) => matches(matcher, answer.path)),
  }
}

const PAGE_DATA_BLOCK_WHOLE = /<script\b[^>]*\bid="sovrium-page-data"[^>]*>[\s\S]*?<\/script>/

/**
 * Serve the document at `path` without its data block, as when every answer
 * of the page was left out (the block's ceiling, a spent budget, a failed or
 * late read): its widgets then read after load, the only time they load in
 * front of their reader. The block must be there to remove.
 */
export const serveWithoutPageData = async (page: Page, path: string): Promise<void> => {
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().resourceType() !== 'document') {
        await route.continue()
        return
      }
      const response = await route.fetch()
      const html = await response.text()
      if (!PAGE_DATA_BLOCK_WHOLE.test(html)) {
        throw new Error(`the page at ${path} carries no data block to leave out`)
      }
      await route.fulfill({ response, body: html.replace(PAGE_DATA_BLOCK_WHOLE, '') })
    }
  )
}

/**
 * Hold every browser read matching `matcher`, by either door (a direct GET, or
 * a batch carrying such an entry), until the returned function is called;
 * every other request goes on at once. `stop()` removes the hold.
 */
export const holdReads = async (
  page: Page,
  matcher: ReadMatcher
): Promise<(() => void) & { readonly stop: () => Promise<void> }> => {
  const gate: { open?: () => void } = {}
  const opened = new Promise<void>((resolve) => {
    gate.open = resolve
  })
  const routed = (url: URL): boolean =>
    url.pathname === '/api/reads' ||
    (url.pathname.startsWith('/api/') && matches(matcher, url.pathname))
  await page.route(routed, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const carries =
      url.pathname === '/api/reads'
        ? batchEntries(request).some((entry) => matches(matcher, entry.path))
        : request.method() === 'GET'
    if (carries) await opened
    await route.continue()
  })
  return Object.assign(() => gate.open?.(), { stop: () => page.unroute(routed) })
}
