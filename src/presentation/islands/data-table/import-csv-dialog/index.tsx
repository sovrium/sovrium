/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useEffect, useRef } from 'react'
import { DialogFooter } from './dialog-footer'
import { DuplicateStep } from './duplicate-step'
import { fieldLabel, fieldsTheFileMustFill, takesSeveralColumns } from './field-reading'
import { askColumns, startingMappings } from './file-columns'
import { noteWords } from './import-notes'
import { ImportProgress } from './import-progress'
import { ImportResultView } from './import-result'
import { useImportWords } from './import-words'
import { MappingStep } from './mapping-step'
import { ModalDialog } from './modal-dialog'
import { PreviewStep } from './preview-step'
import { buildRecordsFromCsv, REVIEW_COLUMN } from './read-import-rows'
import { UploadStep } from './upload-step'
import { runImport } from './use-import'
import { useImportCheck, type ShownCheck } from './use-import-check'
import { useImportCsvDialogState } from './use-state'
import { WizardSteps } from './wizard-steps'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'
import type { ColumnMapping, ImportResult, ImportWizardStep } from './types'

interface ImportCsvDialogProps {
  /** Closed while an import runs, the dialog is drawn no more and the import goes on. */
  readonly open: boolean
  readonly onClose: () => void
  /** Whether rows are being written, which outlives the closing of the dialog. */
  readonly isImporting: boolean
  readonly setIsImporting: (isImporting: boolean) => void
  readonly tableFields?: readonly string[]
  readonly tableName: string
  readonly fieldMeta?: FieldMetaMap
  /** Called once the rows were written, with what the import created. */
  readonly onImported?: (result: ImportResult) => void
}

/** The step Back leads to. A file is chosen again from its preview. */
const BEFORE: Readonly<Record<ImportWizardStep, ImportWizardStep>> = {
  upload: 'upload',
  preview: 'upload',
  mapping: 'preview',
  'duplicate-handling': 'mapping',
}

/** The answers to a file with no row to import: the server is not asked about it. */
const NOT_ASKED: ShownCheck = []
const NO_REASONS: readonly string[] = []

/**
 * Compute the list of required fields that the user has not yet mapped to a
 * CSV column. The mapping step displays a warning row per entry.
 */
function getUnmappedRequiredFields(
  step: string,
  fieldMeta: FieldMetaMap | undefined,
  editableMappings: readonly ColumnMapping[]
): readonly string[] {
  if (step !== 'mapping' || !fieldMeta) return []
  const mappedFieldSet = new Set(
    editableMappings.flatMap((m) => (m.tableField !== undefined ? [m.tableField] : []))
  )
  return fieldsTheFileMustFill(fieldMeta).filter((name) => !mappedFieldSet.has(name))
}

