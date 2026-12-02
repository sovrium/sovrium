/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a find runs: a literal text, searched as a string (it cannot
 * backtrack), or a pattern, judged by the one shape check every author's
 * pattern goes through and then run on the linear matcher
 * (`@/domain/kernel/matching/linear-pattern`), never on the backtracking
 * engine. A pattern is refused when the shape check refuses it, when it holds
 * a construct the matcher does not read (named), when it compiles to more
 * than 2048 steps, or when it can match without reading a character. A
 * search of a text of L
 * characters costs at most `(L + 1) × P` steps, P being
 * {@link sheetPatternProgramSize}; the batch charges that before it runs.
 * Pure for its callers: no I/O, no Effect.
 */

import { matchAll, type PatternMatch } from '@/domain/kernel/matching/linear-pattern'
import {
  compilePattern,
  isProgram,
  patternProgramSize,
  type CompiledPattern,
} from '@/domain/kernel/matching/linear-pattern-program'
import { isRunnablePattern } from '@/domain/kernel/matching/pattern-shape'
import { refuse, type SheetBatchRefusal } from './sheet-working-copy-service'
import type { SheetOperation } from './sheet-field-operations'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- a literal text's matches walked once with the expression's own index */

type FindReplace = Extract<SheetOperation, { readonly op: 'findReplace' }>

/** What a search looks for, and how. */
export type SheetFindQuery = Pick<
  FindReplace,
  'find' | 'matchCase' | 'matchEntireCell' | 'searchByRegex' | 'includeFormulas'
>

/** The most steps a pattern may compile to. */
const PATTERN_MOST_STEPS = 2048

/** One match: where it starts and ends, and its captures. */
export type SheetFound = PatternMatch

/** How a query searches a text: every match, each step taken from `take`, or `over` once it answers no. */
export interface SheetSearcher {
  /** P: what one character of a searched text costs, 0 for a literal text. */
  readonly size: number
  /** The capturing groups a replacement may name, and whether any has a name. */
  readonly groups: number
  readonly named: boolean
  readonly find: (text: string, take: (steps: number) => boolean) => readonly SheetFound[] | 'over'
}

const SYNTAX = /[$()*+.?[\\\]^{|}]/g

/** The source a search compiles: the pattern, or the text escaped; wrapped to the whole text when asked. */
const sourceOf = (query: SheetFindQuery): string => {
  const source = query.searchByRegex === true ? query.find : query.find.replace(SYNTAX, '\\$&')
  return query.matchEntireCell === true ? `^(?:${source})$` : source
}

/** A literal text's searcher: an escaped expression, which cannot backtrack. */
const literalSearcher = (query: SheetFindQuery): SheetSearcher => {
  // eslint-disable-next-line sovrium/no-dynamic-regexp -- a literal text, every syntax character escaped: it matches one text and cannot backtrack
  const expression = new RegExp(sourceOf(query), query.matchCase === true ? 'gu' : 'giu')
  return {
    ...{ size: 0, groups: 0, named: false },
    find: (text) => {
      expression.lastIndex = 0
      const found: SheetFound[] = []
      for (let match = expression.exec(text); match !== null; match = expression.exec(text)) {
        found.push({
          index: match.index,
          end: match.index + match[0].length,
          captures: [match[0]],
          named: {},
        })
      }
      return found
    },
  }
}

/** Whether a pattern is valid ECMAScript with the flags a search gives it; compiled, never run. */
const isValidSyntax = (query: SheetFindQuery): boolean => {
  try {
    // eslint-disable-next-line sovrium/no-dynamic-regexp -- compiled only to learn whether the author's pattern is valid syntax with these flags, never run against any text
    return new RegExp(sourceOf(query), query.matchCase === true ? 'u' : 'iu').source.length >= 0
  } catch {
    return false
  }
}

/** A pattern compiled, once the shape check and the syntax take it; none otherwise. */
const compiledOf = (query: SheetFindQuery): CompiledPattern | undefined =>
  isRunnablePattern(query.find) && isValidSyntax(query)
    ? compilePattern(sourceOf(query), query.matchCase !== true)
    : undefined

/** P for a query: its pattern's compiled size; 0 for a literal text or a pattern that cannot run. */
export const sheetPatternProgramSize = (query: SheetFindQuery): number => {
  if (query.searchByRegex !== true) return 0
  const compiled = compiledOf(query)
  return compiled !== undefined && isProgram(compiled) ? patternProgramSize(compiled) : 0
}

const patternRefusal = (query: SheetFindQuery, reason: string): SheetBatchRefusal =>
  refuse(`Pattern ${query.find} ${reason}`, 'sheet-find-pattern')

/**
 * The refusal of a search whose pattern cannot be run, judged before any
 * work is counted; a literal text is never refused.
 */
export const sheetFindRefusalOf = (query: SheetFindQuery): SheetBatchRefusal | undefined => {
  if (query.searchByRegex !== true) return undefined
  const compiled = compiledOf(query)
  if (compiled === undefined) {
    return patternRefusal(
      query,
      'cannot be used: back-references and look-around are not allowed, and a pattern holds at most 256 characters'
    )
  }
  if (typeof compiled === 'object' && 'unread' in compiled) {
    return patternRefusal(query, `cannot be used: ${compiled.unread} is not read by the search`)
  }
  if (compiled === 'tooLarge' || patternProgramSize(compiled) > PATTERN_MOST_STEPS) {
    return patternRefusal(
      query,
      `cannot be used: it repeats too much to be searched; a pattern compiles to at most ${PATTERN_MOST_STEPS} steps`
    )
  }
  return compiled.readsNothing
    ? patternRefusal(
        query,
        'can match without reading a character, so it would match between characters'
      )
    : undefined
}

/** How a query searches; none for a pattern {@link sheetFindRefusalOf} refuses. */
export const searcherOf = (query: SheetFindQuery): SheetSearcher | undefined => {
  if (query.searchByRegex !== true) return literalSearcher(query)
  if (sheetFindRefusalOf(query) !== undefined) return undefined
  const program = compiledOf(query)
  if (program === undefined || !isProgram(program)) return undefined
  return {
    size: patternProgramSize(program),
    groups: program.slots / 2 - 1,
    named: program.names.size > 0,
    find: (text, take) => matchAll(program, text, take),
  }
}

/** The steps a search of `text` is charged for, as a budget it may not pass: `(L + 1) × P`. */
export const searchBudgetOf = (
  searcher: SheetSearcher,
  text: string
): ((steps: number) => boolean) => {
  let left = (text.length + 1) * searcher.size
  return (steps) => {
    if (steps > left) return false
    left -= steps
    return true
  }
}
