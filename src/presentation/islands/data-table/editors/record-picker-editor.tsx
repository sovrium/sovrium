/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useCallback } from 'react'
import {
  createRelatedRecord,
  fetchCandidatePage,
  selectionScope,
} from '../../parts/record-candidates'
import { PICKER_WORDS } from '../../runtime/picker-contract'
import { useGridString } from '../island/grid-strings'
import { editMetaOf, type CellEditorProps } from './editor-contract'
import { FetchingPicker } from './fetching-picker'
import type { CandidateScope } from '../../parts/record-candidates'
import type { CandidatePage } from '../../parts/use-candidate-search'
import type { ReactElement } from 'react'

/**
 * The `relationship` cell editor.
 *
 * Searches the related table on the field's declared `displayField` — the one
 * property that names a human-readable column on the other side. It was
 * declared with zero readers repo-wide until this editor; a picker without it
 * can only offer primary keys, which is what the operator was being asked to
 * type before.
 *
 * Searching "every readable text column" was refused: it makes the query shape
 * depend on the related table's width, and a match on a column the caller
 * cannot read would leak that column's contents through the result set. One
 * declared column is predictable and auditable. When `displayField` is absent
 * the picker offers ids and says so, rather than guessing a column.
 *
 * The candidate query, the row→candidate mapping and the inline create all live
 * in `shared/record-candidates.ts` rather than here, because the FORM renders a
 * picker for the same column and the two had drifted to the point where only
 * one of them was a picker at all.
 *
 * A link with a `selection` reads its candidates as the form's picker does
 * (`selectionScope`): the records the server says it offers, its `$record`
 * fields read on the row being edited. The write judges the pick again.
 *
 * `many-to-many` is out of scope by construction: it creates a junction table
 * rather than a column, so there is nothing on this record to write.
 */

/**
 * The picker's own copy, derived from what the field declares, in the page
 * language (`datatable.picker.*`). The linked table keeps the name its author
 * configured: that name is what tells the reader which records she chooses
 * among, so only the words around it are translated.
 *
 * Pulled out of the component so its branches count against a helper rather
 * than against the render, which is what `complexity` is protecting.
 */
function usePickerLabels(args: {
  readonly relatedTable: string | undefined
  readonly displayField: string | undefined
  readonly fieldName: string | undefined
  readonly scopeKey: string
}) {
  const { relatedTable, displayField, fieldName } = args
  const searchLabel = useGridString('datatable.picker.search', 'Search {table}', {
    table: relatedTable ?? 'records',
  })
  const searchPlaceholder = useGridString('datatable.picker.searchBy', 'Search by {field}', {
    field: displayField || 'id',
  })
  const linkedRecords = useGridString('datatable.picker.linkedRecords', 'Linked records')
  return {
    sourceKey: `${relatedTable ?? ''}:${displayField ?? ''}:${args.scopeKey}`,
    searchLabel,
    searchPlaceholder,
    listLabel: fieldName ?? linkedRecords,
  }
}

/**
 * The cell's candidate read: the related table, or the records the link's
 * `selection` offers, read on the row being edited. The scope travels by
 * value: a fresh object each render.
 */
function useSelectionCandidates(props: CellEditorProps) {
  const { relatedTable, displayField, selection } = editMetaOf(props.fieldMeta)
  const scopeKey = JSON.stringify(selectionScope(selection, {}, props.recordId))
  const fetchCandidates = useCallback(
    async (term: string, page: number, signal: AbortSignal): Promise<CandidatePage> => {
      const scope = JSON.parse(scopeKey) as CandidateScope
      return relatedTable
        ? fetchCandidatePage({ relatedTable, displayField, term, page, signal, scope })
        : { candidates: [], hasMore: false }
    },
    [relatedTable, displayField, scopeKey]
  )
  return { fetchCandidates, scopeKey }
}

export function RecordPickerEditor(props: CellEditorProps): ReactElement {
  const { relatedTable, displayField, allowMultiple, allowCreate, maxLinked, canCreateRelated } =
    editMetaOf(props.fieldMeta)
  const { fetchCandidates, scopeKey } = useSelectionCandidates(props)

  const createFromTerm = useCallback(
    async (term: string) =>
      relatedTable
        ? createRelatedRecord({ relatedTable, displayField, term })
        : ({ ok: false, message: 'This field declares no related table' } as const),
    [relatedTable, displayField]
  )

  // BOTH halves must hold. `allowCreate` is what the AUTHOR declared;
  // `canCreateRelated` is what this CALLER may do, resolved server-side where
  // the session role is known. `undefined` on the second means auth is not
  // configured, which is the full-access model — the same absent-value default
  // the grid toolbar's own create gate uses.
  const offersCreate =
    allowCreate === true && canCreateRelated !== false && relatedTable !== undefined

  const unconfigured = useGridString('picker.unconfigured', PICKER_WORDS['picker.unconfigured'])
  const labels = usePickerLabels({
    relatedTable,
    displayField,
    fieldName: props.fieldName,
    scopeKey,
  })
  const optional = {
    ...(offersCreate && { createFromTerm }),
    ...(maxLinked !== undefined && { maxLinked }),
    ...(relatedTable === undefined && {
      unconfiguredLabel: unconfigured,
    }),
  }

  return (
    <FetchingPicker
      {...props}
      fetchCandidates={fetchCandidates}
      allowMultiple={allowMultiple === true}
      emptyLabel={useGridString(
        'picker.noMatchingRecords',
        PICKER_WORDS['picker.noMatchingRecords']
      )}
      failedLabel={useGridString('picker.loadFailed', PICKER_WORDS['picker.loadFailed'])}
      {...labels}
      {...optional}
    />
  )
}
