/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The scenarios the shapes share: a page load measured for counts, a page
 * load repeated for its time to first byte, and a reader going back to a page
 * she has seen (by its sidebar link, then by the browser's Back).
 */

import { expect } from '@/specs/fixtures'
import {
  countRequests,
  documentFacts,
  documentTtfb,
  plannedKeysRefetched,
  quantile,
  scrollThrough,
  startNetworkLog,
  traceLine,
  waitForQuiet,
  type NetworkLog,
  type RequestEntry,
} from './_perf-measure'
import { answeredBeforeVisible, armVisibleProbe, readVisibleProbe } from './_perf-visible'
import type { PerfRecord, RequestNotes } from './_perf-record'
import type { Page } from '@playwright/test'

export type Record = PerfRecord

/** How many loads a time-to-first-byte figure is taken over. */
export const TTFB_RUNS = 20

/** A batched read: the islands' mount reads, or a re-read, in one request. */
const isReadBatch = (entry: RequestEntry): boolean =>
  entry.method === 'POST' && entry.path === '/api/reads'

/**
 * The requests the document `path` loaded into sent: those started after its
 * own answer arrived, in the browser's event order (`seq` against the
 * document's `answeredSeq`, the ordering the grid writes use). The log starts
 * before `page.goto`, so it also holds what the OUTGOING document sent while
 * the navigation was under way (a read-ahead it started as it was left); that
 * cost is the previous page's, never this one's.
 */
const sentByNewDocument = (log: NetworkLog, path: string): readonly RequestEntry[] => {
  const document = log.entries.findLast(
    (entry) => entry.kind === 'document' && entry.answeredSeq !== undefined
  )
  if (document?.answeredSeq === undefined) {
    throw new Error(`${path}: no answered document request in the log`)
  }
  const answeredSeq = document.answeredSeq
  return log.entries.filter((entry) => entry.kind !== 'document' && entry.seq > answeredSeq)
}

/** One load of `path`, settled: its document, its statements and what it sent. */
interface PageLoad {
  readonly html: string
  readonly documentSql: number | null
  readonly sent: readonly RequestEntry[]
}

/**
 * Load `path`, wait for quiet, scroll it through and back (so every island
 * mounted on visibility has mounted and read), and hand back what it cost.
 */
const loadSettled = async (page: Page, path: string): Promise<PageLoad> => {
  const log = startNetworkLog(page)
  const response = await page.goto(path, { waitUntil: 'load' })
  if (response === null || response.status() !== 200) {
    throw new Error(`${path} answered ${response?.status() ?? 'nothing'}, not 200`)
  }
  const html = await response.text()
  const documentSql = response.headers()['x-sovrium-db-queries']
  await waitForQuiet(page, log)
  await scrollThrough(page, log)
  const sent = sentByNewDocument(log, path)
  log.stop()
  return { html, documentSql: documentSql === undefined ? null : Number(documentSql), sent }
}

/**
 * Load `path` twice in the same browser session against the same server, and
 * record what the SECOND load cost: the document, what the browser read after
 * it, and what the server did for each (DEC-1670 point 37).
 *
 * The first load is discarded except for its document's statements, recorded
 * as `sql-statements-document-cold` (reported, never budgeted): the first time
 * this process serves this page in the run, so it holds the one-time catalogue
 * probes (one per table per process, for the tables no earlier page of the run
 * already read) and, on a fresh server, the identity statements that create
 * the signing key. The second load's document statements are
 * `sql-statements-document-warm`, the budgeted row: the same page already
 * served once by the same process, which is what a reader's repeat view costs
 * and what the budget gates. Every other metric is the warm load's.
 */
export const measurePageLoad = async (
  page: Page,
  path: string,
  scenario: string,
  record: Record
): Promise<void> => {
  const cold = await loadSettled(page, path)
  record(scenario, 'sql-statements-document-cold', cold.documentSql)
  const { html, documentSql, sent } = await loadSettled(page, path)
  const facts = documentFacts(html)
  // The page's own data cost, apart from what it read ahead of the reader.
  const afterLoad = sent.filter((entry) => !entry.prefetch)
  const readAheads = sent.filter((entry) => entry.prefetch && entry.kind !== 'asset')
  const counts = countRequests(afterLoad)
  traceLine({
    scenario,
    path,
    hosts: facts.hosts,
    sent: sent.map((entry) => ({
      method: entry.method,
      url: entry.url,
      kind: entry.kind,
      table: entry.table,
      prefetch: entry.prefetch,
      plannedKeyRefetch: plannedKeysRefetched([entry], facts.drawnTables) === 1,
      sql: entry.dbQueries,
    })),
  })

  record(scenario, 'html-bytes', facts.htmlBytes, 'bytes')
  record(scenario, 'island-props-bytes', facts.islandPropsBytes, 'bytes')
  record(scenario, 'islands', facts.islands)
  record(scenario, 'drawn-islands', facts.drawnIslands)
  record(scenario, 'modulepreloads', facts.modulepreloads)
  record(scenario, 'api-requests-after-load', counts.api)
  record(scenario, 'records-reads-after-load', counts.records)
  record(scenario, 'aggregate-reads-after-load', counts.aggregate)
  record(scenario, 'automation-calls-after-load', counts.automation)
  record(scenario, 'other-api-reads-after-load', counts.apiRead)
  record(scenario, 'planned-keys-refetched', plannedKeysRefetched(afterLoad, facts.drawnTables))
  // How many batched reads (`POST /api/reads`) the page's islands sent: one when the
  // mount batch holds, more when it split. Budgeted at 1 where a page batches and 0
  // elsewhere: `api-requests-after-load` holds the same requests, but cannot tell one
  // batch split in two from two islands.
  record(scenario, 'read-batches-after-load', afterLoad.filter(isReadBatch).length)
  // Reads sent ahead of the reader (a grid's next page once its pager is in view,
  // DEC-1669), recognised by `X-Sovrium-Prefetch: 1`. Kept out of the page's own counts
  // above, a decided behaviour, and budgeted on its own at what a pager in view at load
  // reads, 0 elsewhere.
  record(scenario, 'read-ahead-reads-after-load', readAheads.length)
  record(scenario, 'sql-statements-document-warm', documentSql)
  record(scenario, 'sql-statements-api-after-load', counts.sqlApiTotal)
}

/** Load `path` {@link TTFB_RUNS} times and record the p50 and p75 time to first byte. */
export const measureTtfb = async (
  page: Page,
  path: string,
  scenario: string,
  record: Record
): Promise<void> => {
  const samples: number[] = []
  for (let run = 0; run < TTFB_RUNS; run++) {
    const response = await page.goto(path, { waitUntil: 'domcontentloaded' })
    if (response === null || response.status() !== 200) {
      throw new Error(`${path} answered ${response?.status() ?? 'nothing'} on run ${run + 1}`)
    }
    samples.push(await documentTtfb(page))
  }
  record(scenario, 'ttfb-p50', quantile(samples, 0.5), 'ms')
  record(scenario, 'ttfb-p75', quantile(samples, 0.75), 'ms')
}

// ---------------------------------------------------------------------------
// Interactions
// ---------------------------------------------------------------------------

export const sidebarLink = (page: Page, name: string) =>
  page.locator('#app-sidebar').getByRole('link', { name, exact: true })

export const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name })

