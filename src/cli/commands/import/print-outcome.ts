/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolve } from 'node:path'
import { writeStdout } from '@/cli/commands/document-output'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { landedEvents, printImportEvent } from './ci-events'
import { renderImportReport, type MatchTelling } from './report-text'
import type { ConvertRequest } from './request'
import type { ImportReport } from '@/domain/models/import/import-report'

/**
 * Print a finished run: the report on standard output (one JSON document
 * under `--json`) and in `--report`'s file; under `--ci`, the report on
 * standard error and the landed tables as events on standard output.
 */
export const printOutcome = async (
  request: ConvertRequest,
  report: ImportReport,
  match: MatchTelling | undefined
): Promise<void> => {
  const json = `${JSON.stringify(report, undefined, 2)}\n`
  if (request.report !== undefined) await Bun.write(resolve(process.cwd(), request.report), json)
  if (request.ci === true) {
    printStderr(renderImportReport(report, request.into, match))
    landedEvents(report.written?.applied).forEach(printImportEvent)
    return
  }
  await writeStdout(request.json ? json : renderImportReport(report, request.into, match))
}
