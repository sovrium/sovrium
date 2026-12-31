/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui dialog (https://ui.shadcn.com), registry commit 3464245c4513b7998b1d11fa9c67b71cc1534dc7.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

/**
 * The dialog of a clean-up tool of the Data menu, loaded by the island the
 * first time one is chosen: a native `<dialog>` opened modal (the focus held
 * inside, the page behind inert, Escape closing it), holding the Range box
 * the island proposes and the tool's own fields. It sends the tool's request
 * to the island, which makes and applies the batch, and closes. Goal seek's
 * three boxes are a form of the same dialog (`sheet-goal-seek-form.tsx`),
 * which stays open until the server answers.
 *
 * It imports no value the island imports, so loading it adds one chunk and
 * splits none: what it needs of the sheet (reading a range) and of the page
 * (its words) comes in its props, and its words in English are its own.
 */

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
  type RefObject,
} from 'react'
import {
  Actions,
  RangeField,
  ToolFields,
  type Fields,
  type Say,
  type Separator,
  type SetFields,
} from './sheet-clean-up-fields'
import { GoalSeekForm } from './sheet-goal-seek-form'
import type { SheetTool } from './sheet-menus'

/** What a tool asks the island to do, once its fields are read. */
export type CleanUpRequest =
  | {
      readonly tool: 'split'
      readonly range: string
      readonly separator: Separator
      readonly custom?: string
      readonly asText: boolean
    }
  | {
      readonly tool: 'dedupe'
      readonly range: string
      readonly header: boolean
      readonly columns?: readonly string[]
    }
  | { readonly tool: 'trim' | 'randomize'; readonly range: string }
  | {
      readonly tool: 'goal'
      readonly set: string
      readonly to: number
      readonly changing: string
    }

/** What a goal seek's dialog hears of the server's answer: the value found as the grid draws it, or why not. */
export type GoalAnswer =
  | { readonly kind: 'stored'; readonly value: string }
  | { readonly kind: 'refused'; readonly code: string | undefined }
  /** Someone else changed the cells meanwhile: nothing was stored, and the grid shows them now. */
  | { readonly kind: 'conflict' }
  | { readonly kind: 'other' }

/** What the dialog makes of the answer: whether it said a refusal itself, and the status line once saved. */
export type GoalHeard = (answer: GoalAnswer) => {
  readonly told: boolean
  readonly saying?: string
}

/** A range the Range box reads: its columns' letters, or none when it spans more than 26. */
export interface ReadRange {
  readonly letters: readonly string[] | undefined
}

export interface CleanUpDialogProps {
  readonly tool: SheetTool
  readonly prefill: string
  /** The `spreadsheet.*` words in the page language, where they differ from English. */
  readonly strings: Readonly<Record<string, string>> | undefined
  /** The range typed, read: `undefined` when it is not a range in A1 notation. */
  readonly readRange: (range: string) => ReadRange | undefined
  /** A cell typed, read as one A1 address: `undefined` when it is not one. */
  readonly readCell: (text: string) => string | undefined
  /** How many cells to the right a split of the range would replace, at that separator. */
  readonly replacesOf: (range: string, separator: Separator, custom: string) => number
  /** Send a request; a goal seek's dialog hears the answer (`heard`). */
  readonly onSend: (request: CleanUpRequest, heard?: GoalHeard) => void
  readonly onClose: () => void
}

const ENGLISH = {
  'spreadsheet.tool.range': 'Range',
  'spreadsheet.tool.badRange': 'Type a range such as A1:C20.',
  'spreadsheet.tool.cancel': 'Cancel',
  'spreadsheet.split.title': 'Split text to columns',
  'spreadsheet.split.separator': 'Separator',
  'spreadsheet.split.detect': 'Detect automatically',
  'spreadsheet.split.comma': 'Comma',
  'spreadsheet.split.semicolon': 'Semicolon',
  'spreadsheet.split.period': 'Period',
  'spreadsheet.split.space': 'Space',
  'spreadsheet.split.custom': 'Custom',
  'spreadsheet.split.customSeparator': 'Custom separator',
  'spreadsheet.split.hint': 'Cells to the right are replaced by the pieces.',
  'spreadsheet.split.asText': 'Keep every piece as text',
  'spreadsheet.split.replaces':
    '{count} cells to the right already hold something and will be replaced.',
  'spreadsheet.split.submit': 'Split',
  'spreadsheet.dedupe.title': 'Remove duplicates',
  'spreadsheet.dedupe.submit': 'Remove duplicates',
  'spreadsheet.dedupe.header': 'The range has a header row',
  'spreadsheet.dedupe.columns': 'Columns to compare',
  'spreadsheet.dedupe.column': 'Column {column}',
  'spreadsheet.dedupe.everyColumn': 'Every column of the range is compared.',
  'spreadsheet.trim.title': 'Trim whitespace',
  'spreadsheet.trim.hint':
    'Spaces at both ends of each text are removed, and repeated spaces inside it become one.',
  'spreadsheet.trim.submit': 'Trim',
  'spreadsheet.randomize.title': 'Randomize range',
  'spreadsheet.randomize.hint':
    'The rows of the range are put in a random order; each row keeps its cells together.',
  'spreadsheet.randomize.submit': 'Randomize',
  'spreadsheet.goal.title': 'Goal seek',
  'spreadsheet.goal.set': 'Set cell',
  'spreadsheet.goal.to': 'To value',
  'spreadsheet.goal.changing': 'By changing cell',
  'spreadsheet.goal.submit': 'Solve',
  'spreadsheet.goal.badCell': 'Type a cell such as B2.',
  'spreadsheet.goal.badValue': 'Type a number such as 1200.',
  'spreadsheet.goal.done': 'Saved. {cell} is now {value}.',
  'spreadsheet.goal.conflict':
    'Someone else changed {cell} in the meantime. Solve again to start from its new value.',
  'spreadsheet.refused.sheet-goal-not-found':
    'No value of the changing cell gives the formula that result. Try another starting value, or check that the formula reads that cell.',
  'spreadsheet.refused.sheet-goal-set': 'Choose a cell that holds a formula.',
  'spreadsheet.refused.sheet-goal-changing': 'Choose a cell that holds a number, or an empty one.',
} as const