export function ImportCsvDialog({
  open,
  onClose,
  isImporting,
  setIsImporting,
  tableFields,
  tableName,
  fieldMeta: declaredMeta,
  onImported,
}: ImportCsvDialogProps) {
  const state = useImportCsvDialogState(declaredMeta)
  const asking = useRef<AbortController>(undefined)
  const { shown, ask, stop } = useImportCheck()
  const t = useImportWords()
  const { step, preview, fieldMeta, editableMappings, importResult, readRows } = state
  const { duplicateStrategy } = state
  const dialog = useRef<HTMLDialogElement>(null)
  const reviewColumn = t(...REVIEW_COLUMN)
  const filledFields = (tableFields ?? []).filter((field) =>
    editableMappings.some(({ tableField }) => tableField === field)
  )
  // A field the reader chose and then took its column from recognises nothing.
  const uniqueField = filledFields.find((field) => field === state.uniqueField)

  // The check step asks the server what the import would do, and asks again
  // whenever the reader chooses otherwise; leaving the step stops it.
  const checks = open && step === 'duplicate-handling' && !isImporting && !importResult
  useEffect(() => {
    if (!checks || readRows === undefined || readRows.rows.length === 0) return
    void ask({ tableName, rows: readRows.rows, strategy: duplicateStrategy, uniqueField })
  }, [checks, readRows, tableName, duplicateStrategy, uniqueField, ask])

  const onBack = useCallback(() => {
    stop()
    asking.current?.abort()
    state.setStep(BEFORE[step])
  }, [state, step, stop])

  const onPreviewNext = useCallback(() => {
    void (async () => {
      // The fields given to the columns of this file stand: only another file starts them again.
      if (editableMappings.length === 0) {
        const headers = preview?.headers ?? []
        asking.current?.abort()
        const asked = new AbortController()
        asking.current = asked
        const answer = await askColumns(tableName, headers, asked.signal)
        // She pressed Next again, or went back to choose another file.
        if (asked.signal.aborted) return
        state.setEditableMappings(
          startingMappings(headers, answer, tableFields ?? [], reviewColumn)
        )
        state.setOptionWords(answer?.options ?? [])
      }
      state.setStep('mapping')
    })()
  }, [state, editableMappings, preview, tableName, tableFields, reviewColumn])

  const readFile = useCallback(() => {
    if (preview === undefined) return undefined
    return buildRecordsFromCsv({
      rows: preview.rows,
      editableMappings,
      fieldMeta,
      valueMappings: state.valueMappings,
      requiredWords: (field) =>
        t('csvImport.noteRequired', '{field}: required, but empty in the file', {
          field: fieldLabel(field, fieldMeta),
        }),
    })
  }, [state, preview, editableMappings, fieldMeta, t])

  const onMappingNext = useCallback(() => {
    state.setReadRows(readFile())
    state.setStep('duplicate-handling')
  }, [state, readFile])

  const onImport = useCallback(() => {
    void (async () => {
      const checked = step === 'duplicate-handling'
      const file = checked ? readRows : readFile()
      if (preview === undefined || file === undefined) return
      if (file.rows.length + file.errorRows.length === 0) return
      const chosen = { strategy: duplicateStrategy, uniqueField }
      const told = (note: Parameters<typeof noteWords>[0]) => noteWords(note, t, fieldMeta)
      state.setDone(0)
      setIsImporting(true)
      try {
        const result = await runImport({
          ...{ tableName, ...file, ...chosen },
          checks: checked ? ask({ tableName, rows: file.rows, ...chosen }) : undefined,
          busyReason: t(
            'csvImport.busyRow',
            'Not imported: the server was busy. Import this row again later.'
          ),
          noteWords: told,
          refusalWords: {
            invalid: (field, value) => told({ reason: 'invalid', field, value }),
            clash: told({ reason: 'taken' }),
            unplaced: t(
              'csvImport.noteUnplaced',
              'This row cannot be added. One of its values may already be used.'
            ),
          },
          ...{ file: preview, reviewColumn },
          onDone: (count) => state.setDone((before) => before + count),
        })
        state.setImportResult(result)
        onImported?.(result)
      } finally {
        setIsImporting(false)
      }
    })()
  }, [
    state,
    step,
    preview,
    readRows,
    readFile,
    reviewColumn,
    setIsImporting,
    duplicateStrategy,
    uniqueField,
    tableName,
    fieldMeta,
    onImported,
    ask,
    t,
  ])

  if (!open) return undefined

  const unmappedRequiredFields = getUnmappedRequiredFields(step, fieldMeta, editableMappings)

  return (
    <ModalDialog
      dialogRef={dialog}
      title={t('csvImport.title', 'Import CSV')}
      heading={<WizardSteps step={step} />}
      shows={`${step} ${isImporting} ${importResult !== undefined}`}
      onClose={onClose}
      onDropFile={(file) => {
        if (step === 'upload') state.readFile(file)
      }}
      footer={
        <DialogFooter
          step={step}
          preview={preview}
          importResult={importResult}
          isImporting={isImporting}
          onClose={() => dialog.current?.close()}
          onBack={onBack}
          onUploadNext={() => state.setStep('preview')}
          onPreviewNext={onPreviewNext}
          onMappingNext={onMappingNext}
          onImport={onImport}
        />
      }
    >
      {step === 'upload' && (
        <UploadStep
          noDataError={state.noDataError}
          preview={preview}
          fileName={state.fileName}
          onFile={state.readFile}
        />
      )}
      {step === 'preview' && preview && (
        <PreviewStep
          preview={preview}
          fileName={state.fileName}
        />
      )}
      {step === 'mapping' && (
        <MappingStep
          editableMappings={editableMappings}
          preview={preview}
          tableFields={tableFields}
          fieldMeta={fieldMeta}
          valueMappings={state.valueMappings}
          onValueMappingChange={state.updateValueMapping}
          hoveredColumnIndex={state.hoveredColumnIndex}
          unmappedRequiredFields={unmappedRequiredFields}
          onMouseEnter={state.onMouseEnter}
          onMouseLeave={state.onMouseLeave}
          onMappingChange={(index, field) =>
            state.updateMapping(index, field, takesSeveralColumns(fieldMeta?.[field ?? '']))
          }
        />
      )}
      {/* What the import would do, until it does it: "nothing is saved yet" is then no longer true. */}
      {step === 'duplicate-handling' && !isImporting && !importResult && (
        <DuplicateStep
          duplicateStrategy={duplicateStrategy}
          setDuplicateStrategy={state.setDuplicateStrategy}
          uniqueField={uniqueField}
          setUniqueField={state.setUniqueField}
          filledFields={filledFields}
          fieldMeta={fieldMeta}
          refused={readRows?.errorRows.map(({ reason }) => reason) ?? NO_REASONS}
          check={readRows === undefined || readRows.rows.length === 0 ? NOT_ASKED : shown}
        />
      )}
      {isImporting && (
        <ImportProgress
          done={state.done}
          total={preview?.rows.length ?? 0}
        />
      )}
      {importResult && (
        <ImportResultView
          result={importResult}
          fieldMeta={fieldMeta}
        />
      )}
    </ModalDialog>
  )
}
