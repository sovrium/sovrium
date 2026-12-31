/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The marks a read-only drawer draws for a value the grid draws as more than
 * text: a chosen option as a badge in its option colour, a person as an avatar
 * beside the name, a checkbox as a check the reader cannot toggle.
 *
 * They wear the grid cell's own class recipes, and an option badge its paint
 * resolved on the server as the grid's pill paints it, so one value reads the
 * same in the cell and in the drawer. The colour arithmetic stays on the
 * server: the drawer receives a finished `value → paint` map.
 */

import { deriveInitials } from '@/presentation/design/avatar-initials'
import {
  computeStatusPillClasses,
  computeUserAvatarClasses,
  computeUserNameClasses,
  computeUserPillClasses,
} from '@/presentation/design/cell-affordances-default-classes'
import { readsAsTrue } from '../runtime/cell-value-semantics'
import type { OptionChipPaint } from '@/presentation/design/option-chip-paint'
import type { ReactElement } from 'react'

/** A chosen option as the grid's badge, painted in its option colour when it has one. */
export function OptionBadge({
  value,
  paint,
}: {
  readonly value: string
  readonly paint: OptionChipPaint | undefined
}): ReactElement {
  return (
    <span
      data-component-type="badge"
      className={computeStatusPillClasses()}
      style={paint?.style}
    >
      {paint?.dot && (
        <span
          data-badge-dot=""
          className={paint.dot.className}
          style={paint.dot.style}
        />
      )}
      {value}
    </span>
  )
}

/**
 * A person as the grid draws one: an avatar of their initials beside the name.
 * The initials are drawn by CSS from `data-initials`, not as text, so a control
 * named by its content (the sheet's people picker) shows exactly the names its
 * accessible name holds, never "AO Ama Owusu" against "Ama Owusu".
 *
 * A chip `separated` from the next one ends its name with a comma only a
 * screen reader hears: CSS content with nothing to draw and "," as its
 * alternative text, inline so the name reads "Ines Moreau, Malo Garnier".
 */
export function UserChip({
  name,
  separated = false,
}: {
  readonly name: string
  readonly separated?: boolean
}): ReactElement {
  return (
    <span className={computeUserPillClasses()}>
      <span
        aria-hidden="true"
        data-component-type="avatar"
        data-initials={deriveInitials(name) || '?'}
        className={`${computeUserAvatarClasses()} before:content-[attr(data-initials)]`}
      />
      <span
        className={
          separated
            ? `${computeUserNameClasses()} after:content-[''_/_',']`
            : computeUserNameClasses()
        }
      >
        {name}
      </span>
    </span>
  )
}

/** A checkbox value as a check mark the reader cannot toggle — never the word `true`. */
export function ReadOnlyCheck({
  value,
  label,
}: {
  readonly value: unknown
  readonly label: string
}): ReactElement {
  return (
    <input
      type="checkbox"
      data-component-type="checkbox"
      aria-label={label}
      checked={readsAsTrue(value)}
      disabled
      readOnly
      className="accent-primary h-4 w-4"
    />
  )
}
