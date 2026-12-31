/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a document that only gains entries no longer says: the last check before
 * a configuration is written back with something added to it. A parser keeps the
 * last of two keys of one name, so a file can read well and still have dropped
 * every table the first one held.
 */

import { isRecord } from './plain-object'
import { childOf, type Pointer } from './ref-tree-compare'

/**
 * The first place of `before` that `after` does not hold as it was: a key that
 * is gone, a list item that moved or is gone, a value that changed. `undefined`
 * when `after` holds all of it; what `after` holds beside it is not looked at.
 *
 * @param before - the document as it was read.
 * @param after - the document as it would be read once written.
 */
export const lostEntry = (
  before: unknown,
  after: unknown,
  at: Pointer = []
): Pointer | undefined => {
  if (before === undefined || before === null) return undefined
  const isList = Array.isArray(before)
  if (!isList && !isRecord(before)) return Object.is(before, after) ? undefined : at
  if (isList ? !Array.isArray(after) : !isRecord(after)) return at
  const steps: Pointer = isList ? [...before.keys()] : Object.keys(before)
  return steps
    .values()
    .map((step) => lostEntry(childOf(before, step), childOf(after, step), [...at, step]))
    .find((lost) => lost !== undefined)
}
