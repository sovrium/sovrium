/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import { CrudFieldShell } from './crud-field-shell'
import { controlStateAttributes } from './crud-form-typed-input'
import type { SkeletonFieldDef } from './crud-form-skeleton'

/** The words a stored checkbox value is ticked by, on either engine (SQLite keeps `1`). */
const TICKED: ReadonlySet<string> = new Set(['true', '1', 'on', 'yes'])

/**
 * The skeleton of a checkbox column: a real checkbox (a `switch` under
 * `control: switch`), ticked as stored, after a companion value saying `false`.
 *
 * HTML posts nothing for an unticked box, so without the companion a form
 * posted with no script could never untick one: the route cannot tell a box
 * the reader unticked from one the form never drew. A ticked box posts its
 * `true` after the companion, and the route keeps the last value. A disabled
 * box posts nothing, and draws no companion: its stored value stays.
 */
export function renderCheckboxSkeleton(field: SkeletonFieldDef, value: string): ReactElement {
  const ticked = TICKED.has(value.trim().toLowerCase())
  if (field.readOnly === true) return renderReadOnlyCheckbox(field, ticked)
  return (
    <CrudFieldShell
      key={field.name}
      field={field}
    >
      {field.disabled !== true && (
        <input
          type="hidden"
          name={field.name}
          value="false"
        />
      )}
      <input
        type="checkbox"
        name={field.name}
        value="true"
        {...(field.control === 'switch' && { role: 'switch' })}
        defaultChecked={ticked}
        {...controlStateAttributes(field)}
      />
    </CrudFieldShell>
  )
}

/**
 * A `readOnly` checkbox, which cannot be changed without a script either. A
 * native box toggles on any click, disabled or not, until a script undoes it,
 * so the skeleton draws a disabled box that is no input; the stored value is
 * posted as it is, by a hidden input.
 */
function renderReadOnlyCheckbox(field: SkeletonFieldDef, ticked: boolean): ReactElement {
  return (
    <CrudFieldShell
      key={field.name}
      field={field}
    >
      {field.disabled !== true && (
        <input
          type="hidden"
          name={field.name}
          value={String(ticked)}
        />
      )}
      <span
        role={field.control === 'switch' ? 'switch' : 'checkbox'}
        aria-checked={ticked}
        aria-disabled="true"
        aria-label={field.displayLabel ?? field.name}
        className={READ_ONLY_BOX_CLASS}
      >
        {ticked ? '✓' : ''}
      </span>
    </CrudFieldShell>
  )
}

const READ_ONLY_BOX_CLASS =
  'inline-flex size-4 items-center justify-center rounded-sm border border-input bg-muted text-xs leading-none opacity-70 cursor-not-allowed'
