/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an editable drawer's choice controls offer — see
 * `record-drawer-choice-input.tsx`.
 */

import { fieldWidgetOf } from '@/presentation/design/field-type-behavior'

/** One choice of a drawer select: the value written and the text shown. */
export interface DrawerChoice {
  readonly value: string
  readonly label: string
}

/** Field types an editable drawer offers as a choice of options. */
const OPTION_FIELD_TYPES: ReadonlySet<string> = new Set(['single-select', 'status'])

/**
 * Whether an editable entry holds several people: drawn with the people picker
 * the grid's cell editor uses (`record-drawer-people-input.tsx`), never a select.
 */
export const isPeopleField = (field: {
  readonly type: string
  readonly allowMultiple?: boolean
}): boolean => field.type === 'user' && field.allowMultiple === true

/** Whether an editable entry is a choice of its declared options rather than a text box. */
export const isChoiceField = (field: {
  readonly type: string
  readonly options?: ReadonlyArray<DrawerChoice>
}): boolean => OPTION_FIELD_TYPES.has(field.type) && field.options !== undefined

/**
 * Whether an editable entry is a single-valued link the drawer offers as a
 * picker of named records (see `record-drawer-link-input.tsx`) — the SSR host
 * resolves `relatedTable` only for such a link.
 */
export const isLinkField = (field: {
  readonly type: string
  readonly relatedTable?: string
  readonly allowMultiple?: boolean
}): boolean =>
  field.type === 'relationship' && field.relatedTable !== undefined && field.allowMultiple !== true

/** Widgets the sheet draws with the form's own control. */
const FORM_WIDGETS: ReadonlySet<string> = new Set([
  'rating',
  'multi-select',
  'datetime',
  'rich-text',
  'code',
])

/** Whether an entry is drawn by the form's own control rather than the sheet's box. */
export const isFormControlEntry = (field: {
  readonly type: string
  readonly allowMultiple?: boolean
}): boolean =>
  FORM_WIDGETS.has(fieldWidgetOf(field.type)) ||
  (field.type === 'relationship' && field.allowMultiple === true)
