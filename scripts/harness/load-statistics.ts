/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pure statistics and rendering for the scheduled load tier.
 *
 * Split from `measure-load.ts` because everything here is decidable from its
 * arguments and nothing here touches a socket — which is the only part of a
 * load harness that can be unit-tested at all, and the part that goes silently
 * wrong. A percentile off by one index still prints a plausible number.
 *
 * WHY THE NUMBERS ARE RELATIVE, NOT ABSOLUTE
 * ------------------------------------------
 * An absolute p99 in milliseconds is a property of whatever else the machine was
 * doing that minute, not only of Sovrium. Below, "steal" stands for that box noise
 * in general. Two consequences shape every function below:
 *
 *   1. **Cross-run trending is NOT supported.** Comparing this week's p99 to
 *      last week's compares two different noise draws. Nothing here computes a
 *      delta against a stored baseline, deliberately, and
 *      {@link renderMarkdownReport} says so in the output rather than leaving
 *      a reader to assume otherwise.
 *   2. **Within-run comparison IS supported.** Steal applies to every scenario
 *      in a run roughly equally, so ratios measured inside one run survive it.
 *      That is why {@link rankScenarios} divides by a baseline scenario
 *      measured on the same box in the same window, and why the SQLite/Postgres
 *      comparison is run back-to-back rather than in two jobs.
 *
 * So the product of this module is an ORDERING plus two ratios, never a
 * millisecond figure to be tracked over time.
 */

/** The two dialects, measured back-to-back so their ratio is steal-robust. */
export type Dialect = 'sqlite' | 'postgres'

/** One completed HTTP request. `ok` is false for a transport error or a >=400. */
export interface Sample {
  readonly ms: number
  readonly ok: boolean
}

/** What one scenario measured, on one dialect. */
export interface ScenarioResult {
  readonly scenario: string
  readonly dialect: Dialect
  readonly clients: number
  readonly requests: number
  readonly errors: number
  readonly wallMs: number
  readonly throughputRps: number
  readonly p50: number
  readonly p95: number
  readonly p99: number
}

/**
 * Nearest-rank percentile over an ASCENDING-sorted array.
 *
 * Nearest-rank rather than an interpolating method on purpose: it always
 * returns a latency that was actually observed, so a p99 is a request that
 * really happened rather than a value between two of them. At the sample counts
 * here (hundreds, not millions) the interpolation would be invented precision.
 *
 * Returns 0 for an empty input — a scenario that completed zero requests has no
 * percentile, and the caller surfaces that through `requests`/`errors`, which
 * is honest where a NaN in a summary table is not.
 */
export const percentile = (sortedAscending: readonly number[], q: number): number => {
  if (sortedAscending.length === 0) return 0
  const clamped = Math.min(Math.max(q, 0), 1)
  const rank = Math.ceil(clamped * sortedAscending.length)
  const index = Math.min(Math.max(rank - 1, 0), sortedAscending.length - 1)
  return sortedAscending[index] as number
}

/**
 * Fold raw samples into a scenario result.
 *
 * `throughputRps` counts ALL completed requests, errors included. An endpoint
 * that fails fast would otherwise look fast, which is the single most
 * misleading thing a load report can say; the error column is what qualifies
 * the throughput, so both are always printed together.
 */
export const summarizeScenario = (
  scenario: string,
  dialect: Dialect,
  clients: number,
  wallMs: number,
  samples: readonly Sample[]
): ScenarioResult => {
  const sorted = samples.map((s) => s.ms).sort((a, b) => a - b)
  return {
    scenario,
    dialect,
    clients,
    requests: samples.length,
    errors: samples.filter((s) => !s.ok).length,
    wallMs,
    throughputRps: wallMs > 0 ? (samples.length / wallMs) * 1000 : 0,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
  }
}

/** A scenario placed in the run's ranking, with its steal-normalized cost. */
export interface RankedScenario {
  readonly result: ScenarioResult
  /**
   * p99 divided by the p99 of the baseline scenario on the SAME dialect in the
   * SAME run. The baseline touches no database, so this is "how much of this
   * endpoint's tail is Sovrium's own work" with the box's noise divided out.
   * `null` when the baseline itself recorded nothing to divide by.
   */
  readonly baselineRatio: number | null
}

/**
 * Order scenarios by steal-normalized tail cost, worst first — the ranked
 * target list that is this tier's entire product.
 *
 * Ranking is by `baselineRatio` rather than by raw p99 precisely because the
 * raw figure carries the box's noise and the ratio does not. Scenarios with no
 * computable ratio sort last: an unrankable row is not a fast row, and putting
 * it at the top would read as the worst offender.
 */
export const rankScenarios = (
  results: readonly ScenarioResult[],
  baselineScenario: string
): readonly RankedScenario[] => {
  const baselineFor = (dialect: Dialect): number | null => {
    const base = results.find((r) => r.dialect === dialect && r.scenario === baselineScenario)
    return base && base.p99 > 0 ? base.p99 : null
  }
  return results
    .map((result) => {
      const base = baselineFor(result.dialect)
      return { result, baselineRatio: base === null ? null : result.p99 / base }
    })
    .sort((a, b) => (b.baselineRatio ?? -1) - (a.baselineRatio ?? -1))
}

