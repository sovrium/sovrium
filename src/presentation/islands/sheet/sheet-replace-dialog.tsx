/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui dialog, input, native-select, checkbox and button (https://ui.shadcn.com), registry commit 3464245c4513b7998b1d11fa9c67b71cc1534dc7.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

/**
 * The find and replace dialog, part of the find chunk (`sheet-find-replace.tsx`,
 * its only importer): Find, Replace with, where to search, the four switches,
 * and Find, Replace, Replace all and Done. A pattern that cannot be used is
 * said under the Find box and nothing is sent; a Replace all finding nothing
 * says so and sends nothing.
 */

import { useEffect, useId, useRef, useState, type ReactElement, type RefObject } from 'react'
import type { Say } from './sheet-find-replace'
import type { Outcome, ReplaceRequest, ReplaceScope, SheetFind } from './use-sheet-find-state'

export const FIELD =
  'h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30'
export const BUTTON =
  'inline-flex h-8 shrink-0 items-center justify-center rounded-lg border px-2.5 text-sm font-medium whitespace-nowrap outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50'
const OUTLINE = `${BUTTON} border-border bg-background hover:bg-muted hover:text-foreground dark:border-input dark:bg-input/30`
const PRIMARY = `${BUTTON} border-transparent bg-primary text-primary-foreground hover:bg-primary/80`
const DIALOG =
  'm-auto w-[calc(100%-2rem)] max-w-sm rounded-xl border-0 bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 backdrop:bg-foreground/10 backdrop:backdrop-blur-xs'

/** What the dialog's fields hold. */
interface Fields {
  readonly find: string
  readonly replacement: string
  readonly scope: ReplaceScope
  readonly range: string
  readonly matchCase: boolean
  readonly matchEntireCell: boolean
  readonly searchByRegex: boolean
  readonly includeFormulas: boolean
}

const requestOf = (fields: Fields): ReplaceRequest => ({
  query: {
    find: fields.find,
    matchCase: fields.matchCase,
    matchEntireCell: fields.matchEntireCell,
    searchByRegex: fields.searchByRegex,
    includeFormulas: fields.includeFormulas,
  },
  replacement: fields.replacement,
  scope: fields.scope,
  range: fields.range,
})

const CHECKS = [
  ['matchCase', 'spreadsheet.replace.matchCase'],
  ['matchEntireCell', 'spreadsheet.replace.entireCell'],
  ['searchByRegex', 'spreadsheet.replace.regex'],
  ['includeFormulas', 'spreadsheet.replace.formulas'],
] as const

/** What a part of the dialog works with: its words, its ids, its fields and how they change. */
interface Part {
  readonly say: Say
  readonly id: string
  readonly fields: Fields
  readonly set: (change: Partial<Fields>) => void
  readonly bad: boolean
}

/** The Find and Replace with boxes, where to search, and the Range box for a range. */
function ReplaceTexts({ say, id, fields, set, bad }: Part): ReactElement {
  return (
    <>
      <label htmlFor={`${id}-find`}>{say('spreadsheet.replace.find')}</label>
      <input
        id={`${id}-find`}
        className={FIELD}
        value={fields.find}
        aria-invalid={bad ? true : undefined}
        aria-describedby={bad ? `${id}-said` : undefined}
        onChange={(event) => set({ find: event.target.value })}
      />
      <label htmlFor={`${id}-with`}>{say('spreadsheet.replace.with')}</label>
      <input
        id={`${id}-with`}
        className={FIELD}
        value={fields.replacement}
        onChange={(event) => set({ replacement: event.target.value })}
      />
      <label htmlFor={`${id}-scope`}>{say('spreadsheet.replace.search')}</label>
      <select
        id={`${id}-scope`}
        className={FIELD}
        value={fields.scope}
        onChange={(event) => set({ scope: event.target.value as ReplaceScope })}
      >
        <option value="all">{say('spreadsheet.replace.allSheets')}</option>
        <option value="sheet">{say('spreadsheet.replace.thisSheet')}</option>
        <option value="range">{say('spreadsheet.replace.range')}</option>
      </select>
      {fields.scope === 'range' && (
        <input
          aria-label={say('spreadsheet.tool.range')}
          className={FIELD}
          value={fields.range}
          onChange={(event) => set({ range: event.target.value })}
        />
      )}
    </>
  )
}

/** The four switches of a search. */
function ReplaceChecks({ say, fields, set }: Part): ReactElement {
  return (
    <>
      {CHECKS.map(([key, word]) => (
        <label
          key={key}
          className="flex items-center gap-2"
        >
          <input
            type="checkbox"
            className="accent-primary size-4 shrink-0"
            checked={fields[key]}
            onChange={(event) => set({ [key]: event.target.checked })}
          />
          {say(word)}
        </label>
      ))}
    </>
  )
}

/** One of the dialog's buttons. */
function DialogButton({
  label,
  onClick,
  primary = false,
  disabled = false,
}: {
  readonly label: string
  readonly onClick: () => void
  readonly primary?: boolean
  readonly disabled?: boolean
}): ReactElement {
  return (
    <button
      type="button"
      className={primary ? PRIMARY : OUTLINE}
      onClick={onClick}
      disabled={disabled}
    >
      {label}
    </button>
  )
}

/** The dialog's state: its fields, what it said, and how a button runs. */
function useReplaceFields(find: SheetFind, prefill: string) {
  const [fields, setFields] = useState<Fields>({
    ...{ find: find.text, replacement: '', scope: 'all', range: prefill },
    ...{ matchCase: false, matchEntireCell: false, searchByRegex: false, includeFormulas: false },
  })
  const [said, setSaid] = useState<'bad' | 'nothing' | 'tooLong' | undefined>(undefined)
  // The first Find takes the active cell when it is a match; each one after goes past it.
  const [found, setFound] = useState(false)
  const set = (change: Partial<Fields>) => {
    setFields((current) => ({ ...current, ...change }))
    setSaid(undefined)
    setFound(false)
  }
  const next = (request: ReplaceRequest): Outcome => {
    setFound(true)
    return find.findNext(request, !found)
  }
  const run = (action: (request: ReplaceRequest) => Outcome) => () => {
    const request = requestOf(fields)
    if (fields.find === '' || !find.runnable(request.query)) setSaid('bad')
    else {
      const outcome = action(request)
      setSaid(outcome === 'tooLong' ? 'tooLong' : outcome ? undefined : 'nothing')
    }
  }
  return { fields, said, set, run, next }
}

/** Find, Replace, Replace all and Done. */
function ReplaceActions({
  say,
  find,
  run,
  next,
  dialog,
}: {
  readonly say: Say
  readonly find: SheetFind
  readonly run: (action: (request: ReplaceRequest) => Outcome) => () => void
  readonly next: (request: ReplaceRequest) => Outcome
  readonly dialog: RefObject<HTMLDialogElement | null>
}): ReactElement {
  return (
    <div className="flex flex-wrap justify-end gap-2">
      <DialogButton
        label={say('spreadsheet.replace.next')}
        onClick={run(next)}
        disabled={!find.ready}
      />
      <DialogButton
        label={say('spreadsheet.replace.one')}
        onClick={run(find.replaceOne)}
        disabled={!find.ready}
      />
      <DialogButton
        label={say('spreadsheet.replace.all')}
        onClick={run(find.replaceAll)}
        disabled={!find.ready}
      />
      <DialogButton
        primary
        label={say('spreadsheet.replace.done')}
        onClick={() => dialog.current?.close()}
      />
    </div>
  )
}

export function ReplaceDialog({
  find,
  say,
  prefill,
  opener,
}: {
  readonly find: SheetFind
  readonly say: Say
  readonly prefill: string
  readonly opener: RefObject<HTMLButtonElement | null>
}): ReactElement {
  const ref = useRef<HTMLDialogElement | null>(null)
  const id = useId()
  const { fields, said, set, run, next } = useReplaceFields(find, prefill)
  useEffect(() => {
    if (ref.current?.open === false) ref.current.showModal()
  }, [])
  const part: Part = { say, id, fields, set, bad: said === 'bad' }
  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-title`}
      data-slot="dialog-content"
      className={DIALOG}
      onClose={() => {
        find.closeReplace()
        opener.current?.focus()
      }}
    >
      <div className="grid gap-3">
        <h2
          id={`${id}-title`}
          className="text-base leading-none font-medium"
        >
          {say('spreadsheet.replace.title')}
        </h2>
        <ReplaceTexts {...part} />
        <ReplaceChecks {...part} />
        <p
          id={`${id}-said`}
          className={said === 'bad' ? 'text-destructive' : 'text-muted-foreground'}
        >
          {said === 'bad' && say('spreadsheet.replace.badPattern')}
          {said === 'nothing' && say('spreadsheet.replace.nothing')}
          {said === 'tooLong' && say('spreadsheet.find.tooLong')}
        </p>
        <ReplaceActions
          {...{ say, find, run, next }}
          dialog={ref}
        />
      </div>
    </dialog>
  )
}
