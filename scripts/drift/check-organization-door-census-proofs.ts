/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `Organization Door Census`, part C: whether the spec `provenElsewhere` names
 * proves its criterion (`check-organization-door-census-doors.ts` says the
 * contract, and holds the canaries).
 */

import { dirname } from 'node:path'
import { stepIdsIn } from './check-row-level-door-census'

/** The spec each family of criteria opens its steps in. */
export const MATRIX_SPECS: Readonly<Record<string, string>> = {
  '-ORGANIZATION-ISOLATION-': 'specs/tables/permissions/organization-isolation.spec.ts',
  '-ORGANIZATION-DOOR-': 'specs/tables/permissions/organization-door-matrix.spec.ts',
}

interface ProofFacts {
  /** The criteria opening a `test.step`, by the infix of {@link MATRIX_SPECS}. */
  readonly steps: ReadonlyMap<string, ReadonlySet<string>>
  /** The text of each spec `provenElsewhere` names; one that is gone has none. */
  readonly specs: ReadonlyMap<string, string>
}

/** Whether the step of `criterion` stands in a live `@regression`: a sweep runs no other test. */
const isSwept = (criterion: string, text: string): boolean => {
  const step = text.search(new RegExp(`test\\.step\\(\\s*['"\`]${criterion}\\b`))
  const opened = [...text.slice(0, step).matchAll(/\btest(\.(?!step\b)\w+)?\(\s*['"`]/g)].at(-1)
  if (opened === undefined || opened[1] !== undefined) return false
  return text.slice(opened.index, step).includes("'@regression'")
}

/** Why the spec `provenElsewhere` names proves nothing for `criterion`; none when it does. */
export const proofFailures = (
  criterion: string,
  spec: string,
  { specs, steps }: ProofFacts
): readonly string[] => {
  const at = `${criterion}: provenElsewhere in ${spec}`
  const text = specs.get(spec)
  if (text === undefined) return [`${at}, which is gone`]
  const [infix, matrix = spec] =
    Object.entries(MATRIX_SPECS).find(([family]) => criterion.includes(family)) ?? []
  const opens = stepIdsIn(text).has(criterion)
  return [
    ...(infix !== undefined && steps.get(infix)?.has(criterion) === true
      ? [`${at}, and ${matrix} opens a step for it too: one of the two proves it`]
      : []),
    ...(dirname(spec) === dirname(matrix)
      ? []
      : [`${at}, and its id names a matrix spec: the step stays in ${dirname(matrix)}/`]),
    ...(opens ? [] : [`${at}, which opens no test.step for it`]),
    ...(opens && !isSwept(criterion, text)
      ? [`${at}, where its step is in no live @regression, so no sweep runs it`]
      : []),
    ...(new RegExp(`test\\.fixme\\(\\s*['"\`]${criterion}\\b`).test(text)
      ? [`${at}, where its test is still a fixme`]
      : []),
    ...(text.includes('startTenantApp')
      ? []
      : [`${at}, which starts no app of several organisations`]),
  ]
}
