/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { expect, type Page, type Request, type Response } from '@playwright/test'

/**
 * OBSERVE A WIDGET'S AGGREGATE READ, WHICHEVER DOOR IT TOOK.
 *
 * A KPI or a chart asks for its figure with the aggregate read of its table.
 * In the browser that read travels inside a batch (`POST /api/reads`), even
 * when it is alone in its window; a direct `GET /api/tables/<t>/aggregate` is
 * the other door, used by scripts and by the page's fallback after a failed
 * batch. A spec that waits for, counts or holds "the aggregate read of table
 * T" reads both doors here, so it states what the widget asked for, never how
 * the request was carried.
 */

/** One aggregate read a request carried: the table it asked and its query. */
interface AggregateRead {
  readonly table: string
  readonly query: Readonly<Record<string, unknown>>
}

const AGGREGATE_PATH = /^\/api\/tables\/([^/]+)\/aggregate$/

/** The entries of a batch request, or none when the body is not one. */
const batchEntries = (
  request: Request
): readonly { readonly key: string; readonly path: string; readonly query?: object }[] => {
  try {
    const body = request.postDataJSON() as { readonly reads?: unknown } | null
    return Array.isArray(body?.reads) ? (body.reads as never) : []
  } catch {
    return []
  }
}

/** Every aggregate read one request carried: a direct GET is one, a batch any number. */
const aggregateReadsIn = (request: Request): readonly AggregateRead[] => {
  const url = new URL(request.url())
  if (request.method() === 'GET') {
    const match = AGGREGATE_PATH.exec(url.pathname)
    return match?.[1] === undefined
      ? []
      : [{ table: match[1], query: Object.fromEntries(url.searchParams) }]
  }
  if (request.method() !== 'POST' || url.pathname !== '/api/reads') return []
  return batchEntries(request).flatMap((entry) => {
    const match = AGGREGATE_PATH.exec(entry.path)
    return match?.[1] === undefined
      ? []
      : [{ table: match[1], query: (entry.query ?? {}) as Readonly<Record<string, unknown>> }]
  })
}

/** Whether a request carried at least one aggregate read of `table`. */
const carriesAggregateReadOf = (request: Request, table: string): boolean =>
  aggregateReadsIn(request).some((read) => read.table === table)

/**
 * Hold every aggregate read of `table`, by either door, until the returned
 * function is called; every other request goes on at once. `stop()` removes
 * the hold from the page.
 */
export const holdAggregateReads = async (
  page: Page,
  table: string
): Promise<(() => void) & { readonly stop: () => Promise<void> }> => {
  const gate: { open?: () => void } = {}
  const opened = new Promise<void>((resolve) => {
    gate.open = resolve
  })
  const matches = (url: URL): boolean =>
    url.pathname === '/api/reads' || AGGREGATE_PATH.exec(url.pathname)?.[1] === table
  await page.route(matches, async (route) => {
    if (carriesAggregateReadOf(route.request(), table)) await opened
    await route.continue()
  })
  return Object.assign(() => gate.open?.(), { stop: () => page.unroute(matches) })
}

/**
 * Start recording the path of every read of `table` the page asks for, a GET
 * under `/api/tables/<table>/` or a batch entry naming one, before it
 * navigates. A records list shows as `/api/tables/<table>/records` whichever
 * door it took, so a spec can say "only the aggregate read, never the rows".
 */
export const recordTableReads = (page: Page, table: string): readonly string[] => {
  const prefix = `/api/tables/${table}/`
  const paths: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname.startsWith(prefix)) paths.push(url.pathname)
    if (request.method() === 'POST' && url.pathname === '/api/reads') {
      for (const entry of batchEntries(request)) {
        if (entry.path.startsWith(prefix)) paths.push(entry.path)
      }
    }
  })
  return paths
}

/**
 * Start recording the answers to every aggregate read of `table`, before the
 * page navigates. `answers()` reads them afterwards, each with its status and
 * JSON body: a GET's own, or, for a batch, each of its reads of `table` (never
 * the batch's own 200); `statuses()` keeps only the statuses. Bodies are read
 * after the action, never inside the listener.
 */
