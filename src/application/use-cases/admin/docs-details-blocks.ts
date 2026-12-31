/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The manual's check on `:::details` blocks.
 *
 * Every raw output of the manual (`sovrium docs` in every format, `--export`,
 * `manual.read`) prints a fragment's `:::details` lines verbatim; only a page
 * that renders the markdown folds them. So nothing here rewrites a line: it
 * only REFUSES the two shapes a page would fold wrongly. An unclosed block
 * folds everything after it; a block opened inside one is closed by the inner
 * `:::`, which leaves the outer one's tail outside the fold. Both publish a
 * page that reads as finished, the failure mode this projection refuses.
 *
 * Fence-aware, like `expandDirectives`: a fragment teaching the syntax shows
 * it inside a code sample, and a sample is not a block.
 */

import { closesFence, fenceRunOf } from './docs-markdown'
import { MalformedDocsDetailsError } from './docs-rendering'

/** A `:::details` opener, with or without a summary after it. */
const DETAILS_OPENER = /^[ \t]*:::[ \t]*details(?:[ \t].*)?$/
/** Any `:::` container opener: three colons and a name. */
const CONTAINER_OPENER = /^[ \t]*:::[ \t]*[A-Za-z]/
/** The bare closing line. */
const CLOSER = /^[ \t]*:::[ \t]*$/

interface DetailsScan {
  /** The open fence's run, while inside a code sample. */
  readonly fence?: string
  /** 1-based line of the `:::details` still open. */
  readonly openedAt?: number
  /** The first malformed shape met, which ends the scan. */
  readonly nestedAt?: number
}

/** The scan after one more line. */
const scanLine = (state: DetailsScan, line: string, lineNumber: number): DetailsScan => {
  if (state.nestedAt !== undefined) return state
  if (state.fence !== undefined)
    return closesFence(line, state.fence) ? { openedAt: state.openedAt } : state
  const fence = fenceRunOf(line)
  if (fence !== undefined) return { ...state, fence }
  if (state.openedAt === undefined)
    return DETAILS_OPENER.test(line) ? { openedAt: lineNumber } : state
  if (CLOSER.test(line)) return {}
  return CONTAINER_OPENER.test(line) ? { ...state, nestedAt: lineNumber } : state
}

/**
 * The refusal a fragment's `:::details` blocks earn, or `undefined` when every
 * block is closed and holds no other `:::` block.
 *
 * @param body - The fragment as written.
 * @param fragment - The fragment's name, printed in the refusal.
 */
export const detailsBlockRefusal = (
  body: string,
  fragment: string
): Readonly<MalformedDocsDetailsError> | undefined => {
  const end = body
    .split('\n')
    .reduce<DetailsScan>((state, line, index) => scanLine(state, line, index + 1), {})
  if (end.nestedAt !== undefined)
    return new MalformedDocsDetailsError({ fragment, line: end.nestedAt, reason: 'nested' })
  return end.openedAt === undefined
    ? undefined
    : new MalformedDocsDetailsError({ fragment, line: end.openedAt, reason: 'unclosed' })
}
