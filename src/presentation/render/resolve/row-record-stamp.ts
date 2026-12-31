/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The id of the record a row draws, stamped on the row (`data-record-id`): when
 * the list is drawn again in another order, the browser puts the focus back on
 * the same record's control, not on whatever row took its place
 * (`islands/navigation/spa-nav-focus.ts`). A row with no id is left unstamped.
 */
export const recordStamp = (
  record: Readonly<Record<string, unknown>>
): { readonly props?: Readonly<Record<string, string>> } => {
  const { id } = record
  return typeof id === 'string' || typeof id === 'number'
    ? { props: { 'data-record-id': String(id) } }
    : {}
}