export const recordAggregateAnswers = (
  page: Page,
  table: string
): {
  readonly statuses: () => Promise<readonly number[]>
  readonly answers: () => Promise<readonly { readonly status: number; readonly body: unknown }[]>
} => {
  const responses: Response[] = []
  const pages: Response[] = []
  page.on('response', (response) => {
    if (carriesAggregateReadOf(response.request(), table)) responses.push(response)
    else if ((response.headers()['content-type'] ?? '').startsWith('text/html'))
      pages.push(response)
  })
  const answersOf = async (
    response: Response
  ): Promise<readonly { readonly status: number; readonly body: unknown }[]> => {
    const request = response.request()
    if (request.method() === 'GET') {
      return [{ status: response.status(), body: await response.json().catch(() => undefined) }]
    }
    const keys = new Set(
      batchEntries(request)
        .filter((entry) => AGGREGATE_PATH.exec(entry.path)?.[1] === table)
        .map((entry) => entry.key)
    )
    if (response.status() !== 200) {
      return [...keys].map(() => ({ status: response.status(), body: undefined }))
    }
    const { answers } = (await response.json()) as {
      readonly answers: readonly {
        readonly key: string
        readonly status: number
        readonly body: unknown
      }[]
    }
    return answers
      .filter((answer) => keys.has(answer.key))
      .map((answer) => ({ status: answer.status, body: answer.body }))
  }
  // A page hands its islands their first answers in its data block
  // (`script#sovrium-page-data`): those reached the browser too, so they are
  // counted with the ones it read.
  const handedIn = async (
    response: Response
  ): Promise<readonly { readonly status: number; readonly body: unknown }[]> => {
    const html = await response.text().catch(() => '')
    const block = /<script\b[^>]*\bid="sovrium-page-data"[^>]*>([\s\S]*?)<\/script>/.exec(html)
    if (block?.[1] === undefined) return []
    const { answers } = JSON.parse(block[1]) as {
      readonly answers: Readonly<
        Record<string, { readonly status: number; readonly body: unknown }>
      >
    }
    return Object.entries(answers)
      .filter(
        ([key]) => AGGREGATE_PATH.exec(new URL(key, 'http://page.invalid').pathname)?.[1] === table
      )
      .map(([, answer]) => answer)
  }
  const answers = async () =>
    [
      ...(await Promise.all(responses.map(answersOf))),
      ...(await Promise.all(pages.map(handedIn))),
    ].flat()
  return {
    answers,
    statuses: async () => (await answers()).map((answer) => answer.status),
  }
}

/** One table read a page asked for, by either door: its path and its `groupBy`, if any. */
export interface ReadQuestion {
  readonly path: string
  readonly groupBy?: string
}

/**
 * Start recording every table read the page asks for, before it navigates:
 * each `GET /api/tables/*`, and each read inside a batch (`POST /api/reads`),
 * so a count holds whichever way the page sends its reads. `groupBy` tells a
 * chart's grouped question from a KPI's.
 */
export const recordReadQuestions = (page: Page): readonly ReadQuestion[] => {
  const questions: ReadQuestion[] = []
  // A batch may send a query value as a list of values (the GET's repeated
  // parameter), so `groupBy` is read as a text or the first of a list.
  const ask = (path: string, value: unknown): void => {
    const groupBy = Array.isArray(value) ? (value as readonly unknown[])[0] : value
    questions.push(typeof groupBy === 'string' ? { path, groupBy } : { path })
  }
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (request.method() === 'GET' && url.pathname.startsWith('/api/tables/')) {
      ask(url.pathname, url.searchParams.get('groupBy') ?? undefined)
    }
    if (request.method() === 'POST' && url.pathname === '/api/reads') {
      for (const entry of batchEntries(request)) {
        ask(entry.path, (entry.query as Readonly<Record<string, unknown>> | undefined)?.['groupBy'])
      }
    }
  })
  return questions
}

/**
 * The key of a GET (its path, then its query parameters sorted by name, a
 * repeated one keeping its order): how the page's data block and the
 * hosts' `data-planned-read` name a read (`domain/models/api/tables/read-key.ts`).
 */
