/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The first item of each key, in order: what `data/deduplicate` gives. One
 * pass over the list, whatever its length.
 */
export const firstOfEachKey = (
  items: readonly unknown[],
  keyOf: (item: unknown) => unknown
): readonly unknown[] => Array.from(Map.groupBy(items, keyOf).values(), ([first]) => first)
