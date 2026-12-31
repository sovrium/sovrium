/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui dialog, input and button (https://ui.shadcn.com), registry commit 3464245c4513b7998b1d11fa9c67b71cc1534dc7.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

/**
 * The layout's two dialogs, loaded by the island the first time one opens: the
 * merge warning (a merge keeps only the top-left value) and the resize dialog
 * (a height or a width in pixels, or empty for the default). Each is a native
 * `<dialog>` opened modal. It imports no value the island imports: what it
 * shows and sends comes in its props, and its words in English are its own.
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
import type { FormatDialog as Dialog } from './use-sheet-format'

const ENGLISH = {
  'spreadsheet.merge.title': 'Merge cells',
  'spreadsheet.merge.warning':
    'Merging keeps only the top-left value. The other values of the range are cleared.',
  'spreadsheet.merge.submit': 'Merge anyway',
  'spreadsheet.resize.title': 'Resize',
  'spreadsheet.resize.height': 'Row height in pixels',
  'spreadsheet.resize.width': 'Column width in pixels',
  'spreadsheet.resize.hint': 'From 20 to {max} pixels. Leave it empty for the default size.',
  'spreadsheet.resize.badSize': 'Type a whole number from 20 to {max}.',
  'spreadsheet.resize.submit': 'Resize',
  'spreadsheet.tool.cancel': 'Cancel',
} as const

/** The dialogs' words in English: the catalogue's English, word for word. */
export const FORMAT_DIALOG_ENGLISH: Readonly<Record<string, string>> = ENGLISH

type Key = keyof typeof ENGLISH

const DIALOG =
  'm-auto w-[calc(100%-2rem)] max-w-sm rounded-xl border-0 bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 backdrop:bg-foreground/10 backdrop:backdrop-blur-xs'
const FIELD =
  'h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30'
const BUTTON =
  'inline-flex h-8 shrink-0 items-center justify-center rounded-lg border px-2.5 text-sm font-medium whitespace-nowrap outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const CANCEL = `${BUTTON} border-border bg-background hover:bg-muted hover:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50`
const SUBMIT = `${BUTTON} border-transparent bg-primary text-primary-foreground hover:bg-primary/80`

export interface FormatDialogProps {
  readonly dialog: Dialog
  /** The `spreadsheet.*` words in the page language, where they differ from English. */
  readonly strings: Readonly<Record<string, string>> | undefined
  readonly onMerge: () => void
  readonly onResize: (size: number | null) => void
  readonly onClose: () => void
}

const sayOf =
  (strings: FormatDialogProps['strings']) =>
  (key: Key, vars: Readonly<Record<string, string>> = {}): string =>
    (strings?.[key] ?? ENGLISH[key]).replace(/\{(\w+)\}/g, (whole, name: string) =>
      Object.hasOwn(vars, name) ? (vars[name] ?? whole) : whole
    )

/** A size typed: a whole number from 20 to `max`, empty for the default, or unreadable. */
const sizeOf = (text: string, max: number): number | null | undefined => {
  const typed = text.trim()
  if (typed === '') return null
  const size = Number(typed)
  return /^\d+$/.test(typed) && size >= 20 && size <= max ? size : undefined
}

/** The size box of the resize dialog, its hint, or what it cannot read. */
function ResizeField({
  say,
  id,
  rows,
  max,
  text,
  bad,
  setText,
}: {
  readonly say: ReturnType<typeof sayOf>
  readonly id: string
  readonly rows: boolean
  readonly max: number
  readonly text: string
  readonly bad: boolean
  readonly setText: (text: string) => void
}): ReactElement {
  return (
    <div className="grid gap-2">
      <label htmlFor={`${id}-size`}>
        {say(rows ? 'spreadsheet.resize.height' : 'spreadsheet.resize.width')}
      </label>
      <input
        id={`${id}-size`}
        type="number"
        inputMode="numeric"
        min={20}
        max={max}
        className={FIELD}
        value={text}
        aria-invalid={bad ? true : undefined}
        aria-describedby={`${id}-hint`}
        onChange={(event) => setText(event.target.value)}
      />
      <p
        id={`${id}-hint`}
        className={bad ? 'text-destructive' : 'text-muted-foreground'}
      >
        {bad
          ? say('spreadsheet.resize.badSize', { max: String(max) })
          : say('spreadsheet.resize.hint', { max: String(max) })}
      </p>
    </div>
  )
}

/** Cancel, and the dialog's submit: Merge anyway or Resize. */
function FormatButtons({
  say,
  merge,
  dialog,
}: {
  readonly say: ReturnType<typeof sayOf>
  readonly merge: boolean
  readonly dialog: RefObject<HTMLDialogElement | null>
}): ReactElement {
  return (
    <div className="flex justify-end gap-2">
      <button
        type="button"
        className={CANCEL}
        onClick={() => dialog.current?.close()}
      >
        {say('spreadsheet.tool.cancel')}
      </button>
      <button
        type="submit"
        className={SUBMIT}
      >
        {merge ? say('spreadsheet.merge.submit') : say('spreadsheet.resize.submit')}
      </button>
    </div>
  )
}

export default function SheetFormatDialog(props: FormatDialogProps): ReactElement {
  const { dialog } = props
  const say = sayOf(props.strings)
  const ref = useRef<HTMLDialogElement | null>(null)
  const id = useId()
  const [text, setText] = useState('')
  const [bad, setBad] = useState(false)
  const rows = dialog.kind === 'resize' && dialog.run.axis === 'rows'
  const max = rows ? 500 : 1000

  useEffect(() => {
    if (ref.current?.open === false) ref.current.showModal()
  }, [dialog])

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const size = dialog.kind === 'merge' ? null : sizeOf(text, max)
    setBad(size === undefined)
    if (size === undefined) return
    if (dialog.kind === 'merge') props.onMerge()
    else props.onResize(size)
    ref.current?.close()
  }

  const title = say(
    dialog.kind === 'merge' ? 'spreadsheet.merge.title' : 'spreadsheet.resize.title'
  )
  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      data-slot="dialog-content"
      className={DIALOG}
      onClose={props.onClose}
    >
      <form
        noValidate
        className="grid gap-4"
        onSubmit={onSubmit}
      >
        <h2
          id={`${id}-title`}
          className="text-base leading-none font-medium"
        >
          {title}
        </h2>
        {dialog.kind === 'merge' ? (
          <p className="text-muted-foreground">{say('spreadsheet.merge.warning')}</p>
        ) : (
          <ResizeField {...{ say, id, rows, max, text, bad, setText }} />
        )}
        <FormatButtons
          {...{ say, merge: dialog.kind === 'merge' }}
          dialog={ref}
        />
      </form>
    </dialog>
  )
}
