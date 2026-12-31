/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { answerOf, readSeries, recordAnswers, samplePeaks, seriesSum, sleep } from './_load-answers'
import { waitForQuietServer } from './_load-measure'
import {
  pageAlone,
  pageReaderLeavesMidDraw,
  pageSentInParts,
  pagesInLine,
} from './_load-page-turns'
import { loadShape, type LoadContext } from './_load-run'

/**
 * Load shape `load-concurrency`: the concurrency scenarios ADR-073 D9 and
 * ADR-074 owe the rig, on the workspace at 10,000 and 100,000 rows.
 * Report-only, like every load shape: it records counts and states, and the
 * clocks beside them; nothing here is held to a ceiling.
 *
 * - **The heavy read** is the slower alone of two candidates (a grouped sum
 *   of a rollup, a list sorted on a formula), picked at each size
 *   (`heavy-pick`, its index), and asked with a filter no other ask carried,
 *   so no answer comes from memory.
 * - **S1, one heavy read beside cheap readers.** The heavy read is started, then 10 and then 50
 *   one-row reads of a plain table arrive while it runs. Counts: answers by
 *   status, statements per cheap read (the header), whether the heavy read was
 *   still running when the last cheap one answered. Clocks, reported: each
 *   cheap read's wall, the heavy read's wall.
 * - **S2, arrivals in one second.** 50 and then 200 heavy reads arrive spread
 *   over one second (200 is past the 64 requests admitted at once, so the
 *   queue fills whatever the read costs). Counts: answers by status; `503`s
 *   with and without `Retry-After` (without: expected 0); the server's own
 *   refused count (`http_admission_refused`) over the burst; the most
 *   requests it ever had queued and admitted, and the most SQLite readers in
 *   use, read while the burst runs.
 * - **Cancellation.** The heavy read is asked with a client timeout of a tenth of its own time,
 *   so the client leaves while its statement runs. States: `db_statement_abandoned` while it
 *   runs (its peak) and after the server is quiet again (expected 0); the statement timeouts
 *   over the scenario; a cheap read asked at once after the abandon (its status and
 *   statements). The SQLite readers in use (ADR-074) are read too: a free reader at once is
 *   `sqlite-readers-active` below `sqlite-readers-limit` right after the abandon; a series the
 *   engine does not write leaves its cell empty.
 * - **Page loads** (`_load-page-turns.ts`): a page reader leaving mid-draw, a
 *   page sent in parts, and five page loads sent into S2's 200-arrival burst.
 *   What the server still holds once nobody waits, and when it gives its turn
 *   back, read off its gauges.
 *
 * A state that should be zero is recorded as its count, never asserted: a
 * report with `abandoned-after-quiet: 1` is the finding, and the next size
 * still runs.
 */

/**
 * The heavy-read candidates; the slower alone at each size is the scenarios' heavy read, so the
 * scenarios follow whichever read costs more as the engine changes (`heavy-pick` is its index).
 */
const HEAVY_CANDIDATES = [
  ['grouped-rollup-sum', '/api/tables/projects/aggregate?groupBy=status&aggregate=total_hours:sum'],
  ['sorted-on-formula', '/api/tables/projects/records?limit=100&sort=burn_percent:desc'],
] as const

let asked = 0

/**
 * The heavy read, never answered from memory: every ask carries a filter no other ask carried
 * (`budget` above a value no row is below), so the read-set cache and single-flight see a new
 * question each time and the database does the work every time, as a different reader's would.
 */
const fresh = (url: string): string => {
  asked += 1
  const filter = { and: [{ field: 'budget', operator: 'greaterThan', value: -asked }] }
  return `${url}&filter=${encodeURIComponent(JSON.stringify(filter))}`
}
const CHEAP = '/api/tables/regions/records?limit=1'
const READERS = [10, 50] as const
const CONCURRENCY_SCALES: readonly number[] = [10_000, 100_000]

/**
 * The client's patience in the cancellation scenario: a tenth of the heavy read's own time, so
 * the client leaves while the statement runs even when the read comes out faster this time.
 */
const abandonAfter = (heavyWall: number): number => Math.max(5, Math.floor(heavyWall / 10))

