/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The time-picker's list of times: the panel under the field and its rows.
 *
 * Drawn on the select's own surface (`select-default-classes.ts`): the same
 * popover edge and shadow, and the select's row, so a field that picks a time
 * reads like one that picks an option. The panel has no open or close motion:
 * the list follows the field's keyboard, and a list still fading out would
 * stay in the page after Escape closed it. Its design parts are `content` (the
 * panel) and `item` (each row).
 */

import { computeSelectItemClasses } from './select-default-classes'

/** The panel holding the list: the select popup's surface, as tall as there is room for. */
export const computeTimePickerContentClasses = (): string =>
  'relative isolate z-50 max-h-(--available-height) w-(--anchor-width) min-w-36 overflow-x-hidden overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10'

/** One time in the list: the select's row, highlighted under the arrows or the pointer. */
export const computeTimePickerItemClasses = (): string => computeSelectItemClasses()
