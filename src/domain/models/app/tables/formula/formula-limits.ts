/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { PATTERN_MAX_CHARACTERS } from '@/domain/kernel/matching/pattern-shape'

/**
 * The ceilings of the formula language held in one place. The parser enforces the text, depth,
 * field-count and pattern ceilings; the evaluator the rest.
 */
export const FORMULA_LIMITS = {
  /** Formula text, in characters, checked before the formula is read. */
  textCharacters: 8192,
  /** Syntax-tree depth: a call or an operator wrapping another; parentheses add none. */
  depth: 64,
  /** Distinct fields one table formula reads. */
  fieldsRead: 100,
  /** A text result, in characters (32 KB). */
  textResultCharacters: 32 * 1024,
  /** A list or array result, in elements. */
  listElements: 100_000,
  /** A regular expression pattern, in characters. */
  patternCharacters: PATTERN_MAX_CHARACTERS,
  /** The text a regular expression reads, in characters. */
  patternInputCharacters: 32 * 1024,
  /** Evaluation steps of one sheet recalculation. */
  sheetSteps: 1_000_000,
  /** Milliseconds of one sheet recalculation on the server. */
  sheetMilliseconds: 2000,
  /** Named-function recursion in a sheet. */
  recursion: 32,
  /** Iterative calculation in a sheet. */
  iterations: 1000,
} as const

/**
 * Parenthesis and call nesting past which a formula is not read further: far
 * beyond the depth ceiling, it bounds the reader's own recursion so a formula
 * of nested parentheses cannot exhaust the stack before the depth is measured.
 */
export const READER_NESTING_GUARD = 2048
