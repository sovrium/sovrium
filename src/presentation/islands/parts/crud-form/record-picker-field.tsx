/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useId } from 'react'
import { type FieldDef } from './field-def'
import { FieldErrorLine } from './field-error-line'
import {
  FieldShell,
  LinkCount,
  LinkedChips,
  PickerControl,
  ReadOnlyPicker,
} from './record-picker-chrome'
import { useRecordPicker } from './use-record-picker'
import type { PickerWords } from '../../runtime/picker-contract'
import type { ReactElement } from 'react'

/**
 * The FORM's control for a `relationship` column.
 *
 * This is deliberately NOT the grid's `FetchingPicker`. That component is a
 * cell EDITOR: it lives in a popover, commits through the grid's write queue,
 * and carries Tab-to-next-cell and Escape-to-revert semantics that a form field
 * has no use for. What the two genuinely share — the candidate query, the
 * listbox, the search state — they share as modules (`record-candidates`,
 * `OptionListbox`, `useCandidateSearch`) rather than by one pretending to be
 * the other.
 *
 * Inline CREATE is the grid's too (`useRelatedCreate`), offered only where the
 * server says this reader may add the related record (`createsRelated`).
 */

interface RecordPickerFieldProps {
  readonly field: FieldDef
  readonly value: string
  readonly onChange: (name: string, value: string) => void
  readonly invalid?: boolean
  /** The pickers' words in the page language (`picker.*`). */
  readonly words?: PickerWords
  /** The form's values as typed so far, which a link's `selection` may read. */
  readonly values?: Readonly<Record<string, string>>
}

/** Why the related table refused the record typed, in its own words; nothing without a refusal. */
const CreateRefusal = (props: Parameters<typeof FieldErrorLine>[0]): ReactElement | undefined =>
  props.message === undefined ? undefined : <FieldErrorLine {...props} />

export function RecordPickerField({
  field,
  value,
  onChange,
  invalid,
  words,
  values,
}: RecordPickerFieldProps): ReactElement {
  const inputId = useId()
  const picker = useRecordPicker({ field, value, onChange, words, ...(values && { values }) })
  const { linkedIds, labelOfId } = picker
  const allowMultiple = field.allowMultiple === true
  const refusalId = `${inputId}-create-refusal`

  if (field.readOnly === true || field.disabled === true) {
    return (
      <ReadOnlyPicker
        field={field}
        inputId={inputId}
        display={linkedIds.map(labelOfId).join(', ')}
      />
    )
  }

  return (
    <FieldShell
      field={field}
      inputId={inputId}
    >
      {allowMultiple && linkedIds.length > 0 && (
        <LinkedChips
          ids={linkedIds}
          {...{ labelOfId, words }}
          onRemove={picker.remove}
        />
      )}
      <PickerControl
        field={field}
        inputId={inputId}
        picker={picker}
        allowMultiple={allowMultiple}
        {...(invalid !== undefined && { invalid })}
        {...(picker.createError !== undefined && { invalid: true, errorId: refusalId })}
        words={words}
      />
      <CreateRefusal
        id={refusalId}
        field={field.name}
        message={picker.createError}
      />
      {field.maxLinked !== undefined && (
        <LinkCount
          linked={linkedIds.length}
          maxLinked={field.maxLinked}
          words={words}
        />
      )}
    </FieldShell>
  )
}