/**
 * Per-scenario SQLite-vs-Postgres tail ratio.
 *
 * This is the comparison the tier exists for. SQLite is the zero-config
 * shipping default and serialises writers behind WAL plus a busy-timeout;
 * Postgres does not. Nothing in the repo measures what that costs under
 * concurrent writers, and dialect divergence is this codebase's top defect
 * source. Because both arms run back-to-back on the same box, this ratio is the
 * most steal-robust number the whole run produces.
 */
export interface DialectComparison {
  readonly scenario: string
  readonly sqliteP99: number
  readonly postgresP99: number
  /** sqlite p99 / postgres p99. >1 means SQLite has the longer tail. */
  readonly ratio: number | null
}

export const compareDialects = (
  results: readonly ScenarioResult[]
): readonly DialectComparison[] => {
  const scenarios = [...new Set(results.map((r) => r.scenario))]
  return scenarios.map((scenario) => {
    const sqlite = results.find((r) => r.scenario === scenario && r.dialect === 'sqlite')
    const postgres = results.find((r) => r.scenario === scenario && r.dialect === 'postgres')
    const sqliteP99 = sqlite?.p99 ?? 0
    const postgresP99 = postgres?.p99 ?? 0
    return {
      scenario,
      sqliteP99,
      postgresP99,
      ratio: postgresP99 > 0 && sqliteP99 > 0 ? sqliteP99 / postgresP99 : null,
    }
  })
}

const round = (n: number, places = 2): string => n.toFixed(places)
const ratioCell = (r: number | null): string => (r === null ? 'n/a' : `${round(r)}x`)

/**
 * Render the run as Markdown for `$GITHUB_STEP_SUMMARY`.
 *
 * The summary leads with the ranking and the dialect ratio because a report
 * whose value needs a mental baseline to extract is a report nobody extracts
 * value from — the failure mode that got the boot-time budget rejected. A
 * reader should get a target list from a glance, without holding last week's
 * numbers in their head. The "not a trend" warning is in the output rather than
 * only in this file's header for the same reason: the person misreading two
 * runs as a trend is reading the summary, not the source.
 */
export const renderMarkdownReport = (
  results: readonly ScenarioResult[],
  baselineScenario: string,
  meta: { readonly clients: number; readonly durationMs: number; readonly startedAt: string }
): string => {
  const ranked = rankScenarios(results, baselineScenario)
  const comparisons = compareDialects(results)
  const rankRows = ranked.map(
    (r) =>
      `| ${r.result.scenario} | ${r.result.dialect} | ${ratioCell(r.baselineRatio)} | ` +
      `${round(r.result.p50, 1)} | ${round(r.result.p95, 1)} | ${round(r.result.p99, 1)} | ` +
      `${round(r.result.throughputRps, 1)} | ${r.result.errors}/${r.result.requests} |`
  )
  const dialectRows = comparisons.map(
    (c) =>
      `| ${c.scenario} | ${round(c.sqliteP99, 1)} | ${round(c.postgresP99, 1)} | ${ratioCell(c.ratio)} |`
  )
  return [
    '# Load Tier — ranked targets',
    '',
    `Started ${meta.startedAt} · ${meta.clients} concurrent clients · ${meta.durationMs} ms per scenario`,
    '',
    '> **These numbers do not trend.** A run says nothing about the machine another run had,',
    '> and the run-to-run spread on one machine has never been measured. Comparing this run to an older one compares two unknowns.',
    '> What IS valid is everything measured *inside* one run: the ranking below, and the',
    '> SQLite/Postgres ratio — both arms ran back-to-back on the same box, so the box',
    '> divides out.',
    '>',
    '> **This tier gates nothing, by design.** It produces a target list, not a verdict.',
    '',
    '## Ranked by steal-normalized tail cost',
    '',
    `Relative p99 is each scenario's p99 over the \`${baselineScenario}\` p99 on the same`,
    'dialect in the same run. The baseline touches no database, so the ratio is the share of',
    "the tail that is Sovrium's own work rather than the box's noise. Worst first.",
    '',
    '| Scenario | Dialect | Relative p99 | p50 ms | p95 ms | p99 ms | req/s | errors |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rankRows,
    '',
    '## SQLite vs Postgres, same box, same window',
    '',
    'SQLite is the zero-config shipping default and serialises writers behind WAL plus a',
    'busy-timeout; Postgres does not. A write scenario well above 1.00x is that',
    'serialisation showing up, and is the most load-bearing row here.',
    '',
    '| Scenario | SQLite p99 ms | Postgres p99 ms | SQLite/Postgres |',
    '| --- | --- | --- | --- |',
    ...dialectRows,
    '',
  ].join('\n')
}