/** S1: one heavy read, then `readers` cheap reads while it runs. */
const heavyBesideCheap = async (
  { api, record, fixtures }: LoadContext,
  heavyUrl: string,
  readers: number
): Promise<void> => {
  const scenario = `s1-heavy-beside-${readers}-cheap`
  await waitForQuietServer(fixtures.page, record, scenario)
  const heavy = answerOf(() => api.get(fresh(heavyUrl)))
  // Let the heavy read reach the database before the cheap readers arrive.
  await sleep(50)
  const cheap = await Promise.all(
    Array.from({ length: readers }, () => answerOf(() => api.get(CHEAP)))
  )
  const heavyAnswer = await heavy
  recordAnswers(record, scenario, cheap, 'cheap-')
  record(scenario, 'heavy-status', heavyAnswer.status === 'error' ? -1 : heavyAnswer.status)
  record(scenario, 'heavy-wall', heavyAnswer.wall, 'ms')
  const statements = cheap.flatMap((a) => (a.statements === null ? [] : [a.statements]))
  record(scenario, 'cheap-statements-max', statements.length === 0 ? null : Math.max(...statements))
  const lastCheap = Math.max(...cheap.map((a) => a.endedAt))
  record(scenario, 'heavy-still-running-at-last-cheap', heavyAnswer.endedAt > lastCheap ? 1 : 0)
}

const ADMISSION = ['http_admission_refused_total', 'http_admission_queued'] as const

/**
 * S2's arrival counts. 50 may not saturate when the heavy read is fast. The admission ceiling
 * is 64 requests at once (`DEFAULT_MAX_ACTIVE_REQUESTS`): 200 arrivals in one second exceed it
 * whatever the read costs, so the queue, and past it the refusal, are tested too.
 */
const ARRIVALS = [50, 200] as const

/** S2: `arrivals` heavy reads spread over one second. */
const arrivalsInOneSecond = async (
  context: LoadContext,
  heavyUrl: string,
  arrivals: number
): Promise<void> => {
  const { api, record, fixtures } = context
  const scenario = `s2-${arrivals}-arrivals-in-1s`
  const { page } = fixtures
  await waitForQuietServer(page, record, scenario)
  const before = await readSeries(page, ADMISSION)
  const gap = 1000 / arrivals
  // Into the larger burst, five page loads at its fullest: what a page load in line gets.
  const pagesAtFullest =
    arrivals === 200 ? sleep(500).then(() => pagesInLine(context, scenario)) : Promise.resolve()
  const { result: answers, peaks } = await samplePeaks(
    page,
    {
      queued: (samples) => seriesSum(samples, 'http_admission_queued'),
      active: (samples) => seriesSum(samples, 'http_admission_active'),
      readers: (samples) => seriesSum(samples, 'db_sqlite_readers_active'),
    },
    () =>
      Promise.all(
        Array.from({ length: arrivals }, async (_, index) => {
          await sleep(Math.round(index * gap))
          return answerOf(() => api.get(fresh(heavyUrl)))
        })
      )
  )
  await pagesAtFullest
  const after = await readSeries(page, ADMISSION)
  recordAnswers(record, scenario, answers, '')
  const refusedBefore = before?.['http_admission_refused_total']
  const refusedAfter = after?.['http_admission_refused_total']
  record(
    scenario,
    'server-refused',
    // A series the server never wrote (nothing refused yet) reads 0 after a burst that refused
    // none, and stays empty when the endpoint did not answer.
    after === null || before === null ? null : (refusedAfter ?? 0) - (refusedBefore ?? 0)
  )
  record(scenario, 'server-queued-peak', peaks['queued'] ?? null)
  record(scenario, 'server-active-peak', peaks['active'] ?? null)
  record(scenario, 'sqlite-readers-active-peak', peaks['readers'] ?? null)
}

const STATEMENTS = [
  'db_statement_abandoned',
  'db_statement_timeouts_total',
  'db_sqlite_readers_active',
  'db_sqlite_readers_limit',
] as const

