/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One shot: prepare the page (unlock, scheme, loading wait, masks), write the
 * PNG(s), and build the record that says what the page answered while it was
 * being photographed.
 *
 * ## What a shot measures
 *
 * Traffic since its last navigation (responses, real 429s, 5xx, page and
 * console errors), the document after the console unlock (app pages get none
 * and record `clipped` when a region scrolls on its own instead), whether the
 * unlock itself worked (`unlockFailed` — a shell that changed shape is recorded
 * `clipped`, never captured as one silent viewport), whether the forced scheme
 * took (`darkApplied`, recorded, never forced), and the loading markers still
 * visible. A real 429, a status that is not the one expected, or a loading
 * marker left on a page that does not draw one on purpose makes the shot
 * INVALID: the PNG is kept as evidence and the next run re-shoots it.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { measureDocument, probeUnlock, UNLOCK_CSS, unlockFailed } from '../browser-context'
import { statusProblem, tallyInjected, waitForLoadingCleared } from '../capture-health'
import { planParts } from '../capture-policy'
import { applyMasks } from '../frame-capture'
import { clipVerdict, readClipRegions } from './clip-check'
import { shotFileName, shotLocationOf } from './shot-paths'
import { degradedRecordOf, NO_INJECTION, type HostKind, type ShotRecord } from './shot-record'
import type { CellJob, ShotJob } from './matrix'
import type { Page } from '@playwright/test'

/** Chromium refuses a capture past ~16,384 device px; parts stay under this. */
const DEVICE_PX_LIMIT = 16_000

/** One response the page received, and whether a route handler of this run answered it. */
export interface ObservedResponse {
  readonly status: number
  readonly url: string
  readonly injected: boolean
}

export interface Observed {
  readonly responses: ObservedResponse[]
  readonly pageErrors: string[]
  readonly consoleErrors: string[]
}

/** What the fault axis adds to a shot (`fault-steps.ts`); absent on a happy shot. */
export interface FaultEvidence {
  /** The marker that proved the state rendered; `null` when a held loading shot showed none. */
  readonly markerSeen?: string | null
  /** A flagged observation that does not invalidate the shot (`no-loading-marker`). */
  readonly observed?: string
  /** Why the fault shot is not a picture of its state, when it is not. */
  readonly problem?: string
  readonly retriesObserved?: number
  readonly source?: ShotRecord['source']
  /** Requests held at the shot (a loading fault): injected, with no response yet. */
  readonly held?: number
  /** Requests aborted by a network fault: injected, with no response at all. */
  readonly aborted?: number
}

export interface ShotInput {
  readonly page: Page
  readonly cell: CellJob
  readonly job: ShotJob
  readonly observed: Observed
  readonly status: number | null
  readonly expectStatus?: number
  readonly startedAt: number
  readonly hostKind: HostKind
  readonly runId: string
  readonly repoRoot: string
  readonly mutations: readonly string[]
  /** Skip the loading wait: a loading fault photographs the skeleton on purpose. */
  readonly keepLoading?: boolean
  /** The target the latest `waitForAny` matched. */
  readonly waitMatched?: string
  readonly fault?: FaultEvidence
}

const pathOf = (url: string): string => (URL.canParse(url) ? new URL(url).pathname : url)

/** A region that scrolls on its own: content the page capture cannot show. */
const sha256Of = (buffer: Buffer): string =>
  new Bun.CryptoHasher('sha256').update(buffer).digest('hex')

const screenshots = async (
  input: ShotInput,
  metricsHeight: number,
  metricsWidth: number,
  floored: boolean
) => {
  const { page, job, cell } = input
  if (job.crop !== undefined) {
    const box = await page.locator(job.crop.selector).first().boundingBox()
    if (box === null) throw new Error(`crop selector ${job.crop.selector} matched nothing visible`)
    const pad = job.crop.pad ?? 0
    return [
      {
        name: shotFileName(job),
        buffer: await page.screenshot({
          fullPage: true,
          clip: {
            x: Math.max(0, box.x - pad),
            y: Math.max(0, box.y - pad),
            width: box.width + 2 * pad,
            height: box.height + 2 * pad,
          },
        }),
      },
    ]
  }
  if (job.mode === 'viewport')
    return [{ name: shotFileName(job), buffer: await page.screenshot({ fullPage: false }) }]
  const parts = planParts(metricsHeight, Math.floor(DEVICE_PX_LIMIT / cell.dpr))
  const width = Math.max(cell.viewport.width, Math.ceil(metricsWidth))
  if (parts.length === 0)
    return [
      {
        name: shotFileName(job),
        buffer: floored
          ? await page.screenshot({
              fullPage: true,
              clip: { x: 0, y: 0, width, height: Math.ceil(metricsHeight) },
            })
          : await page.screenshot({ fullPage: true }),
      },
    ]
  const out: { name: string; buffer: Buffer }[] = []
  for (const part of parts)
    out.push({
      name: shotFileName(job, part.index),
      buffer: await page.screenshot({
        fullPage: true,
        clip: { x: 0, y: part.y, width, height: part.height },
      }),
    })
  return out
}