const readKeyOf = (path: string, pairs: readonly (readonly [string, string])[]): string => {
  const sorted = pairs.toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const search = new URLSearchParams(sorted.map(([name, value]) => [name, value])).toString()
  return search === '' ? path : `${path}?${search}`
}

/** The keys of the reads one request carried: a GET one, a batch any number. */
const readKeysIn = (request: Request): readonly string[] => {
  const url = new URL(request.url())
  if (request.method() === 'GET')
    return url.pathname.startsWith('/api/') ? [readKeyOf(url.pathname, [...url.searchParams])] : []
  if (request.method() !== 'POST' || url.pathname !== '/api/reads') return []
  return batchEntries(request).map((entry) =>
    readKeyOf(
      entry.path,
      Object.entries((entry.query ?? {}) as Readonly<Record<string, unknown>>).flatMap(
        ([name, value]) =>
          (Array.isArray(value) ? value : [value]).map((one): readonly [string, string] => [
            name,
            String(one),
          ])
      )
    )
  )
}

/**
 * The planned reads each island of the page shown still has to send: for each
 * host naming planned reads (`data-planned-read`) that the page's data block
 * left out, those keys. A page with no block owes none (its islands read as
 * they always did, with no batch held open for them).
 */
const owedReadsOfPage = (page: Page): Promise<readonly (readonly string[])[]> =>
  page.evaluate(() => {
    // A page sent in parts ends each part with a block of its own, joined into
    // the page's as it arrives: the answers carried are those of every block.
    const blocks = Array.from(
      document.querySelectorAll(
        'script#sovrium-page-data[type="application/json"], script[data-sovrium-page-data]'
      )
    )
    if (blocks.length === 0) return []
    const carried = new Set(
      blocks.flatMap((block) => {
        try {
          return Object.keys(
            (
              JSON.parse(block.textContent ?? '{}') as {
                readonly answers?: Readonly<Record<string, unknown>>
              }
            ).answers ?? {}
          )
        } catch {
          return []
        }
      })
    )
    return Array.from(document.querySelectorAll('[data-planned-read]'), (host) =>
      (host.getAttribute('data-planned-read') ?? '')
        .split(' ')
        .filter((key) => key !== '' && !carried.has(key))
    ).filter((keys) => keys.length > 0)
  })

/** How long the page is given to send the reads its block left out: its 1 s bound, with room for a loaded machine. */
const OWED_READS_SENT_WITHIN_MS = 10_000

/**
 * Let the reads a widget starts as it mounts go out, then a quiet turn.
 *
 * After load the page sends the reads its data block left out in ONE batch,
 * held open while an island still owes one, up to 1 s from the first ask
 * (DEC-1863 point 5, `islands/runtime/batched-read.ts`): the batch may leave
 * well after the first island is ready, so no fixed delay is enough. This
 * waits on what the page must send instead: every island whose planned reads
 * the block left out has sent one of them, by a GET or inside a
 * `POST /api/reads`, read off the requests the page made (`page.requests()`;
 * a held request counts as sent). A page that never sends such a read fails
 * here, naming it, rather than reaching an assertion that reads nothing. Then
 * a tenth of a second more, for the reads no plan names (a figure mounting
 * beside them leaves within 50 ms). Used before asserting what a page read,
 * and what it did NOT read, where no request exists to wait for.
 */
export const settleWidgetReads = async (page: Page): Promise<void> => {
  const owed = await owedReadsOfPage(page)
  if (owed.length > 0) {
    const sentKeys = async (): Promise<ReadonlySet<string>> =>
      new Set((await page.requests()).flatMap(readKeysIn))
    const unsent = async (): Promise<readonly string[]> => {
      const sent = await sentKeys()
      return owed.filter((keys) => !keys.some((key) => sent.has(key))).map((keys) => keys.join(' '))
    }
    await expect
      .poll(unsent, {
        message: 'the reads the page left out of its data block were never sent',
        timeout: OWED_READS_SENT_WITHIN_MS,
        intervals: [16],
      })
      .toEqual([])
  }
  await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 100)))
}
