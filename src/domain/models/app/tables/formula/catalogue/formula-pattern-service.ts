/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the regular-expression family runs an author's pattern: the shared
 * shape check first (at most 256 characters, no back-reference, no
 * look-around), the text cap next, then the kernel's
 * linear matcher, whose steps are charged to the formula meter before they
 * are spent, one meter step for every started 32 matcher steps. A pattern the
 * matcher does not read, or one past its program ceiling, is refused without
 * the text being read. A replacement text is expanded over the matcher's
 * captures as JavaScript's `String.prototype.replace` expands it, its result
 * judged against the text cap and charged to the meter before it is built.
 * Pure.
 */

import { matchAll, type PatternMatch } from '@/domain/kernel/matching/linear-pattern'
import { compilePattern, isProgram } from '@/domain/kernel/matching/linear-pattern-program'
import { isRunnablePattern } from '@/domain/kernel/matching/pattern-shape'
import {
  codePointCount,
  codePointsIn,
  TEXT_CAP,
  textStepsOf,
  withinTextCap,
  type FormulaMeter,
} from './formula-text-service'

/** Matcher steps one meter step pays for. */
const MATCHER_STEPS_PER_METER_STEP = 32

/** What running a pattern gives: its matches, `refused` (cannot run), or `over` (the meter refused). */
export type PatternRun = readonly PatternMatch[] | 'refused' | 'over'

/**
 * A matcher budget drawn from `meter`: each request first asks the meter for
 * the 32-step blocks it starts, so the meter is charged ⌈matcher steps / 32⌉
 * in all, before the matcher spends them.
 */
const drawnFrom = (meter: FormulaMeter): ((steps: number) => boolean) => {
  const state = { spent: 0, covered: 0 }
  return (steps) => {
    const needed = state.spent + steps
    if (needed > state.covered) {
      const blocks = Math.ceil((needed - state.covered) / MATCHER_STEPS_PER_METER_STEP)
      if (!meter.take(blocks)) return false
      // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- the budget's own running totals, local to one call
      state.covered += blocks * MATCHER_STEPS_PER_METER_STEP
    }
    // eslint-disable-next-line functional/immutable-data, functional/no-expression-statements -- the budget's own running totals, local to one call
    state.spent = needed
    return true
  }
}

/** Every match of `pattern` in `text`, or why there is none to give. */
export const runFormulaPattern = (
  text: string,
  pattern: string,
  meter: FormulaMeter
): PatternRun => {
  if (!isRunnablePattern(pattern) || !withinTextCap(codePointCount(text))) return 'refused'
  const program = compilePattern(pattern, false)
  if (!isProgram(program)) return 'refused'
  return matchAll(program, text, drawnFrom(meter))
}

