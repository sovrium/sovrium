/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The shared "this cell holds nothing" primitives, used by every read-only cell
 * renderer in the grid.
 *
 * One definition of one placeholder: two copies are how two adjacent empty cells of a row come
 * to render in two different colours. The colour is achromatic, never a step of a warm
 * `--sv-warmth-*` ramp: chrome stays monochrome ([ADR-024
 * D5](../../../../docs/architecture/decisions/024-restraint-as-the-design-default.md)).
 *
 * The definition of its look lives in the grid's recipe rather than here, so the placeholder's
 * tone moves with every other tone the grid paints.
 */

import { computeTableEmptyValueClasses } from '@/presentation/design/table-default-classes'

/** Shown wherever a cell's value is absent. */
export const EMPTY_VALUE = <span className={computeTableEmptyValueClasses()}>—</span>

/**
 * Whether a cell value names nothing at all.
 *
 * Empty string counts as missing: a cleared text cell reads back as `''` and
 * must render the placeholder rather than a zero-width gap. `0` and `false` do
 * NOT count — they are values, and a `checkbox` or `progress` cell holding one
 * has something to say.
 */
export const isMissing = (value: unknown): boolean =>
  value === undefined || value === null || value === ''
