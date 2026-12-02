/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  COMPARATORS,
  judgeMatches,
  type PatternJudgement,
  type PatternNotJudged,
} from './comparison-operators'

/**
 * `ConditionGroup` evaluation, shared by every action that branches on one.
 *
 * Two handlers evaluate the same schema type — `filter/continue` (halt or
 * proceed) and `path/branch` (which branch to take) — and an author reasonably
 * expects `logic: 'or'` and `operator: 'notEquals'` to mean the same thing in
 * both. Two copies is how they come to disagree; this module is the one
 * definition.
 *
 * Comparator semantics come from the shared {@link COMPARATORS} table, so
 * filter actions, path conditions and record-trigger predicates all use
 * identical operator behaviour (audit HIGH-2).
 *
 * It lives in the DOMAIN layer because it is pure: plain values in, boolean
 * out, no I/O and no template engine. Templates inside a condition
 * (`field: '{{trigger.data.plan}}'`) must therefore be resolved by the
 * APPLICATION-layer caller BEFORE calling in — `filter/continue` gets that from
 * the run loop's global props pass, and `path/branch` re-resolves its own
 * conditions because it reads the raw pre-substitution action (see `path.ts`).
 * That split is the reason this module could move down a layer at all.
 */

/** One condition of a group that was not judged: its index, why, and the construct named. */
export interface UnjudgedCondition {
  readonly condition: number
  readonly reason: PatternNotJudged
  readonly construct?: string
}

/**
 * The failure a step reports for a condition it could not judge: the path it
 * guards (on a branch), its index and the reason, with the construct for an
 * unreadable pattern. Neither the pattern nor the text it was tested on.
 */
export const describeUnjudged = (
  unjudged: UnjudgedCondition & { readonly path?: string }
): string => {
  const where = unjudged.path === undefined ? '' : ` of path '${unjudged.path}'`
  const construct = unjudged.construct === undefined ? '' : `: ${unjudged.construct}`
  return `condition ${String(unjudged.condition)}${where} could not be judged (${unjudged.reason}${construct})`
}

/** A condition's answer, or why it was not judged (which counts as false). */
const judgeCondition = (cond: Readonly<Record<string, unknown>>): PatternJudgement => {
  const operator = String(cond['operator'] ?? '')
  if (operator === 'matches') return judgeMatches(cond['field'], cond['value'])
  const compare = COMPARATORS[operator]
  return { matched: compare !== undefined && compare(cond['field'], cond['value']) }
}

export const evaluateCondition = (cond: Readonly<Record<string, unknown>>): boolean => {
  const judgement = judgeCondition(cond)
  return 'matched' in judgement && judgement.matched
}

/** A group's answer, and each condition it read that was not judged. */
export interface GroupJudgement {
  readonly passed: boolean
  readonly unjudged: readonly UnjudgedCondition[]
}

/**
 * Judge a condition group. An EMPTY group passes — `path/branch` relies on
 * that for its condition-less fallback branch. Conditions are read in order
 * and the reading stops as soon as the answer is known (`and` at the first
 * false, `or` at the first true); a condition not judged counts as false and
 * is listed.
 *
 * The AND/OR combinator lives under the `logic` key, NOT `operator`
 * (`operator` is the per-CONDITION comparator: eq/in/…). Reading `operator`
 * here silently ignored declared `logic: 'or'` groups and evaluated them as
 * AND. Defaults to 'and' when absent.
 */
export const judgeGroup = (group: Readonly<Record<string, unknown>>): GroupJudgement => {
  const conditions = (group['conditions'] as readonly Readonly<Record<string, unknown>>[]) ?? []
  if (conditions.length === 0) return { passed: true, unjudged: [] }
  const any = String(group['logic'] ?? 'and').toLowerCase() === 'or'
  const read = conditions.reduce<GroupJudgement & { readonly settled: boolean }>(
    (state, cond, index) => {
      if (state.settled) return state
      const judgement = judgeCondition(cond)
      const held = 'matched' in judgement && judgement.matched
      const unjudged =
        'notJudged' in judgement
          ? [
              ...state.unjudged,
              {
                condition: index,
                reason: judgement.notJudged,
                ...(judgement.construct === undefined ? {} : { construct: judgement.construct }),
              },
            ]
          : state.unjudged
      return { passed: held, unjudged, settled: held === any }
    },
    { passed: !any, unjudged: [], settled: false }
  )
  return { passed: read.passed, unjudged: read.unjudged }
}

/** A condition group's answer alone: see {@link judgeGroup}. */
export const evaluateGroup = (group: Readonly<Record<string, unknown>>): boolean =>
  judgeGroup(group).passed
