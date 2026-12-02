/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { controlReachRules } from '@/infrastructure/css/theme/control-reach-rules'
import {
  BUTTON_H,
  CONTROL_H,
  rule,
  where,
  whereThen,
} from '@/infrastructure/css/theme/control-scale-selectors'
import { V1_THEME_REGISTRATIONS } from '@/infrastructure/css/theme/default-theme-layer'
import type { Design } from '@/domain/models/app/design'
import type { ButtonSizeSchema } from '@/domain/models/app/pages/components/button-variant'

/**
 * The block that lets the density ladder size the controls, under
 * `design.density.controls: scaled`.
 *
 * ## Why custom properties on the control, never a changed recipe
 *
 * The utility candidates of every app are harvested from the engine's own
 * source, so changing one class string in one recipe changes every app's
 * stylesheet. The recipes therefore stay byte-for-byte as they are, and this
 * block re-bases the variables they already read, on the control itself:
 *
 *  - the spacing unit, and every named step of the engine's spacing scale, are
 *    re-based on a "control unit" (an eighth of the step's `controlH` for an
 *    ordinary control, a seventh of its `buttonH` for a small one and for a
 *    menu item), so a recipe measuring eight units draws exactly `controlH`;
 *  - the engine ladder's small text sizes point at the declared `body` and
 *    `bodySmall` steps of `design.typeScale`, each line only when its step is
 *    declared.
 *
 * Every selector is wrapped in `:where()`, so a class an author adds still
 * wins, and none reaches inside `[data-design-app-scope]`, the design-system
 * specimen area, which draws another app's scale.
 *
 * ## Where it sits
 *
 * In the utilities layer, emitted after the engine's own utilities: two rules
 * here are declarations of properties, not of variables (the minimum heights,
 * and the small button's literal label size), and they must sit after the
 * utilities they answer.
 *
 * ## The invariant
 *
 * The empty string unless `scaled` is declared, so an app that does not opt in
 * is served the stylesheet it was served before this block existed. Nothing
 * authored reaches the block but the presence of two type-scale steps: every
 * length it carries is a `var()` of a value `design.density` and
 * `design.typeScale` already validate and emit.
 *
 * Takes no scope selector: nothing would call it with one yet.
 */

/**
 * A custom-property name, assembled from pieces. The candidate scan reads this
 * file, and a whole new property name spelled here would enter the candidate
 * set of every app; the pieces are names the scan already holds.
 */
const cssVar = (...parts: readonly string[]): string => parts.join('')

/** The length one spacing step measures inside a scaled control. */
const UNIT = cssVar('--sv-', 'control', '-unit')

/** A type-scale step's size, and its leading. */
const stepSize = (step: string): string => cssVar('--text-', step)
const stepLeading = (step: string): string => cssVar('--text-', step, '--line-height')

/** The small button sizes, a seventh of `buttonH` per unit: the schema's names, so a renamed size fails the build. */
const SMALL_SIZES: ReadonlyArray<typeof ButtonSizeSchema.Type> = ['sm', 'xs', 'icon-sm', 'icon-xs']
const SMALL_BUTTON_SIZES = SMALL_SIZES.map((size) => `[data-size=${size}]`).join(',')

/**
 * The table toolbar's controls: small buttons raised to the 32px of the search
 * box beside them (`h-8`), and the grid's View trigger drawn there with the same
 * recipe. Keyed on the raised height class, so they are measured as the
 * ordinary controls they stand level with, and a small button still drawn at
 * its own height stays small.
 */
const TOOLBAR_HEIGHT = '.h-8'
const TOOLBAR_CONTROLS = [
  `[data-slot=button][data-size=sm]${TOOLBAR_HEIGHT}`,
  `[data-slot=data-table-view-options]${TOOLBAR_HEIGHT}`,
] as const