/** Load `path`, wait for it to settle, and hand back a fresh log for what follows. */
export const settleOn = async (page: Page, path: string, title: string): Promise<NetworkLog> => {
  await page.goto(path, { waitUntil: 'load' })
  await expect(heading(page, title)).toBeVisible()
  const warmup = startNetworkLog(page)
  await waitForQuiet(page, warmup)
  warmup.stop()
  return startNetworkLog(page)
}

/** Click, then wait for `title` and a quiet network; the time from click to settled. */
export const clickAndSettle = async (
  page: Page,
  log: NetworkLog,
  click: () => Promise<unknown>,
  title: string
): Promise<{
  readonly visibleMs: number
  readonly settledMs: number
  readonly visibleAt: number
}> => {
  const start = Date.now()
  await click()
  await expect(heading(page, title)).toBeVisible()
  const visibleAt = Date.now()
  const visibleMs = visibleAt - start
  await waitForQuiet(page, log)
  return { visibleMs, settledMs: Math.max(visibleMs, log.lastActivity() - start), visibleAt }
}

/**
 * How the revisit on screen ended (`data-revisit` on the main region,
 * `islands/navigation/spa-nav-revisit.ts`): `unchanged` left the page shown
 * from memory as it was, `swapped` drew the page read again in its place, and
 * its islands read once more. A note of the request list, never a count.
 */
export const revisitNote = async (page: Page): Promise<RequestNotes> => ({
  revisit: await page
    .locator('#main-content')
    .getAttribute('data-revisit')
    .catch(() => null),
})

