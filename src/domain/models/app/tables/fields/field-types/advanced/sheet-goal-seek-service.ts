/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The search of a goal seek: the number for the changing cell that makes the
 * formula of `set` give `to`, by the secant method, exactly as the manual
 * states it and in IEEE doubles, so the same document always gives the same
 * answer.
 *
 * - x₀ is where the search starts (the changing cell's number, or 0); every
 *   value of f is computed, f(x₀) included.
 * - After each computation, in this order: f is not a finite number, not
 *   found; |f(x) − to| ≤ 1e-7 × max(1, |to|), found at x; the computations
 *   made equal `tries`, not found.
 * - x₁ = x₀ + max(1, |x₀|) × 0.01; then x₂ = x₁ − ((f₁ − to) × (x₁ − x₀)) /
 *   (f₁ − f₀), until found or not: f₁ = f₀, or an x₂ that is not finite, is
 *   not found.
 *
 * The computation is a parameter (the server's recalculation passes one that
 * writes x, computes the cells reading it again under the batch's one step
 * counter and reads `set`), so this module holds no formula language and no
 * counter of its own. Server only: the editor never runs a goal seek, it
 * sends one. Pure: no I/O, no Effect.
 */

import { GOAL_SEEK_MAX_TRIES } from './sheet-field-operations'
import { refuse, type SheetBatchRefusal } from './sheet-working-copy-service'

/** The tolerance of a goal seek, relative to the value sought when it is above 1. */
const TOLERANCE = 1e-7

/** One computation of the model at x: the formula's number, `undefined` when not one, or the batch's refusal. */
export type GoalComputation = (x: number) => number | undefined | SheetBatchRefusal

/** A goal seek's model, read once (`goalModelOf`, on the server): compute it at a value of the changing cell, and the steps used so far. */
export interface GoalModel {
  /** Where the search starts: the changing cell's number, or 0 when it holds none. */
  readonly start: number
  readonly compute: GoalComputation
  readonly steps: () => number
  readonly parts: () => Readonly<Record<'reading' | 'graph' | 'evaluating', number>>
}

/** What a goal seek's model may be told of, for the unit contracts: the counter opened, each cell written. */
export interface GoalSeams {
  readonly onCounter?: () => void
  readonly onWrite?: () => void
}

/** A goal seek found: the value of the changing cell, and the computations it took. */
export interface GoalFound {
  readonly kind: 'found'
  readonly x: number
  readonly computations: number
}

/** What a goal seek asks: the formula's cell, the value sought, the cell changed, and how many tries. */
interface Goal {
  readonly set: string
  readonly to: number
  readonly changing: string
  readonly tries?: number | undefined
}

const notFound = (goal: Goal, computations: number): SheetBatchRefusal =>
  refuse(
    `Goal seek found no value of ${goal.changing} for which ${goal.set} gives ${String(goal.to)}, in ${computations} tries`,
    'sheet-goal-not-found'
  )

/** What one computation tells the search: stop with an answer, or go on with f(x). */
type Judged = GoalFound | SheetBatchRefusal | { readonly kind: 'value'; readonly f: number }

/** One computation made, the `made`-th, judged in the contract's order. */
const judged = (goal: Goal, computed: number | undefined, x: number, made: number): Judged => {
  if (computed === undefined || !Number.isFinite(computed)) return notFound(goal, made)
  if (Math.abs(computed - goal.to) <= TOLERANCE * Math.max(1, Math.abs(goal.to)))
    return { kind: 'found', x, computations: made }
  return made >= Math.min(goal.tries ?? GOAL_SEEK_MAX_TRIES, GOAL_SEEK_MAX_TRIES)
    ? notFound(goal, made)
    : { kind: 'value', f: computed }
}

/** Computes the model at x as the `made`-th computation, and judges it. */
const tryAt = (goal: Goal, compute: GoalComputation, x: number, made: number): Judged => {
  const computed = compute(x)
  return typeof computed === 'object' ? computed : judged(goal, computed, x, made)
}

/** The secant walk's two last points, and the computations made so far. */
interface Walk {
  readonly x0: number
  readonly f0: number
  readonly x1: number
  readonly made: number
}

/** The secant walk from its two last points: at most `tries` computations deep, so it never recurses past 100. */
const walk = (goal: Goal, compute: GoalComputation, at: Walk): GoalFound | SheetBatchRefusal => {
  const step = tryAt(goal, compute, at.x1, at.made + 1)
  if (step.kind !== 'value') return step
  if (step.f === at.f0) return notFound(goal, at.made + 1)
  const x2 = at.x1 - ((step.f - goal.to) * (at.x1 - at.x0)) / (step.f - at.f0)
  if (!Number.isFinite(x2)) return notFound(goal, at.made + 1)
  return walk(goal, compute, { x0: at.x1, f0: step.f, x1: x2, made: at.made + 1 })
}

/**
 * The goal seek of {@link Goal} from `start`, computing through `compute`:
 * found at the x whose computation was the last one made (so the working
 * copy holds its values), or the refusal of the whole batch, not found or at
 * the step ceiling.
 */
export const seekGoal = (
  goal: Goal,
  start: number,
  compute: GoalComputation
): GoalFound | SheetBatchRefusal => {
  const first = tryAt(goal, compute, start, 1)
  if (first.kind !== 'value') return first
  const x1 = start + Math.max(1, Math.abs(start)) * 0.01
  return walk(goal, compute, { x0: start, f0: first.f, x1, made: 1 })
}
