/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The part of a top-level `unique` entry the checks read. */
interface UniqueForValidation {
  readonly fields: ReadonlyArray<string>
  readonly name?: string | undefined
}

type UniqueError = { readonly message: string; readonly path: ReadonlyArray<string> }

const validateUniqueFieldReferences = (
  unique: ReadonlyArray<UniqueForValidation>,
  fieldNames: ReadonlySet<string>
): UniqueError | undefined => {
  const offending = unique
    .flatMap((entry, position) =>
      entry.fields
        .filter((field) => !fieldNames.has(field))
        .map((field) => ({ entry, position, field }))
    )
    .at(0)
  if (offending === undefined) return undefined
  const listed = offending.entry.fields.join(', ')
  return {
    message: `Unique constraint unique[${offending.position}] (fields: ${listed}) references non-existent field "${offending.field}"`,
    path: ['unique'],
  }
}

const validateDistinctUniqueNames = (
  unique: ReadonlyArray<UniqueForValidation>
): UniqueError | undefined => {
  const named = unique.flatMap((entry, position) =>
    entry.name === undefined ? [] : [{ name: entry.name, position }]
  )
  const clash = named
    .flatMap((first, index) =>
      named
        .slice(index + 1)
        .filter((later) => later.name === first.name)
        .map((later) => ({ name: first.name, first: first.position, later: later.position }))
    )
    .at(0)
  if (clash === undefined) return undefined
  return {
    message: `Unique constraints unique[${clash.first}] and unique[${clash.later}] both take the name "${clash.name}": one index would hold only one of the two rules. Give each rule its own name, or leave one unnamed.`,
    path: ['unique'],
  }
}

/**
 * Check that every top-level `unique` entry names fields the table declares.
 *
 * An entry is folded into a field's `unique: true` (one field) or a unique
 * index (several), so an unchecked misspelt name would validate and surface as
 * a database error at boot. An entry's `name` is optional, so the message
 * names it by position and by the fields it lists. Only declared fields
 * count.
 *
 * Then that no two entries give the same `name`: the engine would build one
 * index under it and the other rule would silently not be enforced.
 *
 * Returns the first problem found, or `undefined`.
 */
export const validateUniqueConstraints = (
  unique: ReadonlyArray<UniqueForValidation>,
  fieldNames: ReadonlySet<string>
): UniqueError | undefined =>
  validateUniqueFieldReferences(unique, fieldNames) ?? validateDistinctUniqueNames(unique)
