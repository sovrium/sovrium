/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import --ci`: one JSON event per line on standard output, in the
 * shape `sovrium deploy --ci` prints, so the desktop app follows an import the
 * way it follows a deploy. The report a person reads goes to standard error.
 *
 * `started` first, then a `table` event for each table as its records land,
 * then `done` with the records landed in all. A run that stops prints one
 * `error` event and nothing else on standard output.
 */

import { CliExit, CliRefusal } from '@/cli/runtime/run-command'
import { printLine } from '@/infrastructure/logging/cli-output'

/** One progress event of `import --ci`. */
export type ImportEvent =
  | { readonly event: 'started'; readonly input: string }
  | { readonly event: 'table'; readonly table: string; readonly records: number }
  | { readonly event: 'done'; readonly records: number }
  | { readonly event: 'error'; readonly code: string; readonly message: string }

/** Print one event as one JSON line on standard output. */
export const printImportEvent = (event: ImportEvent): void => printLine(JSON.stringify(event))

/** Under `--ci`, the `started` event, once the input was read. */
export const announceStarted = (request: {
  readonly ci?: boolean | undefined
  readonly input: string
}): void => {
  if (request.ci === true) printImportEvent({ event: 'started', input: request.input })
}

/** The `error` event a stopped run ends with: the refusal's first line, or the failure's message. */
export const importErrorEvent = (stop: unknown): ImportEvent => {
  if (stop instanceof CliExit) {
    const message =
      (stop.stderr ?? '')
        .trim()
        .replace(/^Error:\s*/, '')
        .split('\n')[0] ?? ''
    return { event: 'error', code: 'refused', message: message || 'The import stopped.' }
  }
  if (stop instanceof CliRefusal) {
    return {
      event: 'error',
      code: stop.code ?? 'refused',
      message: `${stop.headline} ${stop.guidance}`,
    }
  }
  return {
    event: 'error',
    code: 'failed',
    message: stop instanceof Error ? stop.message : 'The import stopped.',
  }
}

/** One table's records as the report counts them: those it inserted, updated or already held. */
interface LandedTable {
  readonly table: string
  readonly inserted: number
  readonly updated: number
  readonly unchanged: number
}

/**
 * The events of a finished run, after `started`: a `table` event for each
 * table whose records landed, then `done` with the records landed in all.
 */
export const landedEvents = (
  applied: readonly LandedTable[] | undefined
): readonly ImportEvent[] => {
  const tables = (applied ?? []).map((table) => ({
    event: 'table' as const,
    table: table.table,
    records: table.inserted + table.updated + table.unchanged,
  }))
  return [
    ...tables,
    { event: 'done', records: tables.reduce((sum, table) => sum + table.records, 0) },
  ]
}
