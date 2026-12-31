/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Adapted from shadcn/ui native-select, input and button (https://ui.shadcn.com), registry commit 3464245c4513b7998b1d11fa9c67b71cc1534dc7.
 * Copyright (c) 2023 shadcn. MIT License: licenses/MIT-shadcn-ui.txt
 */

/**
 * « People with access », drawn only inside the Share dialog: one list item
 * per share, its person's name and address (or the group's name and the word
 * Group), its level as a select the caller may change, its end date, and
 * Remove. With none, one line says so.
 */

import { useId, type ReactElement } from 'react'
import type { ListedShare } from './record-drawer-share-requests'

export const SELECT =
  'h-8 min-w-0 rounded-lg border border-input bg-transparent px-2.5 py-1 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30'
export const OUTLINE =
  'inline-flex h-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background px-2.5 text-sm font-medium whitespace-nowrap outline-none select-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 dark:border-input dark:bg-input/30 dark:hover:bg-input/50'

/** The dialog's words: `say('remove')` reads `share.remove`, with its `{name}` filled. */
export type Say = (key: string, vars?: Readonly<Record<string, string>>) => string

/** The levels in order, each with its name. */
export type Levels = ReadonlyArray<readonly [string, string]>

/** Who a share names: the person's name and address, or the group's name and the word Group. */
function RecipientName({
  share,
  say,
}: {
  readonly share: ListedShare
  readonly say: Say
}): ReactElement {
  const { recipient } = share
  const until =
    share.expiresAt === null
      ? undefined
      : say('untilDate', { date: new Date(share.expiresAt).toLocaleDateString() })
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <span className="font-medium break-words">{recipient.name}</span>
      <span className="text-muted-foreground break-all">
        {recipient.kind === 'user' ? recipient.email : say('groupWord')}
      </span>
      {until === undefined ? null : <span className="text-muted-foreground">{until}</span>}
    </div>
  )
}

function PersonRow({
  share,
  say,
  levels,
  levelNames,
  disabled,
  onLevel,
  onRemove,
}: {
  readonly share: ListedShare
  readonly say: Say
  readonly levels: Levels
  /** Every level's name, for a share held above what the caller may give. */
  readonly levelNames: Readonly<Record<string, string>>
  readonly disabled: boolean
  readonly onLevel: (share: ListedShare, level: string) => void
  readonly onRemove: (share: ListedShare) => void
}): ReactElement {
  // A level above what the caller may give stays shown, as the share holds it.
  const options = levels.some(([level]) => level === share.level)
    ? levels
    : [...levels, [share.level, levelNames[share.level] ?? share.level] as const]
  return (
    <li className="flex flex-wrap items-center gap-2 py-2">
      <RecipientName {...{ share, say }} />
      <select
        aria-label={say('accessFor', { name: share.recipient.name })}
        className={SELECT}
        value={share.level}
        // Only the share's sharer, or an admin, may change its level; anyone listing may remove it.
        disabled={disabled || share.canChange === false}
        onChange={(event) => onLevel(share, event.target.value)}
      >
        {options.map(([level, name]) => (
          <option
            key={level}
            value={level}
          >
            {name}
          </option>
        ))}
      </select>
      <button
        type="button"
        className={OUTLINE}
        disabled={disabled}
        onClick={() => onRemove(share)}
      >
        {say('remove')}
      </button>
    </li>
  )
}

/** The record's shares, under their heading. */
export function PeopleWithAccess(props: {
  readonly shares: readonly ListedShare[]
  readonly say: Say
  readonly levels: Levels
  readonly levelNames: Readonly<Record<string, string>>
  readonly disabled: boolean
  readonly onLevel: (share: ListedShare, level: string) => void
  readonly onRemove: (share: ListedShare) => void
}): ReactElement {
  const headingId = useId()
  const { shares, ...row } = props
  return (
    <section className="grid gap-1">
      <h3
        id={headingId}
        className="font-medium"
      >
        {props.say('people')}
      </h3>
      {shares.length === 0 ? (
        <p className="text-muted-foreground">{props.say('none')}</p>
      ) : (
        <ul
          aria-labelledby={headingId}
          className="divide-y"
        >
          {shares.map((share) => (
            <PersonRow
              key={share.id}
              share={share}
              {...row}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
