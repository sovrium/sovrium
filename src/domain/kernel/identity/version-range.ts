/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { compareVersions, normalizeVersion } from '../markdown/release-notes-selection'

/**
 * The version ranges a GitHub security advisory writes for a package, and
 * whether one covers a given version.
 *
 * GitHub spells a vulnerable range as comparators joined by commas, every one
 * of which must hold: `>= 0.23.0, <= 0.48.2`, `< 0.47.1`, `= 0.12.0`. A bare
 * version is read as `= <version>`. Versions compare numerically through
 * {@link compareVersions}, so `0.10.0` is after `0.9.0`. Pure.
 */

type Operator = '>=' | '>' | '<=' | '<' | '='

/** One comparator of a range: `>= 0.23.0` is `{ operator: '>=', version: '0.23.0' }`. */
export interface VersionComparator {
  readonly operator: Operator
  readonly version: string
}

const COMPARATOR = /^(>=|<=|>|<|=)?\s*(\S+)$/

const parseComparator = (text: string): VersionComparator | undefined => {
  const match = COMPARATOR.exec(text.trim())
  const version = match?.[2] === undefined ? undefined : normalizeVersion(match[2])
  if (match === null || version === undefined) return undefined
  return { operator: (match[1] ?? '=') as Operator, version }
}

/**
 * The comparators of `range`, or `undefined` when any part is not a
 * comparator this reader knows (an empty range included).
 */
export const parseVersionRange = (range: string): readonly VersionComparator[] | undefined => {
  const parts = range.split(',').filter((part) => part.trim().length > 0)
  const comparators = parts.map(parseComparator)
  return comparators.length === 0 || comparators.includes(undefined)
    ? undefined
    : (comparators as readonly VersionComparator[])
}

const holds = (comparator: VersionComparator, version: string): boolean => {
  const order = compareVersions(version, comparator.version)
  if (comparator.operator === '>=') return order >= 0
  if (comparator.operator === '>') return order > 0
  if (comparator.operator === '<=') return order <= 0
  if (comparator.operator === '<') return order < 0
  return order === 0
}

/**
 * Whether `range` covers `version`.
 *
 * A range this reader cannot parse COVERS the version: the question is asked
 * to warn an operator, and a range nobody can read is no proof that the
 * running version is safe. A version that is not one (`undefined` from
 * {@link normalizeVersion}) is covered for the same reason. Build metadata
 * (`+<sha>`) is ignored, as semver orders it.
 */
export const rangeCoversVersion = (range: string, version: string): boolean => {
  const comparators = parseVersionRange(range)
  const normalized = normalizeVersion(version.replace(/\+.*$/, ''))
  if (comparators === undefined || normalized === undefined) return true
  return comparators.every((comparator) => holds(comparator, normalized))
}
