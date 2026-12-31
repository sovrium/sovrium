/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record sheet's control for a field holding several people (`user`,
 * `allowMultiple: true`): the people picker every people field opens
 * (`record-drawer-people-picker.tsx`), its button showing the people held by
 * name, built from the same parts the grid's cell editor is — the directory
 * read, the candidate search, the listbox and the pick toggle (`togglingIn`) —
 * so the two cannot disagree about who is offered or how a pick toggles.
 *
 * It holds the account ids as the JSON list every list entry holds
 * (`record-drawer-values.ts`), and each pick writes the list at once; the
 * picker stays open for the next person until Escape or a press outside.
 */

import { useContext, useMemo, useState } from 'react'
import { cn } from '@/presentation/design/class-merge'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import { RequiredMark } from '../parts/crud-form/field-label'
import { writeLinkedIds } from '../parts/crud-form/record-picker-value'
import { readsAsList } from '../runtime/cell-value-semantics'
import { togglingIn } from '../runtime/picker-contract'
import { useControlStateAttributes } from './record-drawer-control-state'
import { EntryHeading } from './record-drawer-form-parts'
import { heldNamesOf, LoadedRecordContext, namesOfPeople } from './record-drawer-held-names'
import { PeoplePicker } from './record-drawer-people-picker'
import { RefusalLine } from './record-drawer-refusal-line'
import { UserChip } from './record-drawer-value-marks'
import type { TypedFieldProps } from './record-drawer-typed-input'
import type { ReactElement } from 'react'

/** The button's surface: an input's, as tall as the people it shows. */
const TRIGGER_CLASS = cn(
  computeInputDefaultClasses(),
  'h-auto min-h-9 flex-wrap gap-1 text-left disabled:cursor-not-allowed disabled:opacity-60'
)

/** The sheet's people control — see the module note. */
export function PeopleField(props: TypedFieldProps): ReactElement {
  const { field, label, value, disabled, onChange, children } = props
  // The people picked meanwhile, named by the picker's answer: no directory read at mount.
  const [picked, setPicked] = useState<ReadonlyArray<{ value: string; label: string }>>([])
  const held = heldNamesOf(useContext(LoadedRecordContext), field.name)
  // A button takes no `required`: the label's mark and the refusal line say it.
  const { required: _required, ...state } = useControlStateAttributes(props)
  const ids = readsAsList(value)
  const names = namesOfPeople(ids, held, picked)
  const triggerAttributes = useMemo(
    () => ({ 'data-component-type': 'user-picker', ...state }),
    [state]
  )
  const pick = (id: string, name: string): void => {
    setPicked((was) => [...was.filter((p) => p.value !== id), { value: id, label: name }])
    onChange(field.name, writeLinkedIds(togglingIn(ids, id), true))
  }
  return (
    <div className="flex flex-col gap-1 text-sm">
      <EntryHeading>
        {label}
        <RequiredMark marked={field.requiredMark} />
      </EntryHeading>
      <PeoplePicker
        label={label}
        held={names.length}
        selected={ids}
        multiple
        nobodyName={field.nobodyName}
        disabled={disabled}
        onPick={pick}
        triggerClassName={TRIGGER_CLASS}
        triggerAttributes={triggerAttributes}
        shownClassName="flex flex-wrap gap-1"
        shown={names.map((name, index) => (
          <UserChip
            key={`${String(index)}-${name}`}
            name={name}
            separated={index < names.length - 1}
          />
        ))}
      />
      <RefusalLine
        name={field.name}
        error={props.error}
      />
      {children}
    </div>
  )
}