/** Record the requests of one interaction, and the list of them behind the counts. */
export const recordInteraction = (
  record: Record,
  scenario: string,
  log: NetworkLog,
  notes?: RequestNotes
): void => {
  const counts = countRequests(log.entries)
  record.requests(scenario, log, notes)
  record(scenario, 'document-loads', counts.documents)
  record(scenario, 'api-requests', counts.api)
  record(scenario, 'records-reads', counts.records)
  record(scenario, 'aggregate-reads', counts.aggregate)
  record(scenario, 'sql-statements-api', counts.sqlApiTotal)
}

/**
 * A return to a page the reader has seen, by `move` (a link's click or the
 * browser's Back): settled like any click, with the requests answered before
 * the page was visible read on the browser's clock (`_perf-visible.ts`).
 */
export const returnAndSettle = async (
  page: Page,
  log: NetworkLog,
  move: () => Promise<unknown>,
  title: string
): Promise<{ readonly answeredBeforeVisible: number }> => {
  await armVisibleProbe(page, title)
  await clickAndSettle(page, log, move, title)
  return { answeredBeforeVisible: answeredBeforeVisible(await readVisibleProbe(page)) }
}

/** Two pages a sidebar joins: where the reader starts, and the page she visits in between. */
export interface ReturnVisit {
  readonly home: { readonly path: string; readonly title: string }
  readonly away: { readonly link: string; readonly title: string }
  readonly homeLink: string
}

/**
 * Counts mode: `revisit` (home -> away -> home by its link) and `back-forward`
 * (home -> away -> the browser's Back), each with its requests and the ones
 * answered before home was visible again.
 */
export const measureReturnVisits = async (
  page: Page,
  visit: ReturnVisit,
  record: Record
): Promise<void> => {
  let log = await settleOn(page, visit.home.path, visit.home.title)
  await clickAndSettle(
    page,
    log,
    () => sidebarLink(page, visit.away.link).click(),
    visit.away.title
  )
  log.stop()
  log = startNetworkLog(page)
  const revisit = await returnAndSettle(
    page,
    log,
    () => sidebarLink(page, visit.homeLink).click(),
    visit.home.title
  )
  recordInteraction(record, 'revisit', log, await revisitNote(page))
  record('revisit', 'answered-before-visible', revisit.answeredBeforeVisible)
  log.stop()

  log = await settleOn(page, visit.home.path, visit.home.title)
  await clickAndSettle(
    page,
    log,
    () => sidebarLink(page, visit.away.link).click(),
    visit.away.title
  )
  log.stop()
  log = startNetworkLog(page)
  const back = await returnAndSettle(page, log, () => page.goBack(), visit.home.title)
  recordInteraction(record, 'back-forward', log, await revisitNote(page))
  record('back-forward', 'answered-before-visible', back.answeredBeforeVisible)
  log.stop()
}

/** Timed mode: click-to-visible percentiles of the same two returns, over `runs` rounds. */
export const timeReturnVisits = async (
  page: Page,
  visit: ReturnVisit,
  record: Record,
  runs: number
): Promise<void> => {
  const revisit: number[] = []
  const back: number[] = []
  for (let run = 0; run < runs; run++) {
    let log = await settleOn(page, visit.home.path, visit.home.title)
    await clickAndSettle(
      page,
      log,
      () => sidebarLink(page, visit.away.link).click(),
      visit.away.title
    )
    log.stop()
    log = startNetworkLog(page)
    revisit.push(
      (
        await clickAndSettle(
          page,
          log,
          () => sidebarLink(page, visit.homeLink).click(),
          visit.home.title
        )
      ).visibleMs
    )
    log.stop()
    log = startNetworkLog(page)
    await clickAndSettle(
      page,
      log,
      () => sidebarLink(page, visit.away.link).click(),
      visit.away.title
    )
    log.stop()
    log = startNetworkLog(page)
    back.push((await clickAndSettle(page, log, () => page.goBack(), visit.home.title)).visibleMs)
    log.stop()
  }
  record('revisit', 'click-to-visible-p50', quantile(revisit, 0.5), 'ms')
  record('revisit', 'click-to-visible-p75', quantile(revisit, 0.75), 'ms')
  record('back-forward', 'back-to-visible-p50', quantile(back, 0.5), 'ms')
  record('back-forward', 'back-to-visible-p75', quantile(back, 0.75), 'ms')
}
