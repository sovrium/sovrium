/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a page drew, read back off the DOM, so a load shape can set it beside
 * the truth the database holds. A figure that reads only the first page of
 * rows draws the right number at 1,000 rows of nothing and a wrong one at
 * 10,000: this is how a load shape sees it.
 */

import type { PerfRecord } from './_perf-record'
import type { Page } from '@playwright/test'

/** The first number in a drawn text (`12,345`, `€1.2K` reads 1.2 with its suffix kept apart). */
export const numberIn = (text: string): number | null => {
  const match = /-?[\d][\d\s.,\u00a0\u202f]*/.exec(text)
  if (match === null) return null
  const raw = match[0].replace(/[\s\u00a0\u202f,]/g, '')
  const value = Number(raw)
  if (!Number.isFinite(value)) return null
  const suffix = text
    .slice(match.index + match[0].length)
    .trim()
    .charAt(0)
    .toUpperCase()
  const scale = suffix === 'K' ? 1e3 : suffix === 'M' ? 1e6 : suffix === 'B' ? 1e9 : 1
  return value * scale
}

/** Every KPI card on the page: its label and its drawn value text. */
export const drawnKpis = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-role="kpi-label"]')].map((label) => {
      const card = label.closest('[data-slot="card"]') ?? label.parentElement?.parentElement
      const value = card?.querySelector('[data-role="kpi-value"]')
      return { label: (label.textContent ?? '').trim(), value: (value?.textContent ?? '').trim() }
    })
  )

/** Every kanban column: its value, the count its header shows, and the cards it holds. */
export const drawnKanban = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[data-slot="kanban-column"]')].map((column) => ({
      column: column.getAttribute('data-column') ?? '?',
      badge: (
        column.querySelector('[data-slot="kanban-column-header"] [data-slot="badge"]')
          ?.textContent ?? ''
      ).trim(),
      cards: column.querySelectorAll('h3').length,
    }))
  )

const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/** Record each KPI's drawn number beside the truth `truthOf` gives for its label. */
export const recordKpiTruth = async (
  page: Page,
  scenario: string,
  truthOf: Readonly<Record<string, () => Promise<number>>>,
  record: PerfRecord
): Promise<void> => {
  for (const { label, value } of await drawnKpis(page)) {
    const truth = truthOf[label]
    if (truth === undefined) continue
    const drawn = numberIn(value)
    const expected = await truth()
    record(scenario, `kpi-${slug(label)}-drawn`, drawn)
    record(scenario, `kpi-${slug(label)}-truth`, expected)
    record(
      scenario,
      `kpi-${slug(label)}-off-by-percent`,
      drawn === null || expected === 0
        ? null
        : Math.round((Math.abs(drawn - expected) / expected) * 1000) / 10,
      'per-100'
    )
  }
}

/** A query's single number (`SELECT … AS n`), on either engine. */
export const scalar = async (
  executeQuery: (sql: string) => Promise<unknown>,
  sql: string
): Promise<number> => {
  const result = (await executeQuery(sql)) as { n?: unknown; rows?: { n?: unknown }[] }
  return Number(result.n ?? result.rows?.[0]?.n ?? Number.NaN)
}