/** Take one shot and answer its record. The PNGs are written; the record is the caller's to write. */
export const takeShot = async (input: ShotInput): Promise<ShotRecord> => {
  const { page, cell, job } = input
  const unlocked = cell.surface !== 'app'
  if (unlocked) await page.addStyleTag({ content: UNLOCK_CSS })
  await page.emulateMedia({ colorScheme: cell.scheme })
  const hasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'))
  const drawsLoading = job.route === '/design-system' || job.route.startsWith('/design-system/')
  const loading =
    drawsLoading || input.keepLoading === true ? {} : await waitForLoadingCleared(page)
  await page.evaluate(() => document.fonts.ready)
  const masks = await applyMasks(page, job.mask ?? [])
  await page.evaluate(
    () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  )
  const metrics = await measureDocument(page)
  const failedUnlock = unlocked && unlockFailed(await probeUnlock(page))
  // Scroll containers, not the document height: a fill shell is one viewport by design.
  const clippedBy = clipVerdict(await readClipRegions(page), failedUnlock)
  const location = shotLocationOf(job, input.hostKind, input.runId)
  const dir = join(input.repoRoot, location.runFolder, location.dir)
  mkdirSync(dir, { recursive: true })
  const buffers = await screenshots(input, metrics.height, metrics.width, metrics.viewportFloored)
  for (const { name, buffer } of buffers) writeFileSync(join(dir, name), buffer)
  const real = input.observed.responses.filter((r) => !r.injected)
  const limited = real.filter((r) => r.status === 429)
  const statusIssue =
    input.status === null ? undefined : statusProblem(input.status, input.expectStatus)
  const loadingLeft = Object.entries(loading).filter(([, n]) => n > 0)
  const tally = tallyInjected(input.observed.responses)
  const held = input.fault?.held ?? 0
  const aborted = input.fault?.aborted ?? 0
  const injected =
    tally.count + held + aborted === 0
      ? NO_INJECTION
      : {
          ...tally,
          count: tally.count + held + aborted,
          byStatus: {
            ...tally.byStatus,
            ...(held === 0 ? {} : { held }),
            ...(aborted === 0 ? {} : { aborted }),
          },
        }
  const reasons = [
    ...(limited.length > 0
      ? [
          `${String(limited.length)} real request(s) answered 429 — boot with RATE_LIMIT_WINDOW_SECONDS=1`,
        ]
      : []),
    ...(statusIssue === undefined ? [] : [`the route ${statusIssue}`]),
    ...(loadingLeft.length > 0
      ? [`still loading: ${loadingLeft.map(([s, n]) => `${s} x${String(n)}`).join(', ')}`]
      : []),
    ...(input.fault?.problem === undefined ? [] : [input.fault.problem]),
  ]
  const { degraded: _none, ...identity } = degradedRecordOf(job, input.hostKind, '')
  return {
    ...identity,
    status: input.status,
    ...(input.expectStatus === undefined ? {} : { expectStatus: input.expectStatus }),
    darkApplied: hasDark,
    locale: cell.locale ?? 'en',
    unlocked,
    files: buffers.map((b) => `${location.dir}/${b.name}`),
    cssWidth: Math.round(metrics.width),
    cssHeight: Math.round(metrics.height),
    parts: buffers.length > 1 ? buffers.length : 0,
    dpr: cell.dpr,
    clipped: clippedBy.length > 0,
    ...(clippedBy.length === 0 ? {} : { clippedBy }),
    requests: {
      total: real.length,
      rateLimited: limited.length,
      rateLimitedPaths: [...new Set(limited.map((r) => pathOf(r.url)))],
      serverErrors: real.filter((r) => r.status >= 500).length,
    },
    pageErrors: [...input.observed.pageErrors],
    consoleErrors: [...input.observed.consoleErrors],
    loadingMarkersLeft: loading,
    ...(reasons.length === 0 ? {} : { invalid: reasons.join('; ') }),
    sha256: buffers.map((b) => sha256Of(b.buffer)),
    mutations: [...input.mutations],
    masks: masks.map((m) => ({ selector: m.selector, matched: m.matched })),
    durationMs: Date.now() - input.startedAt,
    injected,
    ...(input.waitMatched === undefined ? {} : { waitMatched: input.waitMatched }),
    ...(input.fault?.markerSeen === undefined ? {} : { markerSeen: input.fault.markerSeen }),
    ...(input.fault?.observed === undefined ? {} : { observed: input.fault.observed }),
    ...(input.fault?.retriesObserved === undefined
      ? {}
      : { retriesObserved: input.fault.retriesObserved }),
    ...(input.fault?.source === undefined ? {} : { source: input.fault.source }),
  }
}
