/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  computeButtonDefaultClasses,
  buttonSlotAttributes,
} from '@/presentation/design/button-default-classes'
import { computeTableDropZoneClasses } from '@/presentation/design/table-overlay-default-classes'
import { useImportWords } from './import-words'
import { FileLine } from './preview-step'
import type { CsvPreview } from './types'

interface UploadStepProps {
  readonly noDataError: boolean
  /** The file already chosen, when the reader came back to choose another. */
  readonly preview: CsvPreview | undefined
  readonly fileName: string | undefined
  readonly onFile: (file: File | undefined) => void
}

export function UploadStep({ noDataError, preview, fileName, onFile }: UploadStepProps) {
  const t = useImportWords()
  return (
    <div className="space-y-3">
      {noDataError && (
        <p
          role="alert"
          className="text-destructive text-sm"
        >
          {t(
            'csvImport.noRows',
            'No data rows found. The first line names the columns, and each line under it is a record.'
          )}
        </p>
      )}
      {preview && (
        <FileLine
          preview={preview}
          fileName={fileName}
        />
      )}
      <div className={computeTableDropZoneClasses()}>
        <p className="text-foreground font-medium">
          {t('csvImport.drop', 'Drag and drop a CSV file here')}
        </p>
        <p>
          {t(
            'csvImport.dropHint',
            'Your spreadsheet, or the tool you are leaving, can save your list as CSV.'
          )}
        </p>
        <label className="has-focus-visible:ring-ring/50 cursor-pointer rounded-md has-focus-visible:ring-3">
          <input
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(event) => onFile(event.target.files?.[0])}
          />
          <span
            {...buttonSlotAttributes('sm')}
            className={computeButtonDefaultClasses({ variant: 'secondary', size: 'sm' })}
          >
            {t('csvImport.browse', 'Browse file')}
          </span>
        </label>
      </div>
    </div>
  )
}
