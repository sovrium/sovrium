/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Figures of the whole process, read by the metrics exposition before each
 * scrape (`telemetry/runtime-metrics.ts`): how many statements are still
 * running although their request was abandoned, and how many statements were
 * stopped for time since the process started.
 */
const figures = { abandonedRunning: 0, timeouts: 0 }

/** The statement figures of the process (see `figures`). */
export const statementFigures = (): {
  readonly abandonedRunning: number
  readonly timeouts: number
} => ({ ...figures })

/**
 * What moves the figures (`statement-abandonment.ts`, and a read on a SQLite
 * reader, `drizzle/sqlite-reader-routing.ts`): one more running for nobody, one
 * fewer once it has returned, one more stopped for time.
 */
export const statementFigureMoves = {
  abandonedStarted: (): void => {
    figures.abandonedRunning += 1
  },
  abandonedEnded: (): void => {
    figures.abandonedRunning -= 1
  },
  timedOut: (): void => {
    figures.timeouts += 1
  },
} as const
