/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the report says of the sheets an import left in the file: one table is
 * made of the first sheet, and each other sheet that holds something is named.
 */

import { terminalText } from '@/domain/kernel/sanitize/terminal-text'
import type { ImportReport } from './import-report'

/** The most sheets named one by one, a year of weeks included; the rest are counted in one line. */
const MAX_NAMED_SHEETS = 60

/** The most characters of a sheet's name a note quotes. */
const MAX_NAME_LENGTH = 64

/**
 * One note per sheet left out, in file order. A name is the file's own text: it
 * is cut, and what a terminal would act on is written as a visible escape.
 */
export const otherSheetNotes = (sheets: readonly string[]): ImportReport['unmapped'] => {
  const noted = { domain: 'tables', kind: 'other' } as const
  const rest = sheets.length - MAX_NAMED_SHEETS
  return [
    ...sheets.slice(0, MAX_NAMED_SHEETS).map((sheet) => {
      const name = terminalText(sheet, MAX_NAME_LENGTH)
      return {
        ...noted,
        source: name,
        reason: `The sheet "${name}" was not imported: only the first sheet of a file is. Save it as a file of its own, then import that file.`,
      }
    }),
    ...(rest > 0
      ? [
          {
            ...noted,
            source: 'Other sheets',
            reason: `Sheets not named here that were not imported either: ${String(rest)}. Save each one as a file of its own, then import that file.`,
          },
        ]
      : []),
  ]
}
