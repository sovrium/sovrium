/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { answerOf, readSamples, recordStatuses, seriesSum, sleep } from './_load-answers'
import { waitForQuietServer } from './_load-measure'
import type { Answer } from './_load-answers'
import type { LoadContext } from './_load-run'

/**
 * The page-load rows of `load-concurrency`: what a page load holds of the server once nobody
 * waits for it, and while it is sent in parts (ADR-073 D9). Report-only, like the rest of the
 * shape. Each is read off the server's own gauges, sampled every {@link SAMPLE_MS}: the
 * requests at work (`http_admission_active`), the statements whose request left
 * (`db_statement_abandoned`). The page is `/dashboard`, the workspace's heaviest (eight figures,
 * four charts, three grids and a list), asked after a write to a project so no answer of it
 * comes from memory.
 *
 * - **A reader leaves mid-draw** (`page-reader-leaves-mid-draw`): the page asked with a client
 *   timeout of a tenth of its own time. `turn-held-after-leave-ms` is how long the server still
 *   had a request at work after the client left: until a page load stops its reads when its
 *   reader leaves, it is about the rest of the draw; once it does, about one sample.
 * - **A page sent in parts** (`page-sent-in-parts`): the page asked whole while the gauge is
 *   sampled. `turn-released-before-end-ms` is how long before the last byte arrived the server
 *   already had no request at work: a page that gives its admission turn back at its first part
 *   reads the time its other parts took; one that keeps its turn until its last part reads about
 *   one sample.
 * - **A page load in line** (`page-in-line`, run inside S2's burst): five page loads sent when
 *   the burst is fullest. Their statuses and whether a `503` carried `Retry-After`. Whether one
 *   was admitted AFTER the idle guard answered for it is not readable: no series counts it, so
 *   this row reports only what the readers got.
 */

/** How often the gauges are read while a page is asked. */
const SAMPLE_MS = 20
const PAGE = '/dashboard'
const ACTIVE = 'http_admission_active'
const ABANDONED = 'db_statement_abandoned'

let budget = 0

/** Write to one project, so the page's reads that hold it are asked again, not remembered. */
const touchProjects = async ({ api }: LoadContext): Promise<void> => {
  const listed = await api.get('/api/tables/projects/records?limit=1')
  if (!listed.ok()) return
  const body = (await listed.json()) as { readonly records?: readonly { readonly id: unknown }[] }
  const id = body.records?.[0]?.id
  if (id === undefined) return
  budget += 1
  await api.patch(`/api/tables/projects/records/${String(id)}`, {
    data: { fields: { budget: 1_000_000 + budget } },
  })
}

const askPage = (context: LoadContext, timeout?: number): Promise<Answer> =>
  answerOf(() =>
    context.api.get(PAGE, {
      headers: { Accept: 'text/html' },
      ...(timeout === undefined ? {} : { timeout }),
    })
  )

interface GaugeReading {
  readonly at: number
  readonly active: number | null
  readonly abandoned: number | null
}

/** Read the two gauges every {@link SAMPLE_MS} until `stop()` is called; returns every reading. */
const sampleGauges = (context: LoadContext) => {
  const readings: GaugeReading[] = []
  let sampling = true
  const done = (async () => {
    while (sampling) {
      const samples = await readSamples(context.fixtures.page)
      readings.push({
        at: performance.now(),
        active: seriesSum(samples, ACTIVE),
        abandoned: seriesSum(samples, ABANDONED),
      })
      await sleep(SAMPLE_MS)
    }
  })()
  return {
    readings,
    stop: async (): Promise<readonly GaugeReading[]> => {
      sampling = false
      await done
      return readings
    },
  }
}

const peakOf = (readings: readonly GaugeReading[], key: 'active' | 'abandoned'): number | null =>
  readings.reduce<number | null>((peak, r) => {
    const value = r[key]
    return value === null ? peak : Math.max(peak ?? 0, value)
  }, null)

/** The page alone, after a write: its wall, the base the other two rows scale from. */
export const pageAlone = async (context: LoadContext): Promise<number | null> => {
  const scenario = 'page-alone'
  await waitForQuietServer(context.fixtures.page, context.record, scenario)
  await touchProjects(context)
  const answer = await askPage(context)
  context.record(scenario, 'status', answer.status === 'error' ? -1 : answer.status)
  context.record(scenario, 'wall', answer.wall, 'ms')
  context.record(scenario, 'sql-statements', answer.statements)
  return answer.status === 200 ? answer.wall : null
}

/** The page asked with a client that leaves at a tenth of its time; what the server keeps doing. */
export const pageReaderLeavesMidDraw = async (
  context: LoadContext,
  pageWall: number
): Promise<void> => {
  const scenario = 'page-reader-leaves-mid-draw'
  const { record } = context
  await waitForQuietServer(context.fixtures.page, record, scenario)
  await touchProjects(context)
  const leaveAfter = Math.max(5, Math.floor(pageWall / 10))
  const gauges = sampleGauges(context)
  const left = await askPage(context, leaveAfter)
  const leftAt = performance.now()
  // Read on until no request is at work, or 30 s.
  while (performance.now() - leftAt < 30_000) {
    const last = gauges.readings.at(-1)
    if (last !== undefined && last.at > leftAt && last.active === 0) break
    await sleep(SAMPLE_MS)
  }
  const readings = await gauges.stop()
  const busyAfter = readings.filter((r) => r.at > leftAt && (r.active ?? 0) > 0)
  record(scenario, 'client-left', left.status === 'error' ? 1 : 0)
  record(scenario, 'leave-after', leaveAfter, 'ms')
  record(
    scenario,
    'turn-held-after-leave-ms',
    readings.some((r) => r.active !== null)
      ? Math.round((busyAfter.at(-1)?.at ?? leftAt) - leftAt)
      : null,
    'ms'
  )
  record(scenario, 'abandoned-peak', peakOf(readings, 'abandoned'))
  await waitForQuietServer(context.fixtures.page, record, scenario, 'after-')
  const after = await readSamples(context.fixtures.page)
  record(scenario, 'abandoned-after-quiet', seriesSum(after, ABANDONED))
}

/** The page asked whole; how long before its last byte the server had no request at work. */
export const pageSentInParts = async (context: LoadContext): Promise<void> => {
  const scenario = 'page-sent-in-parts'
  const { record } = context
  await waitForQuietServer(context.fixtures.page, record, scenario)
  await touchProjects(context)
  const gauges = sampleGauges(context)
  const answer = await askPage(context)
  const readings = await gauges.stop()
  const lastBusy = readings.filter((r) => (r.active ?? 0) > 0).at(-1)?.at
  record(scenario, 'status', answer.status === 'error' ? -1 : answer.status)
  record(scenario, 'wall', answer.wall, 'ms')
  record(scenario, 'active-peak', peakOf(readings, 'active'))
  record(
    scenario,
    'turn-released-before-end-ms',
    lastBusy === undefined ? null : Math.max(0, Math.round(answer.endedAt - lastBusy)),
    'ms'
  )
}

/** Five page loads sent when a burst is fullest; what they got while in line. */
export const pagesInLine = async (context: LoadContext, scenario: string): Promise<void> => {
  const pages = await Promise.all(Array.from({ length: 5 }, () => askPage(context)))
  recordStatuses(context.record, scenario, pages, 'page-in-line-')
  context.record(scenario, 'page-in-line-wall-max', Math.max(...pages.map((p) => p.wall)), 'ms')
}
