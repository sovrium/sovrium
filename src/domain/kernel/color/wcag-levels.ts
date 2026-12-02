/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The WCAG 2.x contrast thresholds, named once, and the grade a ratio earns.
 *
 * Every floor the platform holds a colour pair to reads these rather than a
 * bare `4.5`, so the validation that refuses a pair, the stylesheet that
 * raises one and the badge that grades one cannot disagree.
 */

/** WCAG 2.x AA: the ratio body text must reach against its ground. */
export const WCAG_AA_TEXT_RATIO = 4.5

/** WCAG 2.x AA for large text and UI components. */
export const WCAG_AA_LARGE_TEXT_RATIO = 3

/** WCAG 2.x AAA: the enhanced ratio for body text. */
const WCAG_AAA_TEXT_RATIO = 7

/** A WCAG grade at normal body-text size. */
export type ContrastLevel = 'AAA' | 'AA' | 'fail'

/**
 * The WCAG grade of a ratio, at NORMAL body-text size rather than at the
 * large-text thresholds: a design-system token is documented once and used at
 * whatever size the author reaches for, so grading it at the lenient threshold
 * would certify a pair that fails wherever it is most read.
 */
export const contrastLevelOf = (ratio: number): ContrastLevel =>
  ratio >= WCAG_AAA_TEXT_RATIO ? 'AAA' : ratio >= WCAG_AA_TEXT_RATIO ? 'AA' : 'fail'
