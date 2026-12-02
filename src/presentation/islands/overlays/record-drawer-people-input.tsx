/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A record sheet's control for a field holding several people (`user`,
 * `allowMultiple: true`): the people it holds, by name, on a button that opens
 * the grid's people picker, built from the same parts the grid's cell editor
 * is — the directory read (`fetchUserDirectoryPage`), the candidate search, the
 * listbox and the pick toggle (`togglingIn`) — so the two cannot disagree about
 * who is offered or how a pick toggles. The parts are shared rather than the
 * grid's editor imported whole, which would split the sheet's own chunk graph
 * along the data table's.
 *
 * It holds the account ids as the JSON list every list entry holds
 * (`record-drawer-values.ts`), and each pick writes the list at once; Escape,
 * the button or a click outside closes the picker.
 */

import { useCallback, useContext, useEffect, useId, useRef, useState } from 'react'
import { cn } from '@/presentation/design/class-merge'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import { RequiredMark } from '../parts/crud-form/field-label'
import { writeLinkedIds } from '../parts/crud-form/record-picker-value'
import { OptionListbox } from '../parts/option-listbox'
import { useCandidateSearch } from '../parts/use-candidate-search'
import { fetchUserDirectoryPage, USER_DIRECTORY_SOURCE_KEY } from '../parts/user-directory'
import { readsAsList } from '../runtime/cell-value-semantics'
import { togglingIn } from '../runtime/picker-contract'
import { useAccountChoices } from './record-drawer-choices'
import { useControlStateAttributes } from './record-drawer-control-state'
import { heldNamesOf, LoadedRecordContext, namesOfPeople } from './record-drawer-held-names'
import { RefusalLine } from './record-drawer-refusal-line'
import { UserChip } from './record-drawer-value-marks'
import type { TypedFieldProps } from './record-drawer-typed-input'
import type { KeyboardEvent, ReactElement } from 'react'

/** The button's surface: an input's, as tall as the people it shows. */
const TRIGGER_CLASS = cn(
  computeInputDefaultClasses(),
  'h-auto min-h-9 flex-wrap gap-1 text-left disabled:cursor-not-allowed disabled:opacity-60'
)

/** Close the picker on a pointer press outside `ref`. */
function useCloseOnOutsidePress(
  ref: { readonly current: HTMLElement | null },
  open: boolean,
  close: () => void
): void {
  useEffect(() => {
    if (!open) return undefined
    const onPress = (event: PointerEvent): void => {
      if (!ref.current?.contains(event.target as Node)) close()
    }
    document.addEventListener('pointerdown', onPress)
    return () => document.removeEventListener('pointerdown', onPress)
  }, [ref, open, close])
}

/** The picker's surface: a popover under the button, above the fields that follow. */
const PANEL_CLASS =
  'bg-popover text-popover-foreground absolute top-full left-0 z-50 mt-1 flex w-full flex-col gap-1 overflow-hidden rounded-md border p-1 shadow-md'

/** The directory read, one page per search. */
const readDirectory = (term: string, _page: number, signal: AbortSignal) =>
  fetchUserDirectoryPage(term, signal)

/** The people picker: a search box over the account directory, and its listbox. */
function PeoplePicker(props: {
  readonly label: string
  readonly selected: readonly string[]
  readonly onToggle: (id: string) => void
  readonly close: () => void
}): ReactElement {
  const search = useCandidateSearch(readDirectory, USER_DIRECTORY_SOURCE_KEY)
  // Escape closes the picker, never the sheet around it.
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    props.close()
  }
  return (
    <div
      role="group"
      aria-label={props.label}
      className={PANEL_CLASS}
      onKeyDown={onKeyDown}
    >
      <input
        type="search"
        aria-label="Search people"
        placeholder="Search by name"
        // The picker opens on a click, to be searched at once.
        autoFocus
        value={search.term}
        onChange={(event) => search.setTerm(event.target.value)}
        className={computeInputDefaultClasses()}
      />
      <OptionListbox
        candidates={search.candidates}
        selected={props.selected}
        onToggle={props.onToggle}
        multiple
        ariaLabel={props.label}
        emptyLabel={search.failed ? 'Could not load the directory' : 'No matching people'}
      />
    </div>
  )
}

/** The button: the people held, by name, opening and closing the picker. */
function PeopleButton(props: {
  readonly labelId: string
  readonly names: readonly string[]
  readonly open: boolean
  readonly disabled: boolean
  readonly onToggle: () => void
  readonly state: Readonly<Record<string, unknown>>
}): ReactElement {
  return (
    <button
      type="button"
      data-component-type="user-picker"
      // Named by what it shows, then by its field: the people first, so the
      // name starts with the visible text (WCAG 2.5.3), the label after them.
      aria-labelledby={`${props.labelId}-people ${props.labelId}`}
      aria-haspopup="listbox"
      aria-expanded={props.open}
      disabled={props.disabled}
      onClick={props.onToggle}
      className={TRIGGER_CLASS}
      {...props.state}
    >
      <span
        id={`${props.labelId}-people`}
        className="flex flex-wrap gap-1"
      >
        {props.names.map((name, index) => (
          <UserChip
            key={`${String(index)}-${name}`}
            name={name}
          />
        ))}
      </span>
    </button>
  )
}

/** The sheet's people control — see the module note. */
export function PeopleField(props: TypedFieldProps): ReactElement {
  const { field, label, value, disabled, onChange, children } = props
  const [open, setOpen] = useState(false)
  const frame = useRef<HTMLDivElement>(null)
  const labelId = useId()
  const accounts = useAccountChoices(true)
  const held = heldNamesOf(useContext(LoadedRecordContext), field.name)
  // A button takes no `required`: the label's mark and the refusal line say it.
  const { required: _required, ...state } = useControlStateAttributes(props)
  const ids = readsAsList(value)
  const close = useCallback((): void => setOpen(false), [])
  const toggle = useCallback((): void => setOpen((was) => !was), [])
  useCloseOnOutsidePress(frame, open, close)
  const pick = (id: string): void => onChange(field.name, writeLinkedIds(togglingIn(ids, id), true))
  return (
    <div className="flex flex-col gap-1 text-sm">
      <span
        id={labelId}
        className="text-muted-foreground"
      >
        {label}
        <RequiredMark marked={field.requiredMark} />
      </span>
      <div
        ref={frame}
        className="relative"
      >
        <PeopleButton
          labelId={labelId}
          names={namesOfPeople(ids, held, accounts)}
          open={open}
          disabled={disabled}
          onToggle={toggle}
          state={state}
        />
        {open && (
          <PeoplePicker
            label={label}
            selected={ids}
            onToggle={pick}
            close={close}
          />
        )}
      </div>
      <RefusalLine
        name={field.name}
        error={props.error}
      />
      {children}
    </div>
  )
}
