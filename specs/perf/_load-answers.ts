/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the concurrency shapes (`load-concurrency`, `load-people`) share: one
 * answer kept as data, its percentiles, and the server's own series read off
 * its metrics endpoint while a burst runs.
 */

import {
  LOAD_METRICS_TOKEN,
  LOAD_TIMEOUT_MS,
  parseServerCounters,
  type ServerCounters,
} from './_load-measure'
import type { PerfRecord } from './_perf-record'
import type { APIResponse, Page } from '@playwright/test'

export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms))

/** Every sample of the metrics page, keyed `name{labels}` as written; null when it did not answer. */
export const readSamples = async (page: Page): Promise<ReadonlyMap<string, number> | null> => {
  try {
    const response = await page.request.get('/api/metrics', {
      headers: { Authorization: `Bearer ${LOAD_METRICS_TOKEN}` },
      timeout: LOAD_TIMEOUT_MS,
    })
    if (!response.ok()) return null
    const samples = new Map<string, number>()
    for (const line of (await response.text()).split('\n')) {
      const match = /^([a-z_:]+)(\{[^}]*\})?\s+([0-9.eE+-]+)$/.exec(line.trim())
      if (match === null) continue
      const [, name = '', labels = '', raw = '0'] = match
      samples.set(`${name}${labels}`, Number(raw))
    }
    return samples
  } catch {
    return null
  }
}

/**
 * The sum of a series' samples whose labels hold every `label="value"` given, or null when the
 * server wrote no sample of it (a series that does not exist on this engine or on this build).
 */
export const seriesSum = (
  samples: ReadonlyMap<string, number> | null,
  name: string,
  ...labels: readonly string[]
): number | null => {
  if (samples === null) return null
  let found = false
  let sum = 0
  for (const [key, value] of samples) {
    if (key.split('{')[0] !== name) continue
    if (!labels.every((label) => key.includes(label))) continue
    found = true
    sum += value
  }
  return found ? sum : null
}

/** Every sample of the named series summed over its labels, or null when the server has none. */
export const readSeries = async (
  page: Page,
  names: readonly string[]
): Promise<Readonly<Record<string, number | null>> | null> => {
  const samples = await readSamples(page)
  if (samples === null) return null
  return Object.fromEntries(names.map((name) => [name, seriesSum(samples, name)]))
}

export interface Answer {
  readonly status: number | 'error'
  readonly wall: number
  readonly statements: number | null
  readonly retryAfter: boolean
  readonly endedAt: number
  /** The first words of a refusal's body, to tell the admission's busy answer from another 503. */
  readonly excerpt?: string
}

/** One call, its outcome kept as data: a timeout or a reset is an `error` answer. */
export const answerOf = async (call: () => Promise<APIResponse>): Promise<Answer> => {
  const started = performance.now()
  try {
    const response = await call()
    const body = await response.body().catch(() => undefined)
    const header = response.headers()['x-sovrium-db-queries']
    return {
      status: response.status(),
      wall: Math.round(performance.now() - started),
      statements: header === undefined ? null : Number(header),
      retryAfter: response.headers()['retry-after'] !== undefined,
      endedAt: performance.now(),
      ...(response.status() >= 500 && body !== undefined
        ? { excerpt: body.toString('utf8').replace(/\s+/g, ' ').slice(0, 160) }
        : {}),
    }
  } catch {
    return {
      status: 'error',
      wall: Math.round(performance.now() - started),
      statements: null,
      retryAfter: false,
      endedAt: performance.now(),
    }
  }
}

export const percentile = (values: readonly number[], p: number): number | null => {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? null
}

