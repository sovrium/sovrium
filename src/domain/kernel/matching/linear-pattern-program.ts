/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A regular expression compiled for the linear matcher (`linear-pattern.ts`):
 * a Thompson automaton with captures, each instruction weighed in the
 * program's size P (a class by its search). Emission stops at the size
 * ceiling, every copy of a repeated body counting, an empty one included.
 * Pure, no I/O.
 */

import {
  matchesWithoutReading,
  parsePattern,
  type AssertKind,
  type Node,
  type Test,
} from './linear-pattern-syntax'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- an automaton's threads, built and walked in one bounded pass, local to each call */

/** A split: two threads, the first preferred. */
interface Split {
  readonly op: 'split'
  x: number
  y: number
}

interface Jump {
  readonly op: 'jmp'
  x: number
}

export type Inst =
  | { readonly op: 'char'; readonly test: Test; readonly weight: number }
  | Split
  | Jump
  | { readonly op: 'save'; readonly slot: number }
  | { readonly op: 'assert'; readonly kind: AssertKind }
  | { readonly op: 'match' }

/** A compiled pattern: its instructions, its capture slots and its groups' names. */
export interface PatternProgram {
  readonly insts: readonly Inst[]
  readonly slots: number
  readonly names: ReadonlyMap<string, number>
  readonly ignoreCase: boolean
  /** Whether it can match without reading a character (`a*`, `\b`, `a|^`). */
  readonly readsNothing: boolean
}

/** What compiling counts: each copy of a repeated body it emits, an empty one included. */
export interface EmissionCounter {
  emissions: number
}

/** The most instructions a pattern may compile to before it is refused as too large. */
export const PATTERN_MAX_PROGRAM = 2048

/** The program being emitted: its instructions, and the copies of a repeated body that emitted none. */
interface Emission {
  readonly insts: Inst[]
  empty: number
  readonly counter: EmissionCounter
}

/** Whether the program has outgrown the ceiling, each empty body copy counting as one instruction. */
const outgrown = (state: Emission): boolean =>
  state.insts.length + state.empty > PATTERN_MAX_PROGRAM

/** Emits a node's instructions; stops once the program outgrows the ceiling. */
const emit = (node: Node, state: Emission): void => {
  if (outgrown(state)) return
  const { insts } = state
  switch (node.t) {
    case 'char':
      insts.push({ op: 'char', test: node.test, weight: node.weight })
      return
    case 'assert':
      insts.push({ op: 'assert', kind: node.kind })
      return
    case 'cat':
      node.items.forEach((item) => emit(item, state))
      return
    case 'group':
      emitGroup(node, state)
      return
    case 'alt':
      emitAlternation(node.items, state)
      return
    case 'rep':
      emitRepeat(node, state)
  }
}

/**
 * One copy of a repeated body. It counts against the ceiling while it is
 * emitted, and stays counted when it emitted nothing, so a repeat of an empty
 * body (`(?:){200}`, nested) stops at the ceiling like any other.
 */
const emitCopy = (body: Node, state: Emission): boolean => {
  if (outgrown(state)) return false
  state.counter.emissions += 1
  state.empty += 1
  const before = state.insts.length
  emit(body, state)
  if (state.insts.length > before) state.empty -= 1
  return !outgrown(state)
}

const emitGroup = (node: Extract<Node, { t: 'group' }>, state: Emission): void => {
  if (node.index !== undefined) state.insts.push({ op: 'save', slot: node.index * 2 })
  emit(node.body, state)
  if (node.index !== undefined) state.insts.push({ op: 'save', slot: node.index * 2 + 1 })
}

const emitAlternation = (items: readonly Node[], state: Emission): void => {
  const [first, ...rest] = items
  if (first === undefined) return
  if (rest.length === 0) return emit(first, state)
  const { insts } = state
  const split: Split = { op: 'split', x: insts.length + 1, y: 0 }
  insts.push(split)
  emit(first, state)
  const jump: Jump = { op: 'jmp', x: 0 }
  insts.push(jump)
  split.y = insts.length
  emitAlternation(rest, state)
  jump.x = insts.length
}

/** A split preferring `here` (greedy) or `there` (lazy). */
const splitOf = (lazy: boolean, here: number, there: number): Split =>
  lazy ? { op: 'split', x: there, y: here } : { op: 'split', x: here, y: there }

const emitRepeat = (node: Extract<Node, { t: 'rep' }>, state: Emission): void => {
  const { insts } = state
  for (let at = 0; at < node.min; at++) if (!emitCopy(node.body, state)) return
  if (!Number.isFinite(node.max)) {
    const start = insts.length
    const split = splitOf(node.lazy, start + 1, 0)
    insts.push(split)
    emitCopy(node.body, state)
    insts.push({ op: 'jmp', x: start })
    if (node.lazy) split.x = insts.length
    else split.y = insts.length
    return
  }
  const optional: Split[] = []
  for (let at = node.min; at < node.max && !outgrown(state); at++) {
    const split = splitOf(node.lazy, insts.length + 1, 0)
    optional.push(split)
    insts.push(split)
    if (!emitCopy(node.body, state)) break
  }
  for (const split of optional) {
    if (node.lazy) split.x = insts.length
    else split.y = insts.length
  }
}

/** What compiling a pattern gives: its program, the construct it did not read, or `tooLarge`. */
export type CompiledPattern = PatternProgram | { readonly unread: string } | 'tooLarge'

/** Whether a compiled pattern is a program. */
export const isProgram = (compiled: CompiledPattern): compiled is PatternProgram =>
  typeof compiled === 'object' && 'insts' in compiled

/**
 * The program of `source`, case folded when `ignoreCase`; the construct it
 * does not read; or `tooLarge` once its emission passes the ceiling, which
 * it stops at rather than emitting further. Each body copy emitted is
 * counted in `counter` when one is given.
 */
export const compilePattern = (
  source: string,
  ignoreCase: boolean,
  counter: EmissionCounter = { emissions: 0 }
): CompiledPattern => {
  const parsed = parsePattern(source, ignoreCase)
  if ('unread' in parsed) return parsed
  const state: Emission = { insts: [{ op: 'save', slot: 0 }], empty: 0, counter }
  emit(parsed.tree, state)
  if (outgrown(state)) return 'tooLarge'
  state.insts.push({ op: 'save', slot: 1 }, { op: 'match' })
  return {
    insts: state.insts,
    slots: (parsed.groups + 1) * 2,
    names: parsed.names,
    ignoreCase,
    readsNothing: matchesWithoutReading(parsed.tree),
  }
}

/** What one step of a thread costs: one, plus one for each 8 capture slots it may copy. */
export const visitCost = (program: PatternProgram): number => 1 + Math.ceil(program.slots / 8)

/** What an instruction weighs: a class its search, any other one. */
export const weightOf = (inst: Inst): number => (inst.op === 'char' ? inst.weight : 1)

/** P: the program's instructions, each by its weight, times what one visit costs. */
export const patternProgramSize = (program: PatternProgram): number =>
  program.insts.reduce((size, inst) => size + weightOf(inst), 0) * visitCost(program)
