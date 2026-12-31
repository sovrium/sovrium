/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazy, Suspense, useCallback, useState } from 'react'
import { dispatch } from '../../runtime/event-bus'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'
import type { ImportResult } from './types'

const ImportDialog = lazy(() => import('./import-dialog'))

interface OpenImportIslandProps {
  /** The table the imported rows are written to. */
  readonly table: string
  /** The button's own words. */
  readonly label: string
  /** The author's button attributes: id, test id, classes, accessible name. */
  readonly buttonProps?: Record<string, unknown>
  /** The dialog's words in the page language (`csvImport.*`), where they differ from English. */
  readonly uiStrings?: Readonly<Record<string, string>>
  /** The fields a CSV column may be mapped onto. */
  readonly tableFields?: readonly string[]
  readonly fieldMeta?: FieldMetaMap
}

/** An English page's words: none, so every step keeps its English. */
const NO_WORDS: Readonly<Record<string, string>> = {}

/**
 * A button that opens the CSV import dialog for one table — the `openImport`
 * action. The server drew it only for a reader the table lets create records.
 *
 * The import is a write of the page: once the rows are written, every element
 * reading the table reads again from the write's own answer, and the imported
 * rows appear without a reload. It is also announced on the channel a record
 * form's create announces itself on, for what listens there only; the write
 * runtime does not apply it twice.
 *
 * The dialog is loaded when the button is first pressed, and stays mounted
 * from then on.
 */
export default function OpenImportIsland({
  table,
  label,
  buttonProps,
  tableFields,
  fieldMeta,
  uiStrings = NO_WORDS,
}: OpenImportIslandProps) {
  const [open, setOpen] = useState(false)
  const [opened, setOpened] = useState(false)
  const openDialog = useCallback(() => {
    setOpened(true)
    setOpen(true)
  }, [])
  const onImported = useCallback(
    (result: ImportResult) => {
      if (result.created + result.updated + result.outcomes.completed > 0) {
        dispatch('sovrium:crud-success', { table, operation: 'create', close: false })
      }
    },
    [table]
  )
  return (
    <>
      <button
        type="button"
        {...buttonProps}
        // Hidden from assistive technology while its modal dialog is open: the
        // dialog's own Import is then the only one a reader can reach.
        aria-hidden={open || undefined}
        aria-haspopup="dialog"
        onClick={openDialog}
      >
        {label}
      </button>
      {opened && (
        <Suspense fallback={undefined}>
          <ImportDialog
            words={uiStrings}
            open={open}
            onClose={() => setOpen(false)}
            tableName={table}
            {...(tableFields !== undefined && { tableFields })}
            {...(fieldMeta !== undefined && { fieldMeta })}
            onImported={onImported}
          />
        </Suspense>
      )}
    </>
  )
}
