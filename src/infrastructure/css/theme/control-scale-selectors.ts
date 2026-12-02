/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { SCALED_CONTROL_FLOORS_PX as FLOORS } from '@/domain/models/app/design/design-validation'

/**
 * The selector and length helpers shared by the control-sizing block
 * (`control-scale-layer.ts`) and the reach rules it emits
 * (`control-reach-rules.ts`).
 */

/** Never applies inside the design-system specimen area. */
export const OUTSIDE_SPECIMENS = ':not([data-design-app-scope] *)'

/** A zero-specificity selector list for a set of controls, specimens excluded. */
export const where = (controls: readonly string[]): string =>
  controls.map((control) => `:where(${control}${OUTSIDE_SPECIMENS})`).join(',\n  ')

/**
 * {@link where}, each selector followed by `suffix` (outside the `:where`, so
 * it counts: an attribute outweighs nothing but ties a class).
 */
export const whereThen = (controls: readonly string[], suffix: string): string =>
  controls.map((control) => `${where([control])}${suffix}`).join(',\n  ')

/**
 * The unit of an ordinary control and of a small one, each clamped at the
 * floor validation enforces, read from the rule itself: `controlH` at 24px,
 * `buttonH` at 28px (the extra-small button is six sevenths of it, so 28px
 * keeps it at 24px).
 */
export const CONTROL_H = `max(var(--sv-density-control-h),${FLOORS.controlH}px)`
export const BUTTON_H = `max(var(--sv-density-button-h),${FLOORS.buttonH}px)`

/** One rule, or nothing when it would declare nothing. */
export const rule = (selector: string, declarations: readonly string[]): readonly string[] =>
  declarations.length === 0 ? [] : [`${selector} {\n    ${declarations.join('\n    ')}\n  }`]
