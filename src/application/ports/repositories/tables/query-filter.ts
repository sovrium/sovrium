/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** A single filter leaf clause (`field <operator> value`). */
export interface QueryFilterLeaf {
  readonly field: string
  readonly operator: string
  readonly value: unknown
}

/**
 * Nestable filter node ([internal ref] composite row-level predicates): a leaf, an
 * `and` group, or an `or` group. The SQL WHERE builder walks this tree,
 * emitting `( … AND … )` / `( … OR … )` groups. Single-clause filters use a
 * bare leaf — fully backward compatible with the pre-[internal ref] flat shape.
 */
export type QueryFilterNode =
  | QueryFilterLeaf
  | { readonly and: readonly QueryFilterNode[] }
  | { readonly or: readonly QueryFilterNode[] }

/**
 * Query filter for record listing. Each top-level `and` entry may be a flat
 * leaf clause OR a nested AND/OR group (composite row-level predicates).
 */
export interface QueryFilter {
  readonly and?: readonly QueryFilterNode[]
}