/** Answers by status and the 503s without `Retry-After`, as counts. */
export const recordStatuses = (
  record: PerfRecord,
  scenario: string,
  answers: readonly Pick<Answer, 'status' | 'retryAfter' | 'excerpt'>[],
  prefix: string
): void => {
  const statuses = new Map<string, number>()
  for (const answer of answers) {
    statuses.set(String(answer.status), (statuses.get(String(answer.status)) ?? 0) + 1)
  }
  for (const [status, count] of statuses) record(scenario, `${prefix}status-${status}`, count)
  const refusal = answers.find((a) => a.excerpt !== undefined)
  if (refusal !== undefined) console.log(`perf ${scenario}: ${refusal.status}: ${refusal.excerpt}`)
  record(
    scenario,
    `${prefix}refused-with-retry-after`,
    answers.filter((a) => a.status === 503 && a.retryAfter).length
  )
  record(
    scenario,
    `${prefix}refused-without-retry-after`,
    answers.filter((a) => a.status === 503 && !a.retryAfter).length
  )
}

/** Answers by status, the 503s without `Retry-After`, and the reported clocks. */
export const recordAnswers = (
  record: PerfRecord,
  scenario: string,
  answers: readonly Answer[],
  prefix: string
): void => {
  recordStatuses(record, scenario, answers, prefix)
  const walls = answers.map((a) => a.wall)
  record(scenario, `${prefix}wall-p50`, percentile(walls, 50), 'ms')
  record(scenario, `${prefix}wall-max`, percentile(walls, 100), 'ms')
}

type Reading = (samples: ReadonlyMap<string, number> | null) => number | null

/** One reading of a gauge, at a time in ms. */
export interface GaugePoint {
  readonly at: number
  readonly value: number
}

/**
 * The area under a sampled gauge, in value × ms: each reading held until the
 * next one (a step function, left edge). Null when the gauge was never read:
 * a series the server does not write is "n/a", never 0.
 */
export const gaugeArea = (points: readonly GaugePoint[]): number | null => {
  if (points.length === 0) return null
  let area = 0
  for (let index = 1; index < points.length; index++) {
    const previous = points[index - 1]
    const point = points[index]
    if (previous === undefined || point === undefined) continue
    area += previous.value * Math.max(0, point.at - previous.at)
  }
  return Math.round(area)
}

/**
 * Sample the server's metrics every `everyMs` while `body` runs, and keep each named reading's
 * highest value: the peaks of gauges that are back to rest by the time the burst ends. The
 * `areas` readings are integrated over time instead ({@link gaugeArea}): a gauge of statements
 * waiting, integrated, is the statement-milliseconds spent waiting. `scrapes` counts the rig's own
 * reads of the metrics endpoint (the server counts none of them as a request).
 */
export const samplePeaks = async <T>(
  page: Page,
  readings: Readonly<Record<string, Reading>>,
  body: () => Promise<T>,
  options: { readonly everyMs?: number; readonly areas?: Readonly<Record<string, Reading>> } = {}
): Promise<{
  readonly result: T
  readonly peaks: Readonly<Record<string, number | null>>
  readonly areas: Readonly<Record<string, number | null>>
  readonly scrapes: number
}> => {
  const { everyMs = 100, areas = {} } = options
  const peaks: Record<string, number | null> = Object.fromEntries(
    Object.keys(readings).map((name) => [name, null])
  )
  const points: Record<string, GaugePoint[]> = Object.fromEntries(
    Object.keys(areas).map((name) => [name, []])
  )
  let scrapes = 0
  let sampling = true
  const sampler = (async () => {
    while (sampling) {
      const samples = await readSamples(page)
      const at = performance.now()
      scrapes += 1
      for (const [name, read] of Object.entries(readings)) {
        const value = read(samples)
        if (value !== null) peaks[name] = Math.max(peaks[name] ?? 0, value)
      }
      for (const [name, read] of Object.entries(areas)) {
        const value = read(samples)
        if (value !== null) points[name]?.push({ at, value })
      }
      await sleep(everyMs)
    }
  })()
  try {
    const result = await body()
    sampling = false
    await sampler
    return {
      result,
      peaks,
      areas: Object.fromEntries(
        Object.entries(points).map(([name, list]) => [name, gaugeArea(list)])
      ),
      scrapes,
    }
  } finally {
    sampling = false
    await sampler
  }
}

/** The server's handler and database counters out of samples already read. */
export const serverCountersOf = (samples: ReadonlyMap<string, number>): ServerCounters =>
  parseServerCounters([...samples].map(([key, value]) => `${key} ${String(value)}`).join('\n'))
