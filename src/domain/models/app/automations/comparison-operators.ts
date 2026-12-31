/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The comparison-operator table behind every `ConditionGroup` in the product.
 *
 * One table, one set of semantics. Record triggers (`record-trigger-filters`),
 * `filter/continue` and `path/branch` all evaluate the SAME schema type — an
 * author reasonably expects `notEquals` and `greaterThan` to mean the same
 * thing wherever they write them — and a second copy is how they come to
 * disagree.
 *
 * It lives in the domain layer because it is exactly what the domain layer is
 * for: pure functions over plain values, no I/O, no Effect, no template engine,
 * no knowledge of automations-the-runtime. The application-layer callers add
 * the impure parts around it — resolving a `field` against a record, or
 * substituting a `{{...}}` template — and those stay where they are.
 *
 * Covers all 17 operators in `ComparisonOperatorSchema`
 * (`src/domain/models/app/automations/conditions.ts`); the table is the reason
 * callers stay trivial, and coverage is extended by adding an entry here rather
 * than by growing a switch in each caller.
 */

import { isEmptyValue } from '@/domain/kernel/matching/empty-value'
import { matchFirst, type PatternMatch } from '@/domain/kernel/matching/linear-pattern'
import {
  compilePattern,
  isProgram,
  type PatternProgram,
} from '@/domain/kernel/matching/linear-pattern-program'
import { isRunnablePattern, PATTERN_MAX_CHARACTERS } from '@/domain/kernel/matching/pattern-shape'