/** Every key of the dialogs' words, with its English: the catalogue's English, word for word. */
export const CLEAN_UP_DIALOG_ENGLISH: Readonly<Record<string, string>> = ENGLISH

/** A key of the dialogs' words. */
export type DialogKey = keyof typeof ENGLISH

const DIALOG =
  'm-auto w-[calc(100%-2rem)] max-w-sm rounded-xl border-0 bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 backdrop:bg-foreground/10 backdrop:backdrop-blur-xs'

const sayOf =
  (strings: Readonly<Record<string, string>> | undefined): Say =>
  (key, vars = {}) =>
    (strings?.[key] ?? ENGLISH[key]).replace(/\{(\w+)\}/g, (whole, name: string) =>
      Object.hasOwn(vars, name) ? (vars[name] ?? whole) : whole
    )

/** A removal's request: its compared columns given only when some are left out, never none. */
const dedupeRequestOf = (
  range: string,
  fields: Fields,
  letters: readonly string[] | undefined
): CleanUpRequest | undefined => {
  const compared = letters?.filter((letter) => !fields.unchecked.has(letter))
  if (compared?.length === 0) return undefined
  const columns = compared !== undefined && fields.unchecked.size > 0 ? { columns: compared } : {}
  return { tool: 'dedupe', range, header: fields.header, ...columns }
}

/** The request a tool's fields make, the range read; none while a field is missing. */
const requestOf = (
  tool: Exclude<SheetTool, 'goal'>,
  range: string,
  fields: Fields,
  letters: readonly string[] | undefined
): CleanUpRequest | undefined => {
  if (tool === 'trim' || tool === 'randomize') return { tool, range }
  if (tool === 'dedupe') return dedupeRequestOf(range, fields, letters)
  const { separator, custom, asText } = fields
  if (separator !== 'custom') return { tool, range, separator, asText }
  return custom === '' ? undefined : { tool, range, separator, custom, asText }
}

/** The cells a split would replace, for the line under its hint; 0 for any other tool. */
const replacesShown = (
  props: CleanUpDialogProps,
  range: string,
  read: ReadRange | undefined,
  fields: Fields
): number =>
  props.tool === 'split' && read !== undefined
    ? props.replacesOf(range, fields.separator, fields.custom)
    : 0

/** A clean-up tool's form: the Range box, the tool's fields, Cancel and the tool's button. */
function CleanUpForm(props: {
  readonly id: string
  readonly say: Say
  readonly dialog: RefObject<HTMLDialogElement | null>
  readonly tool: Exclude<SheetTool, 'goal'>
  readonly shared: CleanUpDialogProps
}): ReactElement {
  const { id, say, dialog, tool, shared } = props
  const [bad, setBad] = useState(false)
  const [fields, setFields] = useState<Fields>({
    ...{ range: shared.prefill, separator: 'detect', custom: '' },
    ...{ header: false, asText: false, unchecked: new Set<string>() },
  })
  const set: SetFields = (change) => setFields((current) => ({ ...current, ...change }))

  const range = fields.range.trim().toUpperCase()
  const read = shared.readRange(range)
  const replaces = replacesShown(shared, range, read, fields)

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBad(read === undefined)
    const request = read && requestOf(tool, range, fields, read.letters)
    if (request === undefined) return
    shared.onSend(request)
    dialog.current?.close()
  }

  return (
    <form
      className="grid gap-4"
      onSubmit={onSubmit}
    >
      <h2
        id={`${id}-title`}
        className="text-base leading-none font-medium"
      >
        {say(`spreadsheet.${tool}.title`)}
      </h2>
      <RangeField
        {...{ id, say, bad, set }}
        value={fields.range}
      />
      <ToolFields {...{ id, say, tool, fields, read, set, replaces }} />
      <Actions {...{ say, tool, dialog }} />
    </form>
  )
}

export default function CleanUpDialog(props: CleanUpDialogProps): ReactElement {
  const { tool } = props
  const say = sayOf(props.strings)
  const ref = useRef<HTMLDialogElement | null>(null)
  const id = useId()

  useEffect(() => {
    if (ref.current?.open === false) ref.current.showModal()
  }, [])

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      data-slot="dialog-content"
      className={DIALOG}
      onClose={props.onClose}
    >
      {tool === 'goal' ? (
        <GoalSeekForm
          {...{ id, say }}
          dialog={ref}
          prefill={props.prefill}
          readCell={props.readCell}
          onSend={props.onSend}
        />
      ) : (
        <CleanUpForm
          {...{ id, say, tool }}
          dialog={ref}
          shared={props}
        />
      )}
    </dialog>
  )
}
