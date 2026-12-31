/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Canaries — the guard against the failure that CANNOT manifest as a finding
 * (SC6).
 *
 * A drift check can break in a way its own output never shows: a regex stops
 * matching, a classifier stops placing the shape it was written for, an AST
 * walk descends past the wrong node kind. Every finding silently becomes a
 * non-finding, the check reports green, and nothing anywhere says the corpus is
 * no longer being read.
 *
 * A canary pushes a KNOWN input through the real pipeline before the scan and
 * asserts the verdict. Six files had declared their own `interface Canary` and
 * eight had written their own runner; this is that shape, once.
 *
 * Two rules the duplicates got right and that are preserved here:
 *
 *   1. **Both directions.** A canary set that only ever expects a finding
 *      cannot detect a classifier that flags EVERYTHING, which is the other way
 *      a check stops discriminating. Every set should carry at least one
 *      `'silent'` case.
 *   2. **THROW, never report.** A dead canary is not drift; it is the
 *      instrument being broken. `check-drift.ts` turns the throw into a loud
 *      failed check, where a `DriftOutcome` would read as "I looked and found
 *      something", which is the one thing that is definitely not true.
 */

/** One probe: a known input, and the verdict the check must reach on it. */
export interface Canary<I> {
  /** Short label, used in the failure message. */
  readonly name: string
  /** The input, in whatever shape `classify` accepts. */
  readonly input: I
  /** `'flag'` — the check must report this. `'silent'` — it must not. */
  readonly expect: 'flag' | 'silent'
  /**
   * What is broken if this canary's verdict flips. Required, and written as a
   * consequence rather than a restatement: "the classifier no longer places the
   * shape that carried the historical defect, so this check is reading a
   * smaller corpus than it reports".
   */
  readonly why: string
}

/** Thrown when a canary's verdict flips. */
export class CanaryFailure extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CanaryFailure'
  }
}

/**
 * Push every canary through `classify` and throw on the first disagreement.
 *
 * `classify` returns `true` when the check WOULD report the input — the same
 * predicate the real scan uses, not a re-implementation of it. A canary
 * exercising a copy of the logic tests the copy.
 */
export const runCanaries = <I>(
  check: string,
  cases: readonly Canary<I>[],
  classify: (input: I) => boolean
): void => {
  if (cases.length === 0) {
    throw new CanaryFailure(
      `${check}: the canary set is EMPTY, so it proves nothing. Either add a probe or delete ` +
        'the call — an empty set that passes is the exact false green canaries exist to catch.'
    )
  }

  for (const canary of cases) {
    const flagged = classify(canary.input)
    const expected = canary.expect === 'flag'
    if (flagged === expected) continue
    throw new CanaryFailure(
      `${check} canary FAILED (${canary.name}): expected ${
        expected ? 'a finding' : 'no finding'
      }, got ${flagged ? 'a finding' : 'none'}. ${canary.why}`
    )
  }
}

/**
 * How many canaries of each direction a set carries, for the scope census.
 *
 * Worth printing: "4 canaries (3 flag, 1 silent)" tells a reader the set can
 * discriminate in both directions, and "4 canaries (4 flag, 0 silent)" tells
 * them it cannot.
 */
export const canaryCensus = <I>(cases: readonly Canary<I>[]): string => {
  const flag = cases.filter((c) => c.expect === 'flag').length
  return `${cases.length} canary probe(s) (${flag} flag, ${cases.length - flag} silent)`
}
