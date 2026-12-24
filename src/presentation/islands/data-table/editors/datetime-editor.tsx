/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useState } from 'react'
import {
  fromLocalInputValue,
  LOCAL_ZONE,
  toLocalInputValue,
} from '@/domain/kernel/time/zoned-datetime'
import { computeTableAddRowInputClasses } from '@/presentation/design/table-default-classes'
import { resolvePageLocale } from '../../runtime/page-locale'
import { resolvePageTimezone } from '../../runtime/page-timezone'
import { useGridString } from '../island/grid-strings'
import { editMetaOf, type CellEditorProps } from './editor-contract'
import { EditorPopover } from './editor-popover'
import type { ReactElement } from 'react'

/**
 * The `datetime` cell editor.
 *
 * `datetime` was the worst of the eight fall-throughs: its sibling `date` got a
 * real picker while it got a plain text box, so the one type that most needs a
 * picker was the one that silently accepted prose and wrote it into a
 * `TIMESTAMPTZ`.
 *
 * The control DISPLAYS the instant resolved into the field's declared zone and
 * STORES an ISO-8601 instant. The zone comes from `timeZone` (capital Z) —
 * the same spelling `display-formatter-service.ts` reads — so the editor and the
 * read-only cell beside it agree by construction rather than by coincidence.
 * `DateTimeFieldSchema` also declares a lowercase `timezone` with no reader
 * anywhere; it is inert, and it is deliberately not forwarded to the browser so
 * that configuring it cannot look like it works.
 *
 * A column that names no zone, or names `local`, reads and writes on the
 * operator zone the page was served with (`<html data-timezone>`, from
 * `SOVRIUM_TIMEZONE`), as the cell beside it prints and as an edit form reads
 * it: never on the reader's browser clock, which would store another instant
 * for the same typed time.
 *
 * The zone arithmetic lives in `kernel/time/zoned-datetime`, shared with the form's
 * `datetime` control so the two surfaces agree on which instant a reading means.
 */

export function DateTimeEditor(props: CellEditorProps): ReactElement {
  const { value, commit, cancel, tabNext, fieldMeta, fieldName } = props
  const declared = editMetaOf(fieldMeta).timeZone
  const zone =
    (declared === LOCAL_ZONE ? undefined : declared) ?? resolvePageTimezone() ?? LOCAL_ZONE
  const [local, setLocal] = useState(() => toLocalInputValue(value, zone))

  // An empty or unreadable reading clears the cell.
  const instantOf = (): string | null => fromLocalInputValue(local, zone) ?? null
  const commitLocal = (): void => commit(instantOf())

  return (
    <EditorPopover
      label={useGridString('datatable.editField', 'Edit {field}', {
        field: fieldName ?? 'date and time',
      })}
      cancel={cancel}
      tabValue={instantOf}
      {...(tabNext && { tabNext })}
    >
      <input
        type="datetime-local"
        name={fieldName}
        // The picker's month names follow the page, where the browser honours it.
        lang={resolvePageLocale()}
        value={local}
        onChange={(e) => setLocal(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return
          e.preventDefault()
          commitLocal()
        }}
        className={computeTableAddRowInputClasses()}
      />
    </EditorPopover>
  )
}
