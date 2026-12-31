/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { PATTERN_MAX_PROGRAM } from '@/domain/kernel/matching/linear-pattern-program'
import { PATTERN_MAX_CHARACTERS } from '@/domain/kernel/matching/pattern-shape'
import { patternRefusalOf, REFUSED_SPELLING, type PatternUnjudged } from './comparison-operators'
import { nestedLists } from './reserved-step-name-validation'

/**
 * The condition refusals a config gets before it runs (a third, for a
 * `matches` pattern the pattern matcher cannot read, is at the end).
 *
 * 1. A LIST value on an operator that compares one value (`equals: [a, b]`).
 *    Read as text the list would match nothing, and the run would report an
 *    empty result as a success, so it is refused wherever a condition is
 *    written, pointing at `in` and `notIn`.
 * 2. `matches` in the `filter` of a record step. A record filter runs in the
 *    database, and neither engine evaluates a regular expression the way a
 *    branch does (SQLite has no regular-expression function). Accepting it
 *    would compile to some other test, so it is refused naming the operator.
 *    It stays valid in a branch or `filter/continue` condition, which runs in
 *    the automation.
 *
 * Pure: plain values in, messages out.
 */

/** The operators whose value is a list of candidates. */
export const SET_OPERATORS: ReadonlySet<string> = new Set(['in', 'notIn'])

/**
 * The refusal of one condition whose value is a list on an operator that
 * compares one value, or `true` when the condition is acceptable.
 */
export const listValueRefusal = (condition: {
  readonly operator: string
  readonly value?: unknown
}): true | string =>
  Array.isArray(condition.value) && !SET_OPERATORS.has(condition.operator)
    ? `operator "${condition.operator}" compares one value, but the value is a list: use "in" to keep a value that is one of the list, or "notIn" for one that is none of it`
    : true

/**
 * The operators a record filter compiles into SQL: every condition operator
 * except `matches`, which neither database evaluates the way a branch does.
 * The one closed set the boot-time refusal below and the run-time check of a
 * filter a run hands over (a batch item, a template) both read. An operator
 * outside it is refused, never compiled as something else.
 */
export const COMPILABLE_FILTER_OPERATORS: readonly string[] = [
  'equals',
  'notEquals',
  'contains',
  'notContains',
  'startsWith',
  'endsWith',
  'greaterThan',
  'greaterThanOrEqual',
  'lessThan',
  'lessThanOrEqual',
  'isEmpty',
  'isNotEmpty',
  'isNull',
  'isNotNull',
  'in',
  'notIn',
]

const COMPILABLE: ReadonlySet<string> = new Set(COMPILABLE_FILTER_OPERATORS)

/** Whether a record filter compiles `operator`. */
export const isCompilableFilterOperator = (operator: unknown): boolean =>
  typeof operator === 'string' && COMPILABLE.has(operator)

/** Why a record filter refuses `operator`, naming the operators it accepts. */
export const uncompilableOperatorMessage = (operator: string): string =>
  `operator "${operator}" cannot be used in a record filter. Accepted operators: ${COMPILABLE_FILTER_OPERATORS.join(', ')}`

/** A plain value a list may hold: text, a number, true/false or null. */
const isPlainValue = (member: unknown): boolean =>
  member === null || ['string', 'number', 'boolean'].includes(typeof member)

/**
 * Why an `in` / `notIn` condition a run filled cannot be evaluated: its list
 * holds an object or a nested list, which is neither flattened nor turned into
 * text. Undefined when the condition is another operator or its list is plain.
 * A list written in the config is already held to this at decode.
 */
export const listMemberRefusal = (condition: unknown): string | undefined => {
  if (condition === null || typeof condition !== 'object') return undefined
  const { operator, value } = condition as Raw
  if (typeof operator !== 'string' || !SET_OPERATORS.has(operator)) return undefined
  if (!Array.isArray(value) || value.every(isPlainValue)) return undefined
  return `operator "${operator}" takes a list of plain values — text, a number, true/false or null — but the list it was given holds an object or a nested list`
}

/** The first {@link listMemberRefusal} among a condition group's conditions. */
export const groupListMemberRefusal = (group: unknown): string | undefined => {
  if (group === null || typeof group !== 'object') return undefined
  const { conditions } = group as Raw
  return Array.isArray(conditions)
    ? conditions.map(listMemberRefusal).find((refusal) => refusal !== undefined)
    : undefined
}

/** The record operators whose `filter` is compiled into a database query. */
const RECORD_FILTER_OPERATORS: ReadonlySet<string> = new Set([
  'list',
  'update',
  'delete',
  'batchDelete',
  'upsert',
  'aggregate',
])

/** One refused condition: where it sits under the automation, and why. */
export interface RecordFilterIssue {
  readonly path: readonly (string | number)[]
  readonly issue: string
}

type Raw = Readonly<Record<string, unknown>>

