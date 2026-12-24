/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback, useContext, useState } from 'react'
import { coercionWordsFrom } from '../../runtime/field-value-coercion'
import { GridStringsContext } from '../island/grid-strings'
import { batchCreatePastedRecords, buildRecords } from './paste-records'
import { usePasteInputState } from './use-paste-input-state'
import { usePasteToast } from './use-paste-toast'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'

interface UsePasteStateParams {
  /** Target table name for the batch create. */
  readonly tableName: string
  /** Table field names offered as column mapping targets. */
  readonly tableFields: readonly string[]
  /** Field metadata (types) used to drop type-mismatched cells on import. */
  readonly fieldMeta?: FieldMetaMap
}

/**
 * Owns the paste-preview dialog's reactive state: the input state (parsed
 * payload + mappings, via {@link usePasteInputState}), the in-flight flag, and
 * the post-import toast (via {@link usePasteToast}). The paste is a write of
 * the page, so every element reading the table, this grid included, shows the
 * new records from its answer; a refused paste is said by the write and shows
 * no toast here.
 *
 * Lives in a `.ts` module (no JSX) so `useCallback` here is exempt from the
 * island JSX lint rules. The handlers are stable so the dialog presenter does
 * not re-allocate them per render.
 */
export function usePasteState({ tableName, tableFields, fieldMeta }: UsePasteStateParams) {
  const input = usePasteInputState(tableFields)
  const toastState = usePasteToast({ tableName })
  const [isPasting, setIsPasting] = useState(false)
  const strings = useContext(GridStringsContext)

  const onPaste = useCallback(() => {
    void (async () => {
      if (!input.parsed) return
      const records = buildRecords(
        input.parsed,
        input.mappings,
        fieldMeta,
        coercionWordsFrom(strings)
      )
      setIsPasting(true)
      try {
        const result = await batchCreatePastedRecords(tableName, records)
        input.close()
        if (result.created > 0) {
          toastState.show({ created: result.created, recordIds: result.recordIds })
        }
      } finally {
        setIsPasting(false)
      }
    })()
  }, [input, fieldMeta, tableName, toastState, strings])

  return {
    parsed: input.parsed,
    mappings: input.mappings,
    isPasting,
    toast: toastState.toast,
    isUndoing: toastState.isUndoing,
    openWith: input.openWith,
    close: input.close,
    onMappingChange: input.onMappingChange,
    onPaste,
    onUndo: toastState.onUndo,
    dismissToast: toastState.dismiss,
  }
}
