/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useMemo, useState } from 'react'
import { decodeCsvBytes } from '@/domain/kernel/format/csv-bytes'
import { withOptionWords } from './file-columns'
import { parseCsvPreview } from './read-csv'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'
import type {
  ColumnMapping,
  CsvPreview,
  DuplicateStrategy,
  ImportResult,
  ImportRow,
  ImportWizardStep,
  ReportedRow,
  ValueMappings,
} from './types'
import type { ImportColumnsResponse } from '@/domain/models/api/tables/record-import'

interface FileReadCallbacks {
  readonly onParsed: (preview: CsvPreview) => void
  readonly onEmpty: () => void
}

/**
 * Read a CSV file, in the encoding its bytes are in, and dispatch to the
 * appropriate callback based on whether the parsed result has any data rows.
 * A file the browser cannot read has none.
 */
async function readCsvFile(file: File, callbacks: FileReadCallbacks): Promise<void> {
  const bytes = await file.arrayBuffer().catch(() => new ArrayBuffer(0))
  const parsed = parseCsvPreview(decodeCsvBytes(new Uint8Array(bytes)))
  if (parsed.rows.length === 0) {
    callbacks.onEmpty()
  } else {
    callbacks.onParsed(parsed)
  }
}

/** The rows of the file as its columns are mapped, and the ones it cannot import. */
export interface ReadRows {
  readonly rows: readonly ImportRow[]
  readonly errorRows: readonly ReportedRow[]
}

/**
 * Local state machine for the import wizard.
 *
 * Owns: the file as it is read + its name, current step, editable column mappings,
 * the fields with the words the app gives their options for this file,
 * and the option each foreign choice value goes to, the rows a running import is done with, import result, duplicate strategy + unique-field choice,
 * and the hovered-column index used to position the sample-values tooltip. Going
 * back a step changes none of them; only another file starts the choices again.
 *
 * Returned as a flat bag so the dialog can pass individual fields directly
 * to the per-step components without prop drilling through a single context.
 */
export function useImportCsvDialogState(declaredMeta: FieldMetaMap | undefined) {
  const [preview, setPreview] = useState<CsvPreview | undefined>(undefined)
  const [fileName, setFileName] = useState<string | undefined>(undefined)
  const [valueMappings, setValueMappings] = useState<ValueMappings>({})
  const [noDataError, setNoDataError] = useState(false)
  const [step, setStep] = useState<ImportWizardStep>('upload')
  const [editableMappings, setEditableMappings] = useState<readonly ColumnMapping[]>([])
  const [optionWords, setOptionWords] = useState<ImportColumnsResponse['options']>([])
  const fieldMeta = useMemo(
    () => withOptionWords(declaredMeta, optionWords),
    [declaredMeta, optionWords]
  )
  const [readRows, setReadRows] = useState<ReadRows | undefined>(undefined)
  const [done, setDone] = useState(0)
  const [importResult, setImportResult] = useState<ImportResult | undefined>(undefined)
  const [duplicateStrategy, setDuplicateStrategy] = useState<DuplicateStrategy>('skip')
  const [uniqueField, setUniqueField] = useState<string | undefined>(undefined)
  const [hoveredColumnIndex, setHoveredColumnIndex] = useState<number | undefined>(undefined)

  const updateMapping = useCallback(
    (index: number, tableField: string | undefined, takesSeveral: boolean) => {
      setEditableMappings((prev) =>
        prev.map((mapping, i) => {
          const { csvColumn } = mapping
          if (i === index) return { csvColumn, tableField }
          // A field that takes one column takes the last one given.
          return takesSeveral || mapping.tableField !== tableField
            ? mapping
            : { csvColumn, tableField: undefined }
        })
      )
      setValueMappings((prev) => ({ ...prev, [index]: {} }))
    },
    []
  )

  const updateValueMapping = useCallback((column: number, value: string, option: string) => {
    setValueMappings((prev) => ({ ...prev, [column]: { ...prev[column], [value]: option } }))
  }, [])

  const readFile = useCallback((file: File | undefined) => {
    if (!file) return
    void readCsvFile(file, {
      onParsed: (parsed) => {
        setPreview(parsed)
        setFileName(file.name)
        setEditableMappings([])
        setValueMappings({})
        setDuplicateStrategy('skip')
        setUniqueField(undefined)
        setNoDataError(false)
        setStep('preview')
      },
      onEmpty: () => {
        setNoDataError(true)
        setPreview(undefined)
      },
    })
  }, [])

  const onMouseEnter = useCallback((index: number) => setHoveredColumnIndex(index), [])
  const onMouseLeave = useCallback(() => setHoveredColumnIndex(undefined), [])

  return {
    preview,
    fileName,
    valueMappings,
    updateValueMapping,
    noDataError,
    step,
    setStep,
    editableMappings,
    setEditableMappings,
    fieldMeta,
    setOptionWords,
    readRows,
    setReadRows,
    done,
    setDone,
    importResult,
    setImportResult,
    duplicateStrategy,
    setDuplicateStrategy,
    uniqueField,
    setUniqueField,
    hoveredColumnIndex,
    updateMapping,
    readFile,
    onMouseEnter,
    onMouseLeave,
  }
}
