/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cn } from '../../design/class-merge'

/**
 * A chip's classes when it holds its own words: a block box, so a column that
 * cuts it ends them in an ellipsis, where a flex box never draws one. The chip
 * stays the one element holding its words and its fill; it is marked
 * `data-chip-text`, and a line of chips names a cut one's full value as its
 * title (`chip-line.tsx`).
 */
export const chipWordsClasses = (classes: string): string => cn(classes, 'block truncate')