/** Controls measured in eighths of `controlH`. */
const ORDINARY_CONTROLS = [
  `[data-slot=button]:not(${SMALL_BUTTON_SIZES})`,
  '[data-slot=input]',
  '[data-slot=textarea]',
  '[data-slot=input-group]',
  '[data-slot=native-select]:not([data-size=sm])',
  '[data-slot=select-trigger]:not([data-size=sm])',
  '[data-slot=combobox-trigger]',
  '[data-slot=command-input]',
  '[data-slot=checkbox]',
  '[data-slot=radio-group-item]',
  '[data-slot=pagination-link]',
  '[data-slot=alert-dialog-cancel]',
  '[data-slot=alert-dialog-action]',
  '[data-slot=dropdown-menu-trigger]',
  '[data-slot=navigation-menu-trigger]',
  '[data-slot=sidebar-menu-button]:not([data-size=sm])',
  '[data-slot=tabs-trigger]',
  // A sign-in form's fields carry the input recipe under no field slot
  'input[data-component-type=input]',
  // A record sheet's or a form's number field carries the same recipe as its
  // text field, under the number-input type (the island's own field is a group)
  'input[data-component-type=number-input]',
  // A search box's wrapper, so a height an author gave it in steps stays its field's
  '[data-slot=search-input]',
  // A popover's trigger is the button it was declared with, and carries that
  // button's size; one with no size (its first child is not a button) is no
  // button recipe, and the block leaves it alone
  `[data-slot=popover-trigger][data-size]:not(${SMALL_BUTTON_SIZES})`,
  ...TOOLBAR_CONTROLS,
] as const

/** Small controls, measured in sevenths of `buttonH`, their text at `bodySmall`. */
const SMALL_CONTROLS = [
  `[data-slot=button]:is(${SMALL_BUTTON_SIZES}):not([data-size=sm]${TOOLBAR_HEIGHT})`,
  '[data-slot=native-select][data-size=sm]',
  '[data-slot=select-trigger][data-size=sm]',
  '[data-slot=sidebar-menu-button][data-size=sm]',
  '[data-slot=sidebar-menu-sub-button]',
  // Drawn with the small recipe under their own anatomy slots (the View
  // trigger in a bottom bar; in the toolbar it is a toolbar control)
  `[data-slot=data-table-view-options]:not(${TOOLBAR_HEIGHT})`,
  '[data-slot=reorderable-list-handle]',
  `[data-slot=popover-trigger]:is(${SMALL_BUTTON_SIZES})`,
] as const

/**
 * The buttons a toast draws with no button recipe (its action or Retry, and its
 * dismiss control): no re-based unit reaches them, so they are given a hit
 * area of at least `buttonH`, the dismiss control as wide as it is high.
 */
const TOAST_BUTTONS = ['[data-toast-action]', '[data-toast-dismiss]'] as const
const TOAST_DISMISS = ['[data-toast-dismiss]'] as const

/** The anatomy slots that may carry the small button's literal label class. */
const SMALL_LABEL_SLOTS = [
  '[data-slot=button]',
  '[data-slot=data-table-view-options]',
  '[data-slot=popover-trigger]',
  // An input group's buttons, an assistant's Send among them
  '[data-slot=input-group-button]',
] as const

/** Menu items: sevenths of `buttonH`, their text at `body`, at least `buttonH` high. */
const MENU_ITEMS = [
  '[data-slot=dropdown-menu-item]',
  '[data-slot=dropdown-menu-sub-trigger]',
  '[data-slot=context-menu-item]',
  '[data-slot=menubar-item]',
  '[data-slot=select-item]',
  '[data-slot=combobox-item]',
  '[data-slot=command-item]',
  '[data-slot=navigation-menu-link]',
] as const

/**
 * The date and date-range pickers' trigger. Its recipe is nine spacing steps
 * high, so it is measured in ninths of `controlH`: it then draws exactly
 * `controlH` and stands level with the fields beside it.
 */
const DATE_TRIGGERS = ['[data-slot=date-picker-trigger]'] as const

/** The tab trigger, at least `controlH` high. */
const TABS = ['[data-slot=tabs-trigger]'] as const

/**
 * An item of a grid read as items: one control (the row's open button covers
 * it), at least `buttonH` high, its lines centred when they stack in a column.
 */
const GRID_ITEMS = ['[data-table-phone-row]'] as const
const STACKED_GRID_ITEMS = ['[data-table-phone-row].flex-col'] as const

/** The unit of an ordinary control, of a small one, and of a date trigger. */
const ORDINARY_UNIT = `calc(${CONTROL_H}/8)`
const SMALL_UNIT = `calc(${BUTTON_H}/7)`
const DATE_TRIGGER_UNIT = `calc(${CONTROL_H}/9)`

/**
 * The named numeric steps of the engine's spacing scale, read off the theme
 * registrations so a step added there is re-based here too. `0` and `px` are
 * absolute and stay so.
 *
 * Exported for the unit test, which pins the list.
 */
