/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Whether the table keeps a colour per cell, set by hand.
 *
 * A writer sets them through the records API (`cellColors` beside `fields`),
 * one record at a time or a range through a batch update; a reader receives
 * the colours of the fields she may read unmasked. A colour-only change is
 * formatting: it does not move `updatedAt` and starts no automation.
 */
export const TableCellColorsSchema = Schema.Boolean.annotate({
  description:
    'Keeps a colour per cell, set by hand through the records API: cellColors: { field: "#rrggbb" } beside fields, or null to clear. A writer colours the cells she may write, a reader sees the colours of the fields she may read. A colour-only change does not move updatedAt and starts no automation.',
  defaultNote: 'false',
})

/** @public */
export type TableCellColors = Schema.Schema.Type<typeof TableCellColorsSchema>
