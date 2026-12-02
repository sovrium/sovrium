/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The write-only fields an edit form was stamped as writable for its reader. */
export const stampedWritableWriteOnly = (component: {
  readonly props?: unknown
}): ReadonlySet<string> => {
  const stamped = (component.props as { readonly _writableWriteOnly?: unknown } | undefined)
    ?._writableWriteOnly
  return new Set(Array.isArray(stamped) ? (stamped as readonly string[]) : [])
}