/** A `$` reference of a replacement text, with or without named groups to read. */
const REFERENCE_WITH_NAMES = /\$(\d{1,2}|<[^>]*>|[$&`'])?/g
const REFERENCE_WITHOUT_NAMES = /\$(\d{1,2}|[$&`'])?/g

/** `$1` to `$99`: two digits when they name a group, else one; the reference as written otherwise. */
const numbered = (digits: string, captures: readonly (string | undefined)[]): string => {
  const groups = captures.length - 1
  const both = Number(digits)
  if (digits.length === 2 && both >= 1 && both <= groups) return captures[both] ?? ''
  const first = Number(digits[0])
  const rest = digits.slice(1)
  return first >= 1 && first <= groups ? (captures[first] ?? '') + rest : `$${digits}`
}

/** A named capture of the pattern's own groups (never an inherited member); empty when unmatched or unknown. */
const namedCapture = (match: PatternMatch, reference: string): string => {
  const name = reference.slice(1, -1)
  return Object.hasOwn(match.named, name) ? (match.named[name] ?? '') : ''
}

/** What one reference (what follows its `$`) stands for over `match`. */
const referenceOf = (reference: string, match: PatternMatch, text: string): string => {
  if (reference === '$') return '$'
  if (reference === '&') return match.captures[0] ?? ''
  if (reference === '`') return text.slice(0, match.index)
  if (reference === "'") return text.slice(match.end)
  if (reference.startsWith('<')) return namedCapture(match, reference)
  return numbered(reference, match.captures)
}

/** `template` with its `$` references expanded over one match of `text`. */
const expand = (template: string, match: PatternMatch, text: string, hasNames: boolean): string =>
  template.replace(
    hasNames ? REFERENCE_WITH_NAMES : REFERENCE_WITHOUT_NAMES,
    (whole, reference: string | undefined) =>
      reference === undefined ? whole : referenceOf(reference, match, text)
  )

/** `$1` to `$99`, measured in code points without being built: as {@link numbered} reads it. */
const numberedLength = (digits: string, captures: readonly (string | undefined)[]): number => {
  const groups = captures.length - 1
  const both = Number(digits)
  if (digits.length === 2 && both >= 1 && both <= groups) {
    return codePointCount(captures[both] ?? '')
  }
  const first = Number(digits[0])
  return first >= 1 && first <= groups
    ? codePointCount(captures[first] ?? '') + digits.length - 1
    : digits.length + 1
}

/** The code points one reference stands for over `match`, read from what the match already holds. */
const referenceLength = (reference: string, match: PatternMatch, text: string): number => {
  if (reference === '$') return 1
  if (reference === '&') return codePointCount(match.captures[0] ?? '')
  if (reference === '`') return codePointsIn(text, 0, match.index)
  if (reference === "'") return codePointsIn(text, match.end)
  if (reference.startsWith('<')) return codePointCount(namedCapture(match, reference))
  return numberedLength(reference, match.captures)
}

/* eslint-disable functional/no-let, functional/no-loop-statements, functional/no-expression-statements -- one walk over the template's references, stopping as soon as the total passes the limit */

/**
 * The code points `template` expands to over one match of `text`, measured
 * without building the expansion: each reference's length is read from the
 * match (`index`, `end`, `captures`) and the text. The walk stops once the
 * total passes `limit`, answering a value over it.
 */
export const expandedLength = (
  template: string,
  match: PatternMatch,
  text: string,
  how: { readonly hasNames: boolean; readonly limit?: number }
): number => {
  const references = how.hasNames ? REFERENCE_WITH_NAMES : REFERENCE_WITHOUT_NAMES
  const limit = how.limit ?? Number.POSITIVE_INFINITY
  let total = 0
  let from = 0
  for (const found of template.matchAll(references)) {
    const reference = found[1]
    total += codePointsIn(template, from, found.index)
    total +=
      reference === undefined ? codePointCount(found[0]) : referenceLength(reference, match, text)
    from = found.index + found[0].length
    if (total > limit) return total
  }
  return total + codePointsIn(template, from)
}

/* eslint-enable functional/no-let, functional/no-loop-statements, functional/no-expression-statements -- the walk above is the only one */

/** What replacing gives: the text, `tooLong` past the text cap, or `over` once the meter refused. */
export type Replaced = { readonly text: string } | 'tooLong' | 'over'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/prefer-immutable-types, no-restricted-syntax -- the result's pieces and totals, gathered in one pass local to one call (a spread per match would copy the list once per match) */

/**
 * The pieces of the result so far, their code points and code units; `past`
 * once over the cap, `over` once the meter refused the walk of a template.
 */
interface Pieces {
  readonly pieces: string[]
  from: number
  points: number
  units: number
  past: boolean
  over: boolean
}

/** Adds the pieces one match contributes; the result is past the cap once its code points are. */
const addPieces = (state: Pieces, added: readonly string[], from: number): Pieces => {
  added.forEach((piece) => {
    state.pieces.push(piece)
    state.points += codePointCount(piece)
    state.units += piece.length
  })
  state.from = from
  state.past = !withinTextCap(state.points)
  return state
}

/**
 * Adds one match's pieces once they are measured: the text before the match,
 * then the expansion, whose length is measured against the cap still left
 * before it is built. Past the cap, nothing more is built.
 */
const addMatch = (
  state: Pieces,
  match: PatternMatch,
  input: {
    readonly text: string
    readonly template: string
    readonly hasNames: boolean
    readonly meter: FormulaMeter
  }
): Pieces => {
  const { text, template, hasNames, meter } = input
  // Each match walks the template to measure it: that walk is charged first.
  if (!meter.take(textStepsOf(template.length))) {
    state.over = true
    state.past = true
    return state
  }
  const before = text.slice(state.from, match.index)
  const left = TEXT_CAP - state.points - codePointCount(before)
  if (left < 0 || expandedLength(template, match, text, { hasNames, limit: left }) > left) {
    state.past = true
    return state
  }
  return addPieces(state, [before, expand(template, match, text, hasNames)], match.end)
}

/* eslint-enable functional/immutable-data, functional/no-expression-statements, functional/prefer-immutable-types, no-restricted-syntax -- the pass above is the only mutable one */

/**
 * `text` with each of `matches` replaced by `template` expanded over it. The
 * result's code points are added up match by match, and the result is judged
 * against the text cap before it is joined (`tooLong`, the pieces past it
 * never built); it is then charged to the meter before it is joined, as the
 * text functions charge what they produce. Each match's walk of the template
 * is charged before it is measured.
 */
export const replaceMatches = (
  text: string,
  matches: readonly PatternMatch[],
  template: string,
  meter: FormulaMeter
): Replaced => {
  const hasNames = matches.some((match) => Object.keys(match.named).length > 0)
  const read = matches.reduce<Pieces>(
    (state, match) =>
      state.past ? state : addMatch(state, match, { text, template, hasNames, meter }),
    { pieces: [], from: 0, points: 0, units: 0, past: false, over: false }
  )
  const whole = read.past ? read : addPieces(read, [text.slice(read.from)], text.length)
  if (whole.over) return 'over'
  if (whole.past) return 'tooLong'
  return meter.take(textStepsOf(whole.units)) ? { text: whole.pieces.join('') } : 'over'
}
