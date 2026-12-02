/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { ReadStateGateSchema } from '../../read-state-gate'
import { MenuItemSchema } from '../../shared-schemas'
import { coreFields } from '../modules/core'
import { i18nFields } from '../modules/i18n'
import { visibilityFields } from '../modules/visibility'

export const DropdownMenuTypeLiteral = Schema.Literal('dropdown-menu')

/**
 * A dropdown-menu row: every `MenuItemSchema` key, plus the two read gates a
 * button takes (`hiddenWhenRead`, `disabledWhenRead`, see `read-state-gate.ts`).
 *
 * ─── WHY ON A DROPDOWN-MENU ROW, AND NOT ON EVERY MENU ROW ────────────────
 *
 * A dropdown menu is where a toolbar's buttons go when they are gathered
 * behind « More », and an item that replaces a button must keep the holds the
 * button had: Export CSV out of the menu while the grid is empty, Import CSV
 * unchoosable while the grid's read fails. A context menu opens on a record and
 * a menubar is application chrome; neither stands in for a toolbar button, so
 * their rows stay on the shared `MenuItemSchema` and refuse the keys at boot
 * rather than accept a gate nothing would honour.
 *
 * ─── A MENU LEFT WITH NOTHING TO OFFER ─────────────────────────────────────
 *
 * When every choosable row of the menu is hidden by its read gate, the menu
 * draws no trigger at all: a « More » that opens on nothing, or on separators
 * and headings alone, is a dead control. A row that is only DISABLED still
 * counts as offered, so the trigger stays and the row reads as unavailable.
 * An item with no gate is unchanged.
 *
 * The same page rule that checks a button's gates checks these, and refuses
 * them on a sub-menu row, where nothing would apply them: a gate naming a
 * source the page does not hold is refused at startup too
 * (`read-state-gate-validation.ts`).
 */
const DropdownMenuItemSchema = Schema.Struct({
  ...MenuItemSchema.fields,
  hiddenWhenRead: Schema.optional(
    ReadStateGateSchema.annotate({
      title: 'Hidden When Read',
      description:
        "Leaves this row out of the menu while the named data component (`table`, `kanban`, `list`, `kpi`, `chart` or `message-scroller`), or those on the named shared-filter channel, are in one of the listed read states, and puts it back without a reload once a later read leaves them. When every choosable row of the menu is left out this way, the menu draws no trigger. Decided in the browser after each read, so it is not a permission: use `visibility` on the menu for who may see it. Omit to keep the row whatever the page has read. A top-level row only: on a row inside a sub-menu (`children`) it is refused at startup; gate the sub-menu's own row instead, which hides or disables the whole sub-menu.",
      examples: [{ channel: 'invoices', state: 'empty' }],
    })
  ),
  disabledWhenRead: Schema.optional(
    ReadStateGateSchema.annotate({
      title: 'Disabled When Read',
      description:
        "Keeps this row in the menu but makes it impossible to choose while the named data component (`table`, `kanban`, `list`, `kpi`, `chart` or `message-scroller`), or those on the named shared-filter channel, are in one of the listed read states, as `disabled` does; a later read that leaves those states enables it again without a reload. Combines with `disabled`: the row is disabled while either holds. Omit to keep the row choosable whatever the page has read. A top-level row only: on a row inside a sub-menu (`children`) it is refused at startup; gate the sub-menu's own row instead, which hides or disables the whole sub-menu.",
      examples: [{ channel: 'invoices', state: 'failed' }],
    })
  ),
}).annotate({
  title: 'Dropdown Menu Item',
  description:
    'A single row of a dropdown menu: every menu-item key, plus `hiddenWhenRead` and `disabledWhenRead`, the read gates a button takes.',
})

/** @public */
export type DropdownMenuItem = Schema.Schema.Type<typeof DropdownMenuItemSchema>

export const dropdownMenuFields = {
  ...coreFields,
  ...visibilityFields,
  ...i18nFields,
  triggerLabel: Schema.optional(
    Schema.String.annotate({
      defaultNote: 'Menu',
      description: 'Text displayed on the trigger button. Defaults to "Menu" if omitted.',
    })
  ),
  popupVariant: Schema.optional(
    Schema.Literals(['default', 'inverted']).annotate({
      description:
        'Visual tone of the dropdown popup surface. "inverted" renders a dark surface with light text so the menu matches a near-black primary CTA trigger; "default" (or omitted) keeps the light surface.',
    })
  ),
  /**
   * When true, the dropdown trigger opens on pointer hover (in addition to
   * click). Click always still opens/closes the menu; hover is purely additive.
   * The pointer can travel from the trigger into the open popup without the menu
   * closing.
   */
  openOnHover: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Open the dropdown trigger on pointer hover in addition to click (click still opens/closes; the pointer may travel from the trigger into the open popup without it closing).',
    })
  ),
  menuItems: Schema.optional(
    Schema.Array(DropdownMenuItemSchema).pipe(
      Schema.annotate({ description: 'Menu items for dropdown-menu' }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
} as const
