/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The value a sheet entry or a condition names: the key of that name when the
 * record carries one, else — for a dotted name such as `_admin.submitter` — the
 * value at that path through the record's nested objects. A read-only entry
 * over an envelope a system read nests reads the same way a grid column does.
 */
export function readRecordPath(record: Readonly<Record<string, unknown>>, name: string): unknown {
  // An entry that arrives with no name names nothing to read.
  if (typeof name !== 'string') return undefined
  if (name in record || !name.includes('.')) return record[name]
  return name
    .split('.')
    .reduce<unknown>(
      (value, segment) =>
        typeof value === 'object' && value !== null && !Array.isArray(value)
          ? (value as Readonly<Record<string, unknown>>)[segment]
          : undefined,
      record
    )
}