export const CONTROL_SPACING_STEPS: readonly string[] = [
  ...V1_THEME_REGISTRATIONS.matchAll(/--spacing-(\d+(?:-5)?):/g),
]
  .map((match) => match[1] ?? '')
  .filter((step) => step !== '' && step !== '0')

/** `2-5` → `2.5`. */
const stepMultiplier = (step: string): string => step.replace('-', '.')

/** The re-based spacing declarations every scaled control carries. */
const spacingDeclarations = (): readonly string[] => [
  `--spacing: var(${UNIT});`,
  ...CONTROL_SPACING_STEPS.map(
    (step) => `--spacing-${step}: calc(var(${UNIT})*${stepMultiplier(step)});`
  ),
]

/** The two type-scale steps control text may read. */
type ControlTextStep = 'body' | 'bodySmall'

/** Point engine ladder sizes at one declared step, with its leading when declared. */
const textDeclarations = (
  sizes: readonly string[],
  step: ControlTextStep,
  design: Design
): readonly string[] => {
  const declared = design.typeScale?.steps?.[step]
  if (declared === undefined) return []
  return sizes.flatMap((size) => [
    `${stepSize(size)}: var(${stepSize(step)});`,
    ...(declared.lineHeight === undefined
      ? []
      : [`${stepLeading(size)}: var(${stepLeading(step)});`]),
  ])
}

/**
 * The small button's label, which its recipe spells as a fixed `0.8rem` no
 * variable reaches. Keyed on that literal class, so it applies exactly when
 * the recipe's class survived the merge: an author's font size on the button
 * removes the class, and the rule then matches nothing.
 *
 * Any button size: the table toolbar raises small buttons to the ordinary
 * control height and keeps their small label, so they are ordinary controls by
 * height and still carry the literal. The grid's View trigger and a popover's trigger
 * carry it under their own anatomy slots.
 */
const smallButtonLabelRule = (design: Design): readonly string[] => {
  const declared = design.typeScale?.steps?.bodySmall
  if (declared === undefined) return []
  // The class suffix goes on each selector, outside its `:where`
  return rule(whereThen(SMALL_LABEL_SLOTS, '.text-\\[0\\.8rem\\]'), [
    `font-size: var(${stepSize('bodySmall')});`,
    ...(declared.lineHeight === undefined
      ? []
      : [`line-height: var(${stepLeading('bodySmall')});`]),
  ])
}

/**
 * Generate the control-sizing block for `design.density.controls: scaled`.
 *
 * @param design - the authored `design`.
 * @returns the block, or `''` unless the app asks for scaled controls.
 */
export function generateControlScaleLayer(design?: Design): string {
  if (design?.density?.controls !== 'scaled') return ''
  const ordinaryText = [
    ...textDeclarations(['sm', 'base'], 'body', design),
    ...textDeclarations(['xs', '2xs'], 'bodySmall', design),
  ]
  const smallText = textDeclarations(['sm', 'base', 'xs', '2xs'], 'bodySmall', design)
  const rules = [
    ...rule(where(ORDINARY_CONTROLS), [`${UNIT}: ${ORDINARY_UNIT};`]),
    ...rule(where([...SMALL_CONTROLS, ...MENU_ITEMS]), [`${UNIT}: ${SMALL_UNIT};`]),
    ...rule(where(DATE_TRIGGERS), [`${UNIT}: ${DATE_TRIGGER_UNIT};`]),
    ...rule(
      where([...ORDINARY_CONTROLS, ...SMALL_CONTROLS, ...MENU_ITEMS, ...DATE_TRIGGERS]),
      spacingDeclarations()
    ),
    ...rule(where([...ORDINARY_CONTROLS, ...MENU_ITEMS, ...DATE_TRIGGERS]), ordinaryText),
    ...rule(where(SMALL_CONTROLS), smallText),
    ...rule(where(MENU_ITEMS), [`min-height: ${BUTTON_H};`]),
    ...rule(where(TOAST_BUTTONS), [`min-height: ${BUTTON_H};`]),
    ...rule(where(TOAST_DISMISS), [`min-width: ${BUTTON_H};`]),
    ...rule(where(TABS), [`min-height: ${CONTROL_H};`]),
    ...rule(where(GRID_ITEMS), [`min-height: ${BUTTON_H};`]),
    ...rule(where(STACKED_GRID_ITEMS), ['justify-content: center;']),
    ...controlReachRules(),
    ...smallButtonLabelRule(design),
  ]
  return `@layer utilities {\n  ${rules.join('\n\n  ')}\n}`
}
