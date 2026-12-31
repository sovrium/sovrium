/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  computeTableDialogBodyClasses,
  computeTablePreviewGridCellClasses,
} from '@/presentation/design/table-overlay-default-classes'
import { countedWords, useImportWords } from './import-words'
import type { CsvPreview } from './types'

interface PreviewStepProps {
  readonly preview: CsvPreview
  readonly fileName: string | undefined
}

/** How many of the file's rows the File step shows. */
const PREVIEW_ROWS = 10

/** The separator as the file line names it: a tab has no glyph of its own. */
const separatorName = (separator: CsvPreview['separator']): string =>
  separator === '\t' ? 'tab' : separator

/** The file line: the chosen file's name, how many rows it holds and the separator it was read with. */
export function FileLine({ preview, fileName }: PreviewStepProps) {
  const t = useImportWords()
  const facts = [
    ...(fileName === undefined ? [] : [fileName]),
    countedWords(t, 'csvImport.rowCount', ['{count} row', '{count} rows'], {
      count: preview.rows.length,
    }),
    t('csvImport.separator', 'separator {separator}', {
      separator: separatorName(preview.separator),
    }),
  ]
  return <p className={computeTableDialogBodyClasses()}>{facts.join(' · ')}</p>
}

/** The File step once a file is chosen: the file line over the file's first rows. */
export function PreviewStep({ preview, fileName }: PreviewStepProps) {
  return (
    <div className="space-y-2">
      <FileLine
        preview={preview}
        fileName={fileName}
      />
      <div className="overflow-x-auto">
        <table className="min-w-full border-collapse">
          <thead>
            <tr>
              {preview.headers.map((header, i) => (
                <th
                  key={i}
                  className={computeTablePreviewGridCellClasses({ kind: 'header' })}
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {preview.rows.slice(0, PREVIEW_ROWS).map((row, ri) => (
              <tr key={ri}>
                {row.map((cell, ci) => (
                  <td
                    key={ci}
                    className={`${computeTablePreviewGridCellClasses({ kind: 'data' })} whitespace-nowrap`}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