/** Canonical string form used for equality, substring and regex comparisons. */
const formatComparable = (value: unknown): string => {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

const isDefined = (v: unknown): boolean => v !== undefined && v !== null

/**
 * The presence rule behind `isEmpty` / `isNotEmpty` — the one rule every
 * surface shares: missing, `null`, `''`, `[]` and `{}` are empty,
 * nothing else is. An object with a key is a value even when its key holds
 * nothing, so a step's whole output `{ record, records }` is always a value:
 * test `{{<step>.records}}` to ask whether a `record/list` found anything.
 */
export const isEmptyComparable = (value: unknown): boolean => isEmptyValue(value)

const isDateInput = (v: unknown): boolean => v instanceof Date || typeof v === 'string'

/**
 * Compare two date-like inputs by their epoch-ms representation. Returns
 * `undefined` when either side fails to parse — caller falls back to
 * lexicographic compare.
 */
const compareDates = (lhs: unknown, expected: unknown): number | undefined => {
  const lhsTime = new Date(lhs as string | Date).getTime()
  const expectedTime = new Date(expected as string | Date).getTime()
  if (Number.isNaN(lhsTime) || Number.isNaN(expectedTime)) return undefined
  return lhsTime - expectedTime
}

/**
 * Lexicographic string compare on the canonical comparable representation.
 */
const compareStrings = (lhs: unknown, expected: unknown): number => {
  const lhsStr = formatComparable(lhs)
  const expectedStr = formatComparable(expected)
  if (lhsStr < expectedStr) return -1
  if (lhsStr > expectedStr) return 1
  return 0
}

/**
 * Type-coerced ordered comparison for greaterThan / lessThan / etc.
 *
 * Resolution order:
 *   1. Both numeric → numeric compare.
 *   2. Both parse to a valid Date (and at least one source side was a
 *      string or Date — never coerce raw numbers to Dates) → date compare.
 *   3. Otherwise → lexicographic string compare via `formatComparable`.
 *
 * Returns `undefined` only when one side is null/undefined (callers fail
 * closed for ordered comparisons against missing values).
 */
const compareOrdered = (lhs: unknown, expected: unknown): number | undefined => {
  if (!isDefined(lhs) || !isDefined(expected)) return undefined
  if (typeof lhs === 'number' && typeof expected === 'number') return lhs - expected
  if (isDateInput(lhs) && isDateInput(expected)) {
    const dateCmp = compareDates(lhs, expected)
    if (dateCmp !== undefined) return dateCmp
  }
  return compareStrings(lhs, expected)
}

/** The most matcher steps one judgement of one pattern on one text may spend: tens of milliseconds. */
export const AUTOMATION_PATTERN_MAX_STEPS = 1_000_000

/** The most code points of text a pattern is run over: the formula language's text cap. */
const PATTERN_MAX_TEXT = 32 * 1024

/** Why a pattern was not judged. */
export type PatternNotJudged =
  'pattern-unreadable' | 'pattern-too-long' | 'pattern-too-large' | 'text-too-long' | 'over-budget'

/** A judgement that did not happen: why, and the construct for an unreadable pattern. */
export interface PatternUnjudged {
  readonly notJudged: PatternNotJudged
  readonly construct?: string
}

/** One judgement of a pattern on a text: whether it matched, or why it was not judged. */
export type PatternJudgement = { readonly matched: boolean } | PatternUnjudged

const notJudged = (reason: PatternNotJudged, construct?: string): PatternUnjudged =>
  construct === undefined ? { notJudged: reason } : { notJudged: reason, construct }

/**
 * The program of `pattern`, held to the formula language's caps before any
 * text is read: at most 256 characters, a construct the linear matcher reads,
 * a program within its ceiling, and the shared shape check. A group that
 * repeats around a repeat is read: the program's ceiling alone decides what is
 * too large.
 */
/** What the shape check refuses when the compile read the pattern: named, never quoted. */
export const REFUSED_SPELLING = 'a back-reference or look-around spelling'

const preparePattern = (pattern: string, ignoreCase: boolean): PatternProgram | PatternUnjudged => {
  if ([...pattern].length > PATTERN_MAX_CHARACTERS) return notJudged('pattern-too-long')
  const compiled = compilePattern(pattern, ignoreCase)
  if (compiled === 'tooLarge') return notJudged('pattern-too-large')
  if (!isProgram(compiled)) return notJudged('pattern-unreadable', compiled.unread)
  if (isRunnablePattern(pattern)) return compiled
  // A fixed phrase, never the pattern: a pattern filled from run data must not reach the run's error.
  return notJudged('pattern-unreadable', REFUSED_SPELLING)
}

/** Why `pattern` cannot be judged on any text, or undefined when it can. */
export const patternRefusalOf = (pattern: string): PatternUnjudged | undefined => {
  const prepared = preparePattern(pattern, false)
  return 'notJudged' in prepared ? prepared : undefined
}

/** Whether `text` holds more code points than a pattern is run over, a long text judged by its length. */
const isTextTooLong = (text: string): boolean =>
  text.length > PATTERN_MAX_TEXT &&
  (text.length > PATTERN_MAX_TEXT * 2 || [...text].length > PATTERN_MAX_TEXT)

/** A step budget of `maxSteps`, answering no once spent. */
const budgetOf = (maxSteps: number): ((steps: number) => boolean) => {
  const state = { left: maxSteps }
  return (steps) => {
    if (steps > state.left) return false
    // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- the budget's own counter, local to one judgement
    state.left -= steps
    return true
  }
}

/** How a pattern is looked for: case folded or not, how many matches, within how many steps. */
export interface PatternSearch {
  readonly ignoreCase?: boolean
  readonly limit?: number
  readonly maxSteps?: number
}

/**
 * The first `limit` matches of `pattern` in `text` on the kernel's linear
 * matcher, within the step budget; or why they were not looked for.
 */
export const findPatternMatches = (
  text: string,
  pattern: string,
  search: PatternSearch = {}
): readonly PatternMatch[] | PatternUnjudged => {
  const prepared = preparePattern(pattern, search.ignoreCase === true)
  if ('notJudged' in prepared) return prepared
  if (isTextTooLong(text)) return notJudged('text-too-long')
  const budget = budgetOf(search.maxSteps ?? AUTOMATION_PATTERN_MAX_STEPS)
  const found = matchFirst(prepared, text, budget, search.limit ?? Number.POSITIVE_INFINITY)
  return found === 'over' ? notJudged('over-budget') : found
}

/** Whether `pattern` matches `text`, case as written, within `maxSteps` matcher steps. */
export const judgePattern = (
  text: string,
  pattern: string,
  maxSteps = AUTOMATION_PATTERN_MAX_STEPS
): PatternJudgement => {
  const found = findPatternMatches(text, pattern, { limit: 1, maxSteps })
  return 'notJudged' in found ? found : { matched: found.length > 0 }
}

/** The judgement of a `matches` condition: a pattern that is not text matches nothing. */
export const judgeMatches = (lhs: unknown, pattern: unknown): PatternJudgement =>
  typeof pattern === 'string' ? judgePattern(formatComparable(lhs), pattern) : { matched: false }

/** `matches` as a boolean: a judgement that did not happen is no match. */
const tryRegexTest = (lhs: unknown, pattern: unknown): boolean => {
  const judgement = judgeMatches(lhs, pattern)
  return 'matched' in judgement && judgement.matched
}

/**
 * The candidates of a set-membership operator: a single value is a list of one
 * (the records API's rule), so `in: 'normal'` reads as `in: ['normal']`.
 */
const candidatesOf = (expected: unknown): readonly unknown[] =>
  Array.isArray(expected) ? expected : [expected]

/**
 * Whether a present value is one of the candidates, compared on the canonical
 * string form `equals` uses. A missing or null value is in no list and
 * outside none — the records API's `IS NOT NULL AND NOT IN` — so both
 * set operators answer `false` for it.
 */
const isOneOf = (lhs: unknown, expected: unknown): boolean =>
  candidatesOf(expected).some(
    (candidate) => isDefined(candidate) && formatComparable(candidate) === formatComparable(lhs)
  )

/**
 * Map of supported comparison operators to (lhs, expected) → boolean.
 *
 * Ordered comparisons (greaterThan/lessThan/...) coerce by type via
 * `compareOrdered`: numbers compare numerically, Date-looking strings compare
 * chronologically, anything else falls back to lexicographic string compare.
 *
 * NOTE the fail-OPEN asymmetry of `isEmpty` / `isNull`: they answer on the
 * VALUE alone, so a condition naming a field that does not exist reads
 * `undefined` and returns true. That is correct for an absent value and wrong
 * for an absent FIELD, but the two are indistinguishable here — a value-level
 * table cannot see a schema. Callers that can tell the difference are the ones
 * that must refuse an unknown field name.
 */
export const COMPARATORS: Readonly<Record<string, (lhs: unknown, expected: unknown) => boolean>> = {
  equals: (lhs, expected) => formatComparable(lhs) === formatComparable(expected),
  notEquals: (lhs, expected) => formatComparable(lhs) !== formatComparable(expected),
  contains: (lhs, expected) => formatComparable(lhs).includes(formatComparable(expected)),
  notContains: (lhs, expected) => !formatComparable(lhs).includes(formatComparable(expected)),
  startsWith: (lhs, expected) => formatComparable(lhs).startsWith(formatComparable(expected)),
  endsWith: (lhs, expected) => formatComparable(lhs).endsWith(formatComparable(expected)),
  greaterThan: (lhs, expected) => {
    const cmp = compareOrdered(lhs, expected)
    return cmp !== undefined && cmp > 0
  },
  greaterThanOrEqual: (lhs, expected) => {
    const cmp = compareOrdered(lhs, expected)
    return cmp !== undefined && cmp >= 0
  },
  lessThan: (lhs, expected) => {
    const cmp = compareOrdered(lhs, expected)
    return cmp !== undefined && cmp < 0
  },
  lessThanOrEqual: (lhs, expected) => {
    const cmp = compareOrdered(lhs, expected)
    return cmp !== undefined && cmp <= 0
  },
  isEmpty: (lhs) => isEmptyComparable(lhs),
  isNotEmpty: (lhs) => !isEmptyComparable(lhs),
  isNull: (lhs) => lhs === null || lhs === undefined,
  isNotNull: (lhs) => lhs !== null && lhs !== undefined,
  matches: tryRegexTest,
  in: (lhs, expected) => isDefined(lhs) && isOneOf(lhs, expected),
  notIn: (lhs, expected) => isDefined(lhs) && !isOneOf(lhs, expected),
}
