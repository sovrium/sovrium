/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readSamples, serverCountersOf } from './_load-answers'
import { gotoSettled, loadAverage, LOAD_TIMEOUT_MS } from './_load-measure'
import { loadShape } from './_load-run'
import { startNetworkLog, waitForQuiet, type RequestEntry } from './_perf-measure'

/**
 * Load shape `load-grid-sort-burst`: a reader changes her mind faster than the grid
 * answers. On the workspace at 100,000 rows, on the projects page, she clicks the sort
 * header of a lookup column (`Company`, read through a link) five times, 30 ms apart,
 * faster than one sort's read answers there. Report-only.
 *
 * **Counts**: the grid's reads sent over the burst (`reads-started`, the bar is
 * one per sort); of those, the reads a later one superseded before they ended
 * (`reads-superseded`), split into those still answered (`superseded-answered`:
 * work nobody waited for) and those cancelled (`superseded-aborted`); the
 * statements of the last sort's read (`statements-last`, the bar is at most 4)
 * and of the whole burst (`statements-total`). **Clocks, reported**: from the
 * last click to the last read's answer (`input-to-settled-ms`, against the
 * 300 ms bar of an interaction), and the server's handler time over the burst
 * (`server-handler-ms`), the work the burst cost it.
 *
 * What it judges: DL4.3 (a read its reader left is cancelled). While no grid
 * read passes its signal, every superseded read is answered and
 * `superseded-aborted` is 0; once the signal is passed through, the superseded
 * reads are aborted and the server's time over the burst falls by their cost.
 *
 * The presses are dispatched as clicks 30 ms apart, so that a sort does not answer
 * before the next press (a pointer click waits for the button to be actionable, tens of
 * ms under load), and `no-superseded-read` is 1 when a run still has none to judge: a
 * row that reads 0 aborted reads then says why.
 */

const SCALES: readonly number[] = [100_000]
const CLICKS = 5
const CLICK_GAP_MS = 30
/**
 * How long the page is given to fall quiet after the last click. The grid's reads end within
 * ms, but a request that stays open on the page keeps the network log from ever reading
 * quiet: the wait then records `settle-timeout` and the counts are read from the reads that
 * ended, after 10 s rather than the load timeout's 150 s.
 */
const SETTLE_LIMIT_MS = 10_000

/** A read the grid sends: a records read of the projects table, alone or in a batch. */
const isGridRead = (entry: RequestEntry): boolean =>
  (entry.kind === 'records' && entry.table === 'projects') ||
  (entry.kind === 'api-read' && entry.path === '/api/reads')

loadShape(
  'load-grid-sort-burst',
  {},
  async ({ fixtures, record }) => {
    const { page, createAuthenticatedAdmin } = fixtures
    await createAuthenticatedAdmin()
    await gotoSettled(page, '/projects')
    const scenario = 'grid-sort-burst'
    const header = page
      .locator('#projects-grid button[data-sort-control]')
      .filter({ hasText: /^Company/ })
      .first()
    await header.waitFor({ state: 'visible', timeout: LOAD_TIMEOUT_MS })
    record(scenario, 'loadavg-start', loadAverage())
    const before = await readSamples(page)
    const log = startNetworkLog(page)
    for (let click = 0; click < CLICKS; click++) {
      if (click > 0) await page.waitForTimeout(CLICK_GAP_MS)
      await header.dispatchEvent('click')
    }
    const lastInputAt = Date.now()
    await waitForQuiet(page, log, lastInputAt, SETTLE_LIMIT_MS).catch(() =>
      record(scenario, 'settle-timeout', 1)
    )
    log.stop()
    const after = await readSamples(page)
    record(scenario, 'loadavg-end', loadAverage())
    const reads = log.entries.filter(isGridRead)
    const superseded = reads.filter((read) =>
      reads.some(
        (later) =>
          later.seq > read.seq && (read.endedAt === undefined || later.startedAt < read.endedAt)
      )
    )
    record(scenario, 'reads-started', reads.length)
    record(scenario, 'reads-superseded', superseded.length)
    record(scenario, 'no-superseded-read', superseded.length === 0 ? 1 : 0)
    record(scenario, 'click-gap', CLICK_GAP_MS, 'ms')
    record(scenario, 'superseded-answered', superseded.filter((r) => r.status !== undefined).length)
    record(scenario, 'superseded-aborted', superseded.filter((r) => r.status === undefined).length)
    record(scenario, 'statements-last', reads.at(-1)?.dbQueries ?? null)
    const statements = reads.flatMap((r) => (r.dbQueries === undefined ? [] : [r.dbQueries]))
    record(scenario, 'statements-max', statements.length === 0 ? null : Math.max(...statements))
    record(
      scenario,
      'statements-total',
      statements.reduce((sum, n) => sum + n, 0)
    )
    const lastEnd = Math.max(...reads.map((r) => r.endedAt ?? 0))
    record(scenario, 'input-to-settled-ms', reads.length === 0 ? null : lastEnd - lastInputAt, 'ms')
    if (before !== null && after !== null) {
      record(
        scenario,
        'server-handler-ms',
        Math.round(serverCountersOf(after).handlerMs - serverCountersOf(before).handlerMs),
        'ms'
      )
    }
  },
  { scales: SCALES }
)
