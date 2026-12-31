/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The COST CRITERIA: the E2E spec files that count the statements or rows a
 * read cost through the `x-sovrium-db-queries` / `x-sovrium-db-rows` headers,
 * and the source paths whose change can move what those files measure.
 *
 * Why it exists. Sweeps and `bun run quality` run `@regression` only, and a
 * regression step may be a looser replay of its `@spec`. A cost criterion is
 * only proved by running its file WHOLE. So a change under
 * {@link COST_CRITERIA_TRIGGERS} owes one whole-file pass over
 * {@link listCostCountingSpecs}; `bun run gates:lane` prints the command when
 * the change touches a trigger, and `Cost Criteria Comparisons`
 * (`scripts/drift/check-cost-criteria.ts`) holds the trigger list to the tree
 * and the comparisons to the live-then-again rule.
 *
 * Read by `scripts/drift/check-cost-criteria.ts` and `scripts/dev/gates-lane.ts`.
 */

/** A spec file counts statements when it reads either cost header or turns it on. */
export const COST_HEADER_PATTERN = /x-sovrium-db-(?:queries|rows)|SOVRIUM_DB_QUERY_HEADER/

/**
 * Spec trees that mention the header without being an acceptance criterion:
 * the fixture self-tests and the harness itself, and the `@perf` tier, which
 * `bun run perf:check` runs on its own baseline.
 */
const NOT_CRITERIA_PREFIXES: readonly string[] = ['specs/fixtures/', 'specs/perf/']

/** Whether a repository-relative spec path, holding `source`, is a cost-counting criterion file. */
export const isCostCountingSpec = (path: string, source: string): boolean =>
  path.startsWith('specs/') &&
  path.endsWith('.spec.ts') &&
  !NOT_CRITERIA_PREFIXES.some((prefix) => path.startsWith(prefix)) &&
  COST_HEADER_PATTERN.test(source)

/**
 * The source paths whose change can move a cost criterion: the read-set cache,
 * the data plan, the read use-cases and queries, the statement counter and the
 * cost headers. A prefix ending in `/` covers a directory. Every entry must
 * exist in the tree (`Cost Criteria Comparisons` fails a stale one), so a
 * rename cannot quietly turn a trigger off.
 */
export const COST_CRITERIA_TRIGGERS: readonly string[] = [
  // The read-set cache: its port, its live layer, the kept-read route seam and
  // the answer it keeps.
  'src/application/ports/services/read-set-cache.ts',
  'src/infrastructure/server/cache/',
  'src/presentation/api/tables/kept-read.ts',
  'src/presentation/api/tables/handler-answer-text.ts',
  // The page data plan.
  'src/domain/models/app/pages/data-plan/',
  'src/application/use-cases/pages/run-page-data-plan.ts',
  'src/presentation/api/pages/page-data-plan-run.ts',
  // The read use-cases and the queries they compile.
  'src/application/use-cases/tables/',
  'src/infrastructure/database/table-queries/',
  // The query seam and the cost headers.
  'src/infrastructure/telemetry/db-query-counter.ts',
  'src/infrastructure/telemetry/db-query-trace.ts',
  'src/infrastructure/server/middleware/db-query-count-header.ts',
  'src/domain/models/process-env/telemetry/db-query-header.ts',
]

const triggered = (file: string, trigger: string): boolean =>
  trigger.endsWith('/') ? file.startsWith(trigger) : file === trigger

/** The changed files that touch a cost-criteria trigger. */
export const costCriteriaTriggersHit = (changed: readonly string[]): readonly string[] =>
  changed.filter((file) => COST_CRITERIA_TRIGGERS.some((trigger) => triggered(file, trigger)))

/** The command that runs every cost-counting spec file whole, `@spec` included. */
export const COST_CRITERIA_COMMAND =
  'bun test:e2e -- $(bun run scripts/drift/check-cost-criteria.ts --files)'

const listed = (paths: readonly string[]): string =>
  paths.slice(0, 3).join(', ') + (paths.length > 3 ? `, +${paths.length - 3} more` : '')

const WHO_RUNS =
  '(a solo agent before handing back; a lane names it in its report and the router runs it ' +
  'once on the integration branch)'

/**
 * The line `gates:lane` prints before `TOUCHED DOMAINS:`, or `undefined` when
 * the change touches no trigger and no cost-counting spec file.
 *
 * `changedCostSpecs` are the changed spec files that are cost criteria
 * themselves ({@link isCostCountingSpec}, judged by the caller on their
 * source). A lane that only adds or edits such a file touches no source
 * trigger, yet its file is proved only when run whole.
 */
export const costCriteriaNote = (
  changed: readonly string[],
  changedCostSpecs: readonly string[] = []
): string | undefined => {
  const hit = costCriteriaTriggersHit(changed)
  if (hit.length > 0)
    return (
      `COST CRITERIA: this change touches the read cost (${listed(hit)}); run the cost-counting ` +
      `spec files whole, @spec included ${WHO_RUNS}: ${COST_CRITERIA_COMMAND}`
    )
  if (changedCostSpecs.length === 0) return undefined
  return (
    `COST CRITERIA: this change edits cost-counting spec files (${listed(changedCostSpecs)}); ` +
    `run each of them whole, @spec included ${WHO_RUNS}: ` +
    `bun test:e2e -- ${changedCostSpecs.join(' ')}`
  )
}
