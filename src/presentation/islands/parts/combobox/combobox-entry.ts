/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a combobox's list and chips draw of one entry: the select island's
 * options and the record picker's candidates both carry it.
 */
export interface ComboboxEntry {
  readonly label: string
  readonly value: string
  readonly disabled?: boolean
}