/** Cancellation: the client leaves the heavy read while its statement runs. */
const abandonHeavyRead = async (
  { api, record, fixtures }: LoadContext,
  heavyUrl: string,
  heavyWall: number
): Promise<void> => {
  const scenario = 'cancellation-heavy-read'
  const { page } = fixtures
  await waitForQuietServer(page, record, scenario)
  const before = await readSeries(page, STATEMENTS)
  const left = await answerOf(() => api.get(fresh(heavyUrl), { timeout: abandonAfter(heavyWall) }))
  record(scenario, 'client-left', left.status === 'error' ? 1 : 0)
  record(scenario, 'abandoned-ask-wall', left.wall, 'ms')
  record(scenario, 'abandon-after', abandonAfter(heavyWall), 'ms')
  const atOnce = await readSeries(page, STATEMENTS)
  record(
    scenario,
    'sqlite-readers-active-after-abandon',
    atOnce?.['db_sqlite_readers_active'] ?? null
  )
  record(scenario, 'sqlite-readers-limit', atOnce?.['db_sqlite_readers_limit'] ?? null)
  const cheap = await answerOf(() => api.get(CHEAP))
  record(scenario, 'cheap-after-abandon-status', cheap.status === 'error' ? -1 : cheap.status)
  record(scenario, 'cheap-after-abandon-statements', cheap.statements)
  record(scenario, 'cheap-after-abandon-wall', cheap.wall, 'ms')
  // The abandoned statement's life: the gauge's peak until it returns.
  let abandonedPeak = atOnce?.['db_statement_abandoned'] ?? null
  const until = performance.now() + 30_000
  while (performance.now() < until) {
    const now = (await readSeries(page, STATEMENTS))?.['db_statement_abandoned'] ?? null
    if (now === null) break
    abandonedPeak = Math.max(abandonedPeak ?? 0, now)
    if (now === 0 && (abandonedPeak ?? 0) > 0) break
    await sleep(50)
  }
  record(scenario, 'abandoned-peak', abandonedPeak)
  await waitForQuietServer(page, record, scenario, 'after-')
  const after = await readSeries(page, STATEMENTS)
  record(scenario, 'abandoned-after-quiet', after?.['db_statement_abandoned'] ?? null)
  const timeoutsBefore = before?.['db_statement_timeouts_total']
  const timeoutsAfter = after?.['db_statement_timeouts_total']
  record(
    scenario,
    'statement-timeouts',
    after === null || before === null ? null : (timeoutsAfter ?? 0) - (timeoutsBefore ?? 0)
  )
}

loadShape(
  'load-concurrency',
  {},
  async (context) => {
    await context.fixtures.createAuthenticatedAdmin()
    // Each candidate alone first; the slowest is the heavy read of every scenario.
    const alone: { name: string; url: string; wall: number }[] = []
    for (const [name, url] of HEAVY_CANDIDATES) {
      const scenario = `heavy-alone-${name}`
      await waitForQuietServer(context.fixtures.page, context.record, scenario)
      const answer = await answerOf(() => context.api.get(fresh(url)))
      context.record(scenario, 'status', answer.status === 'error' ? -1 : answer.status)
      context.record(scenario, 'wall', answer.wall, 'ms')
      context.record(scenario, 'sql-statements', answer.statements)
      if (answer.status === 200) alone.push({ name, url, wall: answer.wall })
    }
    const heavy = alone.reduce<(typeof alone)[number] | undefined>(
      (slowest, next) => (slowest === undefined || next.wall > slowest.wall ? next : slowest),
      undefined
    )
    if (heavy === undefined) {
      context.record('shape', 'no-heavy-read', 1)
      return
    }
    context.record(
      'shape',
      'heavy-pick',
      HEAVY_CANDIDATES.findIndex(([n]) => n === heavy.name)
    )
    context.record('shape', 'heavy-pick-wall', heavy.wall, 'ms')
    for (const readers of READERS) await heavyBesideCheap(context, heavy.url, readers)
    for (const arrivals of ARRIVALS) await arrivalsInOneSecond(context, heavy.url, arrivals)
    await abandonHeavyRead(context, heavy.url, heavy.wall)
    const pageWall = await pageAlone(context)
    if (pageWall !== null) await pageReaderLeavesMidDraw(context, pageWall)
    await pageSentInParts(context)
  },
  { scales: CONCURRENCY_SCALES }
)
