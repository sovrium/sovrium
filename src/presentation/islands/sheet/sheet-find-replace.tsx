/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui input and button (https://ui.shadcn.com), registry commit 3464245c4513b7998b1d11fa9c67b71cc1534dc7.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

/**
 * The find bar over the grid's top right and, for a writer, the find and
 * replace dialog, loaded by the island the first time find opens. It imports
 * no value the island imports: the matches, how to walk them and how to
 * replace come in its props (`use-sheet-find.ts`), and its words in English
 * are its own. Escape or Close find gives the keyboard back to the grid; the
 * dialog, a native `<dialog>` opened modal, gives it back to what opened it.
 */

import { useEffect, useRef, type KeyboardEvent, type ReactElement, type RefObject } from 'react'
import { BUTTON, FIELD, ReplaceDialog } from './sheet-replace-dialog'
import { useSheetFindState, type SheetFind } from './use-sheet-find-state'
import type { SheetFindOpen } from './use-sheet-find'

const ENGLISH = {
  'spreadsheet.find.label': 'Find in sheet',
  'spreadsheet.find.count': '{current} of {total}',
  'spreadsheet.find.none': 'No matches',
  'spreadsheet.find.hidden': '· {count} in hidden rows or columns',
  'spreadsheet.find.previous': 'Previous match',
  'spreadsheet.find.next': 'Next match',
  'spreadsheet.find.close': 'Close find',
  'spreadsheet.find.replace': 'Replace…',
  'spreadsheet.find.tooLong':
    'This pattern takes too long to search in this sheet. Try a simpler one.',
  'spreadsheet.replace.title': 'Find and replace',
  'spreadsheet.replace.find': 'Find',
  'spreadsheet.replace.with': 'Replace with',
  'spreadsheet.replace.search': 'Search',
  'spreadsheet.replace.allSheets': 'All sheets',
  'spreadsheet.replace.thisSheet': 'This sheet',
  'spreadsheet.replace.range': 'Specific range',
  'spreadsheet.replace.matchCase': 'Match case',
  'spreadsheet.replace.entireCell': 'Match entire cell contents',
  'spreadsheet.replace.regex': 'Search using regular expressions',
  'spreadsheet.replace.formulas': 'Also search within formulas',
  'spreadsheet.replace.next': 'Find',
  'spreadsheet.replace.one': 'Replace',
  'spreadsheet.replace.all': 'Replace all',
  'spreadsheet.replace.done': 'Done',
  'spreadsheet.replace.badPattern':
    'This pattern cannot be used. Back-references and look-around are not allowed, and a pattern may not match an empty text.',
  'spreadsheet.replace.nothing': 'No matches found.',
  'spreadsheet.tool.range': 'Range',
} as const

/** The find bar's and the dialog's words in English: the catalogue's English, word for word. */
export const FIND_REPLACE_ENGLISH: Readonly<Record<string, string>> = ENGLISH

type Key = keyof typeof ENGLISH
export type Say = (key: Key, vars?: Readonly<Record<string, string>>) => string

const sayOf =
  (strings: Readonly<Record<string, string>> | undefined): Say =>
  (key, vars = {}) =>
    (strings?.[key] ?? ENGLISH[key]).replace(/\{(\w+)\}/g, (whole, name: string) =>
      Object.hasOwn(vars, name) ? (vars[name] ?? whole) : whole
    )

const BAR =
  'absolute top-10 right-2 z-40 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-1 rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10'
const GHOST = `${BUTTON} border-transparent hover:bg-muted hover:text-foreground`

export interface FindReplaceProps {
  readonly find: SheetFindOpen
  /** The `spreadsheet.*` words in the page language, where they differ from English. */
  readonly strings: Readonly<Record<string, string>> | undefined
  /** The range the dialog's Range box proposes: the selection's. */
  readonly prefill: string
}

/** What the count says: the match selected of how many, the hidden ones apart. */
const countOf = (find: SheetFind, say: Say): string => {
  if (find.text === '' || !find.ready) return ''
  if (find.tooLong) return say('spreadsheet.find.tooLong')
  const shown =
    find.shown.length === 0
      ? say('spreadsheet.find.none')
      : say('spreadsheet.find.count', {
          current: String(find.current + 1),
          total: String(find.shown.length),
        })
  return find.hidden === 0
    ? shown
    : `${shown} ${say('spreadsheet.find.hidden', { count: String(find.hidden) })}`
}

/** A ghost icon button of the find bar. */
function BarButton({
  label,
  onClick,
  children,
}: {
  readonly label: string
  readonly onClick: () => void
  readonly children: string
}): ReactElement {
  return (
    <button
      type="button"
      className={GHOST}
      aria-label={label}
      onClick={onClick}
    >
      {children}
    </button>
  )
}

/** The find bar's buttons: previous and next match, a writer's Replace…, and Close find. */
function FindBarButtons({
  find,
  say,
  opener,
}: {
  readonly find: SheetFind
  readonly say: Say
  readonly opener: RefObject<HTMLButtonElement | null>
}): ReactElement {
  return (
    <>
      <BarButton
        label={say('spreadsheet.find.previous')}
        onClick={() => find.step(-1)}
      >
        ↑
      </BarButton>
      <BarButton
        label={say('spreadsheet.find.next')}
        onClick={() => find.step(1)}
      >
        ↓
      </BarButton>
      {find.writable && (
        <button
          ref={opener}
          type="button"
          className={GHOST}
          onClick={find.openReplace}
        >
          {say('spreadsheet.find.replace')}
        </button>
      )}
      <BarButton
        label={say('spreadsheet.find.close')}
        onClick={find.close}
      >
        ×
      </BarButton>
    </>
  )
}

function FindBar({
  find,
  say,
  opener,
}: {
  readonly find: SheetFind
  readonly say: Say
  readonly opener: RefObject<HTMLButtonElement | null>
}): ReactElement {
  const box = useRef<HTMLInputElement | null>(null)
  useEffect(() => box.current?.focus(), [])
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' && event.key !== 'Escape') return
    event.preventDefault()
    if (event.key === 'Escape') find.close()
    else find.step(event.shiftKey ? -1 : 1)
  }
  return (
    <div
      role="search"
      className={BAR}
    >
      <input
        ref={box}
        aria-label={say('spreadsheet.find.label')}
        className={`${FIELD} w-40`}
        value={find.text}
        onChange={(event) => find.setText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <span
        aria-live="polite"
        className="text-muted-foreground px-1 text-xs"
      >
        {countOf(find, say)}
      </span>
      <FindBarButtons {...{ find, say, opener }} />
    </div>
  )
}

export default function SheetFindReplace(props: FindReplaceProps): ReactElement {
  const say = sayOf(props.strings)
  const find = useSheetFindState(props.find)
  const opener = useRef<HTMLButtonElement | null>(null)
  return (
    <>
      <FindBar {...{ find: find, say, opener }} />
      {find.replacing && <ReplaceDialog {...{ find: find, say, opener, prefill: props.prefill }} />}
    </>
  )
}
