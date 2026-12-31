/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui dialog and button (https://ui.shadcn.com), registry commit 3464245c4513b7998b1d11fa9c67b71cc1534dc7.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

/**
 * A record sheet's Share dialog, loaded by the sheet the first time its Share
 * button is pressed: a native `<dialog>` opened modal (the focus held inside,
 * Escape closing it), which shares the record with an address or a declared
 * group at a level and until a date, and lists, changes and removes the
 * record's shares. Every answer the routes give is drawn where it concerns:
 * a refusal under its field, a not-found as the one line saying the caller no
 * longer has access, and nothing is stored by a refused request.
 *
 * It imports no value the island imports, so loading it adds one chunk and
 * splits none: the toast and the words come in its props.
 */

import { useEffect, useRef, type ReactElement } from 'react'
import { useShareActions } from './record-drawer-share-actions'
import { ShareForm } from './record-drawer-share-form'
import { OUTLINE, PeopleWithAccess, type Levels, type Say } from './record-drawer-share-people'
import type { ShareList } from './record-drawer-share-requests'

export interface ShareDialogProps {
  readonly table: string
  readonly recordId: string
  /** The record's label, as the sheet names it. */
  readonly label: string
  readonly words: Readonly<Record<string, string>>
  /** Every level's name, in order. */
  readonly levelNames: Readonly<Record<string, string>>
  readonly groups: readonly string[]
  /** The list the Share button's probe read. */
  readonly initial: ShareList
  readonly closeLabel: string
  readonly toast: (message: string) => void
  /** The caller removed the share she reads the record through. */
  readonly onLostAccess: () => void
  readonly onClose: () => void
}

const LEVELS = ['view', 'comment', 'edit', 'full'] as const

/** The levels up to `maxLevel`, the highest the caller may give; none without one. */
const levelsUpTo = (maxLevel: string | undefined): readonly string[] =>
  LEVELS.slice(0, LEVELS.indexOf(maxLevel as (typeof LEVELS)[number]) + 1)

const DIALOG =
  'm-auto w-[calc(100%-2rem)] max-w-sm rounded-xl border-0 bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 backdrop:bg-foreground/10 backdrop:backdrop-blur-xs'

const sayOf =
  (words: Readonly<Record<string, string>>): Say =>
  (key, vars = {}) =>
    (words[key] ?? key).replace(/\{(\w+)\}/g, (whole, name: string) =>
      Object.hasOwn(vars, name) ? (vars[name] ?? whole) : whole
    )

/**
 * Escape closes this dialog alone, wherever the focus is: the sheet under it
 * listens for Escape on the document, so the key is taken before it gets
 * there, and the dialog closes itself.
 */
function useEscapeClosesThisDialog(ref: { readonly current: HTMLDialogElement | null }): void {
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || ref.current?.open !== true) return
      event.stopPropagation()
      event.preventDefault()
      ref.current.close()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [ref])
}

/** The dialog's title, the line under it, and the line a lost access shows. */
function DialogHead(props: {
  readonly titleId: string
  readonly say: Say
  readonly label: string
  readonly lost: boolean
}): ReactElement {
  const { say } = props
  return (
    <div className="grid gap-2">
      <h2
        id={props.titleId}
        className="text-base leading-none font-medium break-words"
      >
        {say('title', { label: props.label })}
      </h2>
      <p className="text-muted-foreground">{say('intro')}</p>
      {props.lost ? (
        <p
          role="alert"
          className="text-destructive"
        >
          {say('lostAccess')}
        </p>
      ) : null}
    </div>
  )
}

export default function ShareDialog(props: ShareDialogProps): ReactElement {
  const say = sayOf(props.words)
  const ref = useRef<HTMLDialogElement | null>(null)
  const actions = useShareActions(props, say)
  const levels: Levels = levelsUpTo(actions.list.maxLevel).map((level) => [
    level,
    props.levelNames[level] ?? level,
  ])
  const disabled = actions.lost
  useEscapeClosesThisDialog(ref)

  useEffect(() => {
    if (ref.current?.open === false) ref.current.showModal()
  }, [])

  const titleId = `share-${props.recordId}-title`
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      data-slot="dialog-content"
      className={DIALOG}
      onClose={props.onClose}
    >
      <div className="grid gap-4">
        <DialogHead {...{ titleId, say, label: props.label, lost: actions.lost }} />
        {actions.list.canShare && levels.length > 0 ? (
          <ShareForm
            {...{ say, levels, disabled, refusals: actions.refusals, onShare: actions.onShare }}
            busy={actions.busy}
            groups={props.groups}
          />
        ) : null}
        <PeopleWithAccess
          {...{ say, levels, onLevel: actions.onLevel, onRemove: actions.onRemove }}
          disabled={disabled || actions.busy}
          levelNames={props.levelNames}
          shares={actions.list.shares}
        />
        <div className="flex justify-end">
          <button
            type="button"
            className={OUTLINE}
            onClick={() => ref.current?.close()}
          >
            {props.closeLabel}
          </button>
        </div>
      </div>
    </dialog>
  )
}
