/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one pattern every people field of a record sheet follows, one person or
 * several: a button named by its field, then the people it holds ("Owner,
 * Camille Martin"; "Owner, nobody"), that opens a dialog holding a search over
 * the account directory and its listbox.
 *
 * The button says it opens a dialog it controls and whether it is open. On
 * open the focus moves into the search, a combobox pointing at its list and at
 * the option the arrow keys reached; Home and End reach the first and last
 * option, Enter picks. A one-person field closes on a pick and returns the
 * focus to its button; a several-people field toggles the person and stays
 * open. Escape or a press outside closes it and returns the focus to the button.
 *
 * The directory is searched on the server as the reader types
 * (`fetchUserDirectoryPage`); nothing is read until the dialog opens. The
 * field writes what is picked through its own `onPick`.
 */

import { useCallback, useId, useRef, useState } from 'react'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import { OptionListbox } from '../parts/option-listbox'
import { useCandidateSearch } from '../parts/use-candidate-search'
import { fetchUserDirectoryPage, USER_DIRECTORY_SOURCE_KEY } from '../parts/user-directory'
import { useCloseOnOutsidePress } from './use-close-on-outside-press'
import type { KeyboardEvent, MouseEvent, ReactElement, ReactNode, RefObject } from 'react'

/** The dialog's surface: a popover under the button, above the fields that follow. */
const PANEL_CLASS =
  'bg-popover text-popover-foreground absolute top-full left-0 z-50 mt-1 flex w-full flex-col gap-1 overflow-hidden rounded-md border p-1 shadow-md'

/** The directory read, one page per search. */
const readDirectory = (term: string, _page: number, signal: AbortSignal) =>
  fetchUserDirectoryPage(term, signal)

/** The option a key moves the highlight to, or `undefined` for a key that moves none. */
const movedHighlight = (key: string, at: number, count: number): number | undefined => {
  if (count === 0) return undefined
  if (key === 'ArrowDown') return Math.min(at + 1, count - 1)
  if (key === 'ArrowUp') return Math.max(at - 1, 0)
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return undefined
}

interface PeoplePickerProps {
  /** The field's label, which opens the button's name. */
  readonly label: string
  /** How many people the field holds: none names the button "<label>, nobody". */
  readonly held: number
  /** That name in the page language, where it differs from English. */
  readonly nobodyName: string | undefined
  readonly selected: readonly string[]
  readonly multiple: boolean
  readonly disabled: boolean
  /** One person picked: set for a one-person field, toggled for several. */
  readonly onPick: (id: string, name: string) => void
  readonly triggerClassName: string
  readonly triggerAttributes: Readonly<Record<string, unknown>>
  /** What the button shows: the people it holds. */
  readonly shown: ReactNode
  readonly shownClassName?: string
  /** The design system's slot for what the button shows (a select's `select-value`). */
  readonly shownSlot?: string
  /** Drawn after what the button shows (a chevron). */
  readonly after?: ReactNode
  /** Drawn beside the button, inside the frame a press outside is measured against. */
  readonly children?: ReactNode
}

/** The arrow, Home and End keys move the highlight; Enter picks the option it is on. */
function useHighlight(
  candidates: readonly { readonly value: string }[],
  take: (id: string) => void
) {
  const [highlight, setHighlight] = useState(-1)
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const moved = movedHighlight(event.key, highlight, candidates.length)
    if (moved !== undefined) {
      event.preventDefault()
      setHighlight(moved)
      return
    }
    if (event.key !== 'Enter') return
    // Enter picks; it never sends the form around the sheet.
    event.preventDefault()
    const chosen = candidates[highlight]
    if (chosen !== undefined) take(chosen.value)
  }
  return { highlight, reset: () => setHighlight(-1), onKeyDown }
}

