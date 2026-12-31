/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui input, native-select, checkbox and button (https://ui.shadcn.com), registry commit 3464245c4513b7998b1d11fa9c67b71cc1534dc7.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

/**
 * The fields of a clean-up dialog (`sheet-clean-up-dialog.tsx`): the Range
 * box, a split's separator and its options, a removal's header row and
 * compared columns, the hint of a trim or a shuffle, and the dialog's two
 * buttons; and the request a tool's fields make. Loaded with the dialog, in
 * its lazy chunk.
 */

import type { DialogKey, ReadRange } from './sheet-clean-up-dialog'
import type { SheetTool } from './sheet-menus'
import type { ReactElement, RefObject } from 'react'

/** A separator the Split dialog offers. */
export type Separator = (typeof SEPARATORS)[number]

const SEPARATORS = ['detect', 'comma', 'semicolon', 'period', 'space', 'custom'] as const

const FIELD =
  'h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30'
const BUTTON =
  'inline-flex h-8 shrink-0 items-center justify-center rounded-lg border px-2.5 text-sm font-medium whitespace-nowrap outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const CANCEL = `${BUTTON} border-border bg-background hover:bg-muted hover:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50`
const SUBMIT = `${BUTTON} border-transparent bg-primary text-primary-foreground hover:bg-primary/80 disabled:pointer-events-none disabled:opacity-50`
const CHECK = 'flex items-center gap-2'
const BOX = 'size-4 shrink-0 accent-primary'
const HINT = 'text-muted-foreground'

/** The dialog's words: the page language's where it sent one, English otherwise. */
export type Say = (key: DialogKey, vars?: Readonly<Record<string, string>>) => string

/** What a dialog's fields hold, and how each changes. */
export interface Fields {
  readonly range: string
  readonly separator: Separator
  readonly custom: string
  readonly header: boolean
  /** Whether a split keeps every piece as text. */
  readonly asText: boolean
  /** The columns of a removal's range left out of the comparison. */
  readonly unchecked: ReadonlySet<string>
}

export type SetFields = (change: Partial<Fields>) => void

/** A box of a dialog, and the line under it when what is typed does not read. */
export function BoxField(props: {
  readonly id: string
  readonly say: Say
  readonly label: DialogKey
  readonly badWord: DialogKey
  readonly value: string
  readonly bad: boolean
  readonly onChange: (value: string) => void
}): ReactElement {
  const { id, say, bad } = props
  return (
    <div className="grid gap-2">
      <label htmlFor={id}>{say(props.label)}</label>
      <input
        id={id}
        className={`${FIELD} font-mono`}
        value={props.value}
        spellCheck={false}
        aria-invalid={bad ? true : undefined}
        aria-describedby={bad ? `${id}-bad` : undefined}
        onChange={(event) => props.onChange(event.target.value)}
      />
      {bad && (
        <p
          id={`${id}-bad`}
          className="text-destructive"
        >
          {say(props.badWord)}
        </p>
      )}
    </div>
  )
}

/** The Range box, and the line under it when what is typed is not a range. */
export function RangeField(props: {
  readonly id: string
  readonly say: Say
  readonly value: string
  readonly bad: boolean
  readonly set: SetFields
}): ReactElement {
  return (
    <BoxField
      {...props}
      id={`${props.id}-range`}
      label="spreadsheet.tool.range"
      badWord="spreadsheet.tool.badRange"
      onChange={(range) => props.set({ range })}
    />
  )
}

/** A split's separator, the custom one when chosen, and what a split replaces. */
function SplitFields(props: {
  readonly id: string
  readonly say: Say
  readonly fields: Fields
  readonly set: SetFields
  /** The cells to the right already holding something, which the pieces replace. */
  readonly replaces: number
}): ReactElement {
  const { id, say, fields, set } = props
  return (
    <div className="grid gap-2">
      <label htmlFor={`${id}-separator`}>{say('spreadsheet.split.separator')}</label>
      <select
        id={`${id}-separator`}
        className={FIELD}
        value={fields.separator}
        onChange={(event) => set({ separator: event.target.value as Separator })}
      >
        {SEPARATORS.map((one) => (
          <option
            key={one}
            value={one}
          >
            {say(`spreadsheet.split.${one}`)}
          </option>
        ))}
      </select>
      {fields.separator === 'custom' && (
        <>
          <label htmlFor={`${id}-custom`}>{say('spreadsheet.split.customSeparator')}</label>
          <input
            id={`${id}-custom`}
            className={FIELD}
            value={fields.custom}
            maxLength={10}
            required
            onChange={(event) => set({ custom: event.target.value })}
          />
        </>
      )}
      <p className={HINT}>{say('spreadsheet.split.hint')}</p>
      {props.replaces > 0 && (
        <p className={HINT}>
          {say('spreadsheet.split.replaces', { count: String(props.replaces) })}
        </p>
      )}
      <label className={CHECK}>
        <input
          type="checkbox"
          className={BOX}
          checked={fields.asText}
          onChange={(event) => set({ asText: event.target.checked })}
        />
        {say('spreadsheet.split.asText')}
      </label>
    </div>
  )
}

/** A removal's header row, and the columns it compares: one box each up to 26, else a line. */
function DedupeFields(props: {
  readonly say: Say
  readonly fields: Fields
  readonly read: ReadRange | undefined
  readonly set: SetFields
}): ReactElement {
  const { say, fields, read, set } = props
  const toggle = (letter: string, on: boolean) => {
    const unchecked = new Set(fields.unchecked)
    if (on) unchecked.delete(letter)
    else unchecked.add(letter)
    set({ unchecked })
  }
  return (
    <div className="grid gap-2">
      <label className={CHECK}>
        <input
          type="checkbox"
          className={BOX}
          checked={fields.header}
          onChange={(event) => set({ header: event.target.checked })}
        />
        {say('spreadsheet.dedupe.header')}
      </label>
      {read !== undefined && read.letters === undefined && (
        <p className={HINT}>{say('spreadsheet.dedupe.everyColumn')}</p>
      )}
      {read?.letters !== undefined && (
        <fieldset className="grid gap-2">
          <legend className="mb-2">{say('spreadsheet.dedupe.columns')}</legend>
          {read.letters.map((letter) => (
            <label
              key={letter}
              className={CHECK}
            >
              <input
                type="checkbox"
                className={BOX}
                checked={!fields.unchecked.has(letter)}
                onChange={(event) => toggle(letter, event.target.checked)}
              />
              {say('spreadsheet.dedupe.column', { column: letter })}
            </label>
          ))}
        </fieldset>
      )}
    </div>
  )
}

/** Cancel, then the tool's own button, unavailable while `busy`. */
export function Actions(props: {
  readonly say: Say
  readonly tool: SheetTool
  readonly dialog: RefObject<HTMLDialogElement | null>
  readonly busy?: boolean
}): ReactElement {
  const { say, tool } = props
  return (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <button
        type="button"
        className={CANCEL}
        onClick={() => props.dialog.current?.close()}
      >
        {say('spreadsheet.tool.cancel')}
      </button>
      <button
        type="submit"
        className={SUBMIT}
        disabled={props.busy}
      >
        {say(`spreadsheet.${tool}.submit`)}
      </button>
    </div>
  )
}

/** The fields of the tool, after the Range box. */
export function ToolFields(props: {
  readonly id: string
  readonly say: Say
  readonly tool: Exclude<SheetTool, 'goal'>
  readonly fields: Fields
  readonly read: ReadRange | undefined
  readonly set: SetFields
  readonly replaces: number
}): ReactElement {
  const { tool, say } = props
  if (tool === 'split') return <SplitFields {...props} />
  if (tool === 'dedupe') return <DedupeFields {...props} />
  return <p className={HINT}>{say(`spreadsheet.${tool}.hint`)}</p>
}
