/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What ONE row of a menu IS — types only, no rendering.
 *
 * Split out of `menu-island.tsx` so that island file stays under the per-island
 * `max-lines` cap, which it crossed when
 * `dropdown-menu` became a container type and grew a composed trigger.
 */

/** A row's read gate (`ReadStateGateSchema`): the data component or channel, and its states. */
export interface MenuReadGate {
  readonly component?: string
  readonly channel?: string
  readonly state: string | readonly string[]
}

/** Popup tone axis (`popupVariant` schema field) — mirrors `MenuSurface`. */
export type MenuSurface = 'default' | 'inverted'

/** The toast an automation's `onSuccess` / `onError` slot declares. */
interface MenuActionOutcome {
  readonly navigate?: string
  /** Close the dialog or drawer holding the menu once the action succeeds. */
  readonly close?: boolean
  readonly toast?: { readonly message?: string; readonly variant?: string }
}

/**
 * A menu item's config `action` (a subset of the shared `ActionSchema`). Every
 * type the menu runs is honoured: `navigate` draws the row as a link, `auth`
 * `method: logout` signs out, and `toast`, `automation` and `fetch` run when the
 * row is picked (`menu-item-actions.ts`), as they would from a button. A run
 * of `theme` rows is one radio group checked on the reader's current theme
 * (`menu-radio-entries.tsx`).
 */
export interface MenuItemAction {
  readonly type?: string
  readonly method?: string
  readonly path?: string
  /** `navigate`: open the path in a new tab (a print document's row). */
  readonly openInNewTab?: boolean
  /** `toast`: the message, its variant and how long it stays. */
  readonly message?: string
  readonly variant?: string
  readonly duration?: number
  /** `automation`: the automation pressed, its input, and whether to await the run. */
  readonly name?: string
  readonly inputData?: Readonly<Record<string, unknown>>
  readonly await?: boolean
  readonly onSuccess?: MenuActionOutcome
  readonly onError?: MenuActionOutcome
  /** `theme`: the colour theme the row sets — `light`, `dark` or `system`. */
  readonly value?: string
  /** `openDialog`: the verb, and the id of the dialog the row opens. */
  readonly action?: string
  readonly component?: string
  /** `openImport` and `print`: the id of the hidden button the page carries for the row. */
  readonly trigger?: string
}

export interface MenuItem {
  readonly label?: string
  readonly icon?: string
  /**
   * Server-resolved geometry for {@link MenuItem.icon}, produced by
   * `buildDropdownMenuProps` and serialized into `data-island-props`. It is what
   * lets the island draw a config-named icon WITHOUT bundling lucide's ~2,000
   * icon set — see `@/presentation/utils/lucide-glyph`. Absent on the
   * React-composed path (`admin-operator-menu`), which passes no icons.
   */
  readonly iconNode?: unknown
  readonly shortcut?: string
  readonly disabled?: boolean
  readonly separator?: boolean
  /** Rows sharing this name in a run are radio items of one group. */
  readonly radioGroup?: string
  /** The row is a group heading, not a menu item. */
  readonly heading?: boolean
  readonly variant?: 'default' | 'destructive'
  /**
   * Classes of the row's own, set by the server for a row a screen width
   * leaves out (a breadcrumb's menu draws its phone-only crumbs `md:hidden`).
   */
  readonly className?: string
  /**
   * Makes this row a TOGGLE, starting in the state it names.
   *
   * One literal key rather than a `toggle: true` + `checked: boolean` pair,
   * because a menu item has no `type` of its own: which kind of row it is comes
   * from which keys are present, so the key that selects the kind has to carry
   * the state too (see `shared-schemas.ts`).
   *
   * The value is where the switch STARTS, not a binding — the state lives in
   * the reader's browser and nothing is written when they flip it,
   * which is why the live row is UNCONTROLLED (`defaultChecked`).
   */
  readonly toggle?: 'checked' | 'unchecked'
  /** Action triggered when the item is activated. */
  readonly action?: MenuItemAction
  /** `dropdown-menu` rows: left out while the read the gate follows is in its states. */
  readonly hiddenWhenRead?: MenuReadGate
  /** `dropdown-menu` rows: kept but not choosable while the gate holds. */
  readonly disabledWhenRead?: MenuReadGate
  /**
   * The row's sub-menu: its rows open beside it (`menu-rows.tsx`). Inert on
   * a divider, a heading or a toggle row, each of which wins over it.
   */
  readonly children?: readonly MenuItem[]
}