/** The search and its list, inside the dialog. */
function PeopleSearch(props: {
  readonly ids: { readonly list: string; readonly option: string }
  readonly label: string
  readonly selected: readonly string[]
  readonly multiple: boolean
  readonly pick: (id: string, name: string) => void
}): ReactElement {
  const search = useCandidateSearch(readDirectory, USER_DIRECTORY_SOURCE_KEY)
  const { candidates } = search
  const take = (id: string): void =>
    props.pick(id, candidates.find((candidate) => candidate.value === id)?.label ?? id)
  const { highlight, reset, onKeyDown } = useHighlight(candidates, take)
  const active = candidates[highlight]
  return (
    <>
      <input
        type="text"
        role="combobox"
        aria-label="Search people"
        aria-expanded={true}
        aria-autocomplete="list"
        aria-controls={props.ids.list}
        {...(active !== undefined && {
          'aria-activedescendant': `${props.ids.option}-${active.value}`,
        })}
        autoComplete="off"
        placeholder="Search by name"
        // The dialog opens to be searched at once.
        autoFocus
        value={search.term}
        onChange={(event) => {
          reset()
          search.setTerm(event.target.value)
        }}
        onKeyDown={onKeyDown}
        className={computeInputDefaultClasses()}
      />
      <OptionListbox
        id={props.ids.list}
        candidates={candidates}
        selected={props.selected}
        onToggle={take}
        multiple={props.multiple}
        ariaLabel={props.label}
        activeIndex={highlight}
        optionIdPrefix={props.ids.option}
        optionIdsByValue
        emptyLabel={search.failed ? 'Could not load the directory' : 'No matching people'}
      />
    </>
  )
}

/** The button: the field, then its people, opening and closing the dialog. */
function PeopleTrigger(props: {
  readonly triggerRef: RefObject<HTMLButtonElement | null>
  readonly ids: { readonly popup: string; readonly prefix: string; readonly shown: string }
  readonly open: boolean
  readonly empty: boolean
  readonly onToggle: () => void
  readonly picker: PeoplePickerProps
}): ReactElement {
  const { picker, ids } = props
  return (
    <button
      ref={props.triggerRef}
      type="button"
      aria-haspopup="dialog"
      aria-expanded={props.open}
      aria-controls={ids.popup}
      // The field, then what the button shows: its people, or "nobody".
      aria-labelledby={props.empty ? ids.prefix : `${ids.prefix} ${ids.shown}`}
      disabled={picker.disabled}
      onClick={props.onToggle}
      className={picker.triggerClassName}
      {...picker.triggerAttributes}
    >
      <span
        id={ids.shown}
        className={picker.shownClassName}
        data-slot={picker.shownSlot}
      >
        {picker.shown}
      </span>
      {picker.after}
    </button>
  )
}

/** Escape closes the dialog, never the sheet around it. */
function onDialogKeyDown(dismiss: () => void) {
  return (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Escape') return
    event.preventDefault()
    event.stopPropagation()
    dismiss()
  }
}

/** A press on an option keeps the focus in the search. */
const keepFocus = (event: MouseEvent<HTMLDivElement>): void => {
  if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
}

/** Open or closed; closing returns the focus to the button. */
function useDialogState(frame: RefObject<HTMLDivElement | null>) {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const dismiss = useCallback((): void => {
    setOpen(false)
    trigger.current?.focus()
  }, [])
  const toggle = useCallback((): void => setOpen((was) => !was), [])
  useCloseOnOutsidePress(frame, open, dismiss)
  return { open, trigger, dismiss, toggle }
}

/** A people field's button and the dialog it opens — see the module note. */
export function PeoplePicker(props: PeoplePickerProps): ReactElement {
  const frame = useRef<HTMLDivElement>(null)
  const { open, trigger, dismiss, toggle } = useDialogState(frame)
  const base = useId()
  const ids = {
    popup: `${base}-popup`,
    prefix: `${base}-field`,
    shown: `${base}-shown`,
    list: `${base}-list`,
    option: `${base}-option`,
  }
  const pick = (id: string, name: string): void => {
    props.onPick(id, name)
    if (!props.multiple) dismiss()
  }
  const empty = props.held === 0
  return (
    <div
      ref={frame}
      className="relative block w-full"
    >
      <span
        id={ids.prefix}
        hidden
      >
        {empty ? (props.nobodyName ?? `${props.label}, nobody`) : `${props.label},`}
      </span>
      <PeopleTrigger
        {...{ triggerRef: trigger, ids, open, empty, picker: props }}
        onToggle={toggle}
      />
      {props.children}
      {open && (
        <div
          id={ids.popup}
          role="dialog"
          aria-label={props.label}
          className={PANEL_CLASS}
          onKeyDown={onDialogKeyDown(dismiss)}
          onMouseDown={keepFocus}
        >
          <PeopleSearch
            {...{ ids, pick }}
            label={props.label}
            selected={props.selected}
            multiple={props.multiple}
          />
        </div>
      )}
    </div>
  )
}