const refusalMessage = (step: string, operator: string): string =>
  operator === 'matches'
    ? `Step '${step}': operator "matches" cannot be used in a record step's filter. The filter runs in the database, which does not evaluate the pattern the way a branch condition does. Use contains, startsWith or endsWith, or test the pattern in a path/branch or filter/continue condition.`
    : `Step '${step}': ${uncompilableOperatorMessage(operator)}`

/** The uncompilable conditions (`matches`) of one record step's filter, with their paths under `at`. */
const ownIssues = (action: Raw, at: readonly (string | number)[]): readonly RecordFilterIssue[] => {
  if (action['type'] !== 'record' || !RECORD_FILTER_OPERATORS.has(String(action['operator']))) {
    return []
  }
  const props = isRecord(action['props']) ? action['props'] : {}
  const filter = isRecord(props['filter']) ? props['filter'] : {}
  const conditions = Array.isArray(filter['conditions']) ? filter['conditions'] : []
  return conditions.flatMap((condition: unknown, index) =>
    isRecord(condition) &&
    typeof condition['operator'] === 'string' &&
    !isCompilableFilterOperator(condition['operator'])
      ? [
          {
            path: [...at, 'props', 'filter', 'conditions', index, 'operator'],
            issue: refusalMessage(String(action['name'] ?? ''), String(condition['operator'])),
          },
        ]
      : []
  )
}

const issuesIn = (
  actions: unknown,
  at: readonly (string | number)[]
): readonly RecordFilterIssue[] =>
  Array.isArray(actions)
    ? actions.flatMap((action: unknown, index) => {
        if (!isRecord(action)) return []
        const path = [...at, index]
        return [
          ...ownIssues(action, path),
          ...nestedLists(action).flatMap(([list, below]) => issuesIn(list, [...path, ...below])),
        ]
      })
    : []

/**
 * One issue per `matches` condition in the filter of a record step that
 * queries the database (list, update, delete, batchDelete, upsert,
 * aggregate), at any depth — a loop's body, a path's branches — each with its
 * path from the automation.
 */
export const findRecordFilterRefusals = (actions: unknown): readonly RecordFilterIssue[] =>
  issuesIn(actions, ['actions'])

/** The constructs the pattern matcher reads, told with every refusal of a construct. */
const PATTERN_READ =
  'A pattern may use literals, classes, \\d \\w \\s, ., anchors, groups, alternation and quantifiers.'

