/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The class every sheet entry's outer element carries: its label above its value. */
export const ENTRY_CLASS = 'text-sm flex flex-col gap-1'

/**
 * The props of a sheet entry's outer element: its class, and its field's name
 * as `data-entry-field`, the one mark that reads an entry's whole visible text
 * by field. Distinct from `data-field`, which marks the value itself.
 */
export const entryProps = (
  name: string,
  className: string = ENTRY_CLASS
): { readonly className: string; readonly 'data-entry-field': string } => ({
  className,
  'data-entry-field': name,
})