/** One way to write the same test without a construct, recognised by how the parser names it. */
const CONSTRUCT_REWRITES: readonly (readonly [RegExp, string])[] = [
  [
    /^\\(?:[1-9]|k)/,
    'Compare the two parts with a second condition instead of repeating a captured part.',
  ],
  [
    /^\(\?(?:[=!]|<[=!]?$)/,
    'Match the whole text, and put what must or must not come before or after it in a second condition.',
  ],
  [/^\\[pP]/, 'List the characters in a class instead, such as [A-Za-zÀ-ÿ].'],
  [/^\(\?[A-Za-z-]/, 'Write both cases in a class, such as [Aa].'],
  [/^\\c/, String.raw`Write the character as \n, \t or \x0A.`],
  [/^\\[A-Za-z]$/, String.raw`Drop the backslash, or use \d, \w or \s.`],
  [/^\\.+-$/, String.raw`Put the hyphen first or last in the class, such as [-\dz].`],
]

/** The rewrite a refused construct is told, after the sentence naming it; none for a construct with no rule. */
const rewriteOf = (construct: string | undefined): string | undefined => {
  if (construct === undefined) return undefined
  if (construct === REFUSED_SPELLING) {
    return 'Compare two parts with a second condition, and match the whole text rather than looking around it.'
  }
  return CONSTRUCT_REWRITES.find(([shape]) => shape.test(construct))?.[1]
}

/** What a pattern that cannot be judged is told, after `cannot be used: `, with a way to rewrite it. */
const patternRefusalReason = (refusal: PatternUnjudged): string => {
  if (refusal.notJudged === 'pattern-too-long') {
    return `it holds more than ${String(PATTERN_MAX_CHARACTERS)} characters. Shorten it, or split the test into two conditions.`
  }
  if (refusal.notJudged === 'pattern-too-large') {
    return `it repeats too much: it compiles past the matcher's ceiling of ${String(PATTERN_MAX_PROGRAM)} instructions. Lower the counts, or split the test into two conditions.`
  }
  const rewrite = rewriteOf(refusal.construct)
  return `${refusal.construct ?? 'it'} is not read by the pattern matcher.${rewrite === undefined ? '' : ` ${rewrite}`} ${PATTERN_READ}`
}

/** Whether a value carries a template, filled in by the run (and judged then, within its budget). */
const isTemplated = (value: string): boolean => value.includes('{{')

/**
 * Why a pattern written in the config cannot be judged, after `the pattern of
 * <what> cannot be used: `; none when it can. A template is left to the run
 * when the place it sits in fills templates in (`resolved`); where nothing
 * fills it in, it is read as written.
 */
export const patternTextRefusal = (pattern: string, resolved = true): string | undefined => {
  if (resolved && isTemplated(pattern)) return undefined
  const refusal = patternRefusalOf(pattern)
  return refusal === undefined ? undefined : patternRefusalReason(refusal)
}

/**
 * The refusal of a `matches` condition whose pattern, written in the config,
 * the pattern matcher cannot read; undefined for any other condition and for a
 * pattern it reads. A template is left to the run where the condition's value
 * is filled in (`resolved`, every step); a record trigger's value never is, so
 * its literal is judged whatever it holds.
 */
export const patternValueRefusal = (
  condition: { readonly operator: string; readonly value?: unknown },
  resolved = true
): string | undefined => {
  if (condition.operator !== 'matches' || typeof condition.value !== 'string') return undefined
  const reason = patternTextRefusal(condition.value, resolved)
  return reason === undefined
    ? undefined
    : `the pattern of a "matches" condition cannot be used: ${reason}`
}

/** One refused pattern: where it sits under the automation, and why. */
export interface PatternIssue {
  readonly path: readonly (string | number)[]
  readonly issue: string
}

/** The refused `matches` conditions of one condition group at `at`, each told after `prefix`. */
const groupPatternIssues = (
  group: unknown,
  at: readonly (string | number)[],
  where: { readonly prefix: string; readonly resolved: boolean }
): readonly PatternIssue[] => {
  const { prefix, resolved } = where
  const conditions =
    isRecord(group) && Array.isArray(group['conditions']) ? group['conditions'] : []
  return conditions.flatMap((condition: unknown, index) => {
    if (!isRecord(condition) || typeof condition['operator'] !== 'string') return []
    const refusal = patternValueRefusal(
      { operator: condition['operator'], value: condition['value'] },
      resolved
    )
    return refusal === undefined
      ? []
      : [{ path: [...at, 'conditions', index, 'value'], issue: `${prefix}: ${refusal}` }]
  })
}

/** The condition groups one step carries: its own `condition`, and each path's. */
const stepGroups = (action: Raw): readonly (readonly [unknown, readonly (string | number)[]])[] => {
  const props = isRecord(action['props']) ? action['props'] : {}
  const paths = Array.isArray(props['paths']) ? props['paths'] : []
  return [
    [props['condition'], ['props', 'condition']] as const,
    ...paths.map(
      (branch: unknown, index) =>
        [
          isRecord(branch) ? branch['condition'] : undefined,
          ['props', 'paths', index, 'condition'],
        ] as const
    ),
  ]
}

const patternIssuesIn = (
  automation: string,
  actions: unknown,
  at: readonly (string | number)[]
): readonly PatternIssue[] =>
  Array.isArray(actions)
    ? actions.flatMap((action: unknown, index) => {
        if (!isRecord(action)) return []
        const path = [...at, index]
        const prefix = `Automation '${automation}', step '${String(action['name'] ?? '')}'`
        return [
          ...stepGroups(action).flatMap(([group, below]) =>
            groupPatternIssues(group, [...path, ...below], { prefix, resolved: true })
          ),
          ...nestedLists(action).flatMap(([list, below]) =>
            patternIssuesIn(automation, list, [...path, ...below])
          ),
        ]
      })
    : []

/** The record triggers of an automation, under either key, each with its path. */
const triggerEntries = (
  automation: Raw
): readonly (readonly [Raw, readonly (string | number)[]])[] => {
  if (isRecord(automation['trigger'])) return [[automation['trigger'], ['trigger']]]
  const triggers = Array.isArray(automation['triggers']) ? automation['triggers'] : []
  return triggers.flatMap((entry: unknown, index) =>
    isRecord(entry) ? [[entry, ['triggers', index]] as const] : []
  )
}

/**
 * One issue per `matches` condition whose pattern, written in the config, the
 * pattern matcher cannot read: in a record trigger's condition, and in every
 * condition group a step carries at any depth (a `path/branch` path, a
 * `filter/continue`, a `flow/goto`), each naming the automation and the step.
 */
export const findPatternRefusals = (automation: Raw): readonly PatternIssue[] => {
  const name = String(automation['name'] ?? '')
  return [
    ...triggerEntries(automation).flatMap(([trigger, at]) =>
      // A record trigger's condition value is never filled in: a `{{` in it is literal text.
      groupPatternIssues(trigger['condition'], [...at, 'condition'], {
        prefix: `Automation '${name}', trigger '${String(trigger['name'] ?? trigger['type'] ?? '')}'`,
        resolved: false,
      })
    ),
    ...patternIssuesIn(name, automation['actions'], ['actions']),
  ]
}
