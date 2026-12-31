/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A regular expression run in time proportional to the text it reads: a
 * Thompson automaton with captures, run as a Pike VM (the method RE2 uses).
 * One pass over a text holds at most one thread per instruction per
 * character, so a search costs at most `(L + 1) × P` steps for a text of L
 * characters, P being the program's size ({@link patternProgramSize}).
 *
 * It reads the subset the shared shape check admits: literals and escapes,
 * classes with ranges and negation, `\d \w \s` and their negations, `.`,
 * `^ $ \b \B`, groups (capturing, non-capturing, named), alternation, and the
 * quantifiers `* + ? {n} {n,} {n,m}`, greedy or lazy. Anything else is not a
 * program (`undefined`), and the caller refuses it before any text is read.
 * Matches are found leftmost-first, as JavaScript finds them for this subset;
 * letter case is folded character by character when asked, each position
 * of the text mapped once per pass. Pure, no I/O.
 */

import { caseOf, isWord, type Position, type TestCounter } from './linear-pattern-characters'
import { visitCost, weightOf, type Inst, type PatternProgram } from './linear-pattern-program'
import type { AssertKind } from './linear-pattern-syntax'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- an automaton's threads, built and walked in one bounded pass, local to each call */

/** One match: where it starts and ends (UTF-16 offsets), and its captures. */
export interface PatternMatch {
  readonly index: number
  readonly end: number
  readonly captures: readonly (string | undefined)[]
  readonly named: Readonly<Record<string, string | undefined>>
}

interface Thread {
  readonly pc: number
  readonly caps: Int32Array
}

/** What a run counts: the comparisons its classes make, and the case mappings it makes. */
export interface MatchCounter extends TestCounter {
  mappings: number
}

/** What a run reads: the text's code points, their offsets, and the step budget. */
interface Run {
  readonly program: PatternProgram
  readonly cps: readonly number[]
  readonly offsets: readonly number[]
  readonly take: (steps: number) => boolean
  readonly seen: Int32Array
  /** Each position's case, mapped the first time it is read in this pass. */
  readonly positions: (Position | undefined)[]
  readonly counter: MatchCounter
  generation: number
}

/** The character at `at`, its case mapped once per pass when the program folds it. */
const positionAt = (run: Run, at: number): Position => {
  const known = run.positions[at]
  if (known !== undefined) return known
  const cp = run.cps[at] ?? 0
  const position = run.program.ignoreCase ? caseOf(cp) : { cp, upper: cp, fold: cp }
  if (run.program.ignoreCase) run.counter.mappings += 2
  run.positions[at] = position
  return position
}

/** Whether the character at `at` is a word character, its folded forms too when case is folded. */
const isWordAt = (run: Run, at: number): boolean => {
  if (at < 0 || at >= run.cps.length) return false
  const position = positionAt(run, at)
  return isWord(position.cp) || isWord(position.upper) || isWord(position.fold)
}

const holds = (run: Run, kind: AssertKind, at: number): boolean => {
  if (kind === 'start') return at === 0
  if (kind === 'end') return at === run.cps.length
  const before = isWordAt(run, at - 1)
  const after = isWordAt(run, at)
  return kind === 'word' ? before !== after : before === after
}

/** The threads an empty move leads to, the preferred one last (it is taken first off the stack). */
const followed = (
  run: Run,
  thread: Thread,
  inst: Exclude<Inst, { readonly op: 'char' | 'match' }>,
  at: number
): readonly Thread[] => {
  switch (inst.op) {
    case 'jmp':
      return [{ pc: inst.x, caps: thread.caps }]
    case 'split':
      return [
        { pc: inst.y, caps: thread.caps },
        { pc: inst.x, caps: thread.caps },
      ]
    case 'save': {
      const caps = thread.caps.slice()
      caps[inst.slot] = at
      return [{ pc: thread.pc + 1, caps }]
    }
    case 'assert':
      return holds(run, inst.kind, at) ? [{ pc: thread.pc + 1, caps: thread.caps }] : []
  }
}

/** Adds a thread and every thread its empty moves reach, in priority order; false once out of steps. */
const addThread = (run: Run, list: Thread[], start: Thread, at: number): boolean => {
  const stack: Thread[] = [start]
  const cost = visitCost(run.program)
  while (stack.length > 0) {
    const thread = stack.pop()!
    if (run.seen[thread.pc] === run.generation) continue
    run.seen[thread.pc] = run.generation
    const inst = run.program.insts[thread.pc]!
    if (!run.take(cost * weightOf(inst))) return false
    if (inst.op === 'char' || inst.op === 'match') list.push(thread)
    else stack.push(...followed(run, thread, inst, at))
  }
  return true
}

/**
 * One step of the threads at `at`, in priority order: the first reaching the
 * match ends the step (the threads after it would only match later in
 * priority); each other thread reading its character moves to `next`.
 */
const stepThreads = (
  run: Run,
  current: readonly Thread[],
  at: number
): { readonly next: Thread[]; readonly matched: Int32Array | undefined } | 'over' => {
  run.generation += 1
  const next: Thread[] = []
  for (const thread of current) {
    const inst = run.program.insts[thread.pc]!
    if (inst.op === 'match') return { next, matched: thread.caps }
    const reads =
      inst.op === 'char' && at < run.cps.length && inst.test(positionAt(run, at), run.counter)
    if (reads && !addThread(run, next, { pc: thread.pc + 1, caps: thread.caps }, at + 1)) {
      return 'over'
    }
  }
  return { next, matched: undefined }
}

/** The leftmost-first match starting at or after `from`; none; or `over` once the steps run out. */
const runFrom = (run: Run, from: number): Int32Array | undefined | 'over' => {
  // The threads of one position share a generation: a thread already on the
  // list at an instruction keeps it, so the list holds one thread per instruction.
  run.generation += 1
  let current: Thread[] = []
  let matched: Int32Array | undefined
  for (let at = from; at <= run.cps.length; at++) {
    if (matched === undefined) {
      const caps = new Int32Array(run.program.slots).fill(-1)
      if (!addThread(run, current, { pc: 0, caps }, at)) return 'over'
    }
    if (current.length === 0 && matched !== undefined) break
    const stepped = stepThreads(run, current, at)
    if (stepped === 'over') return 'over'
    matched = stepped.matched ?? matched
    current = stepped.next
  }
  return matched
}

/** A match read from its capture slots, offsets in UTF-16 units. */
const matchOf = (run: Run, text: string, caps: Int32Array): PatternMatch => {
  const offset = (slot: number) => run.offsets[caps[slot] ?? 0] ?? 0
  const captures = Array.from({ length: run.program.slots / 2 }, (_group, group) =>
    (caps[group * 2] ?? -1) < 0 || (caps[group * 2 + 1] ?? -1) < 0
      ? undefined
      : text.slice(offset(group * 2), offset(group * 2 + 1))
  )
  // No prototype: a name a replacement asks for reads only the pattern's own groups.
  const named: Readonly<Record<string, string | undefined>> = Object.assign(
    Object.create(null) as Record<string, string | undefined>,
    Object.fromEntries([...run.program.names].map(([name, group]) => [name, captures[group]]))
  )
  return { index: offset(0), end: offset(1), captures, named }
}

/** A run of `program` over `text`: its code points and their offsets read once. */
const runOf = (
  program: PatternProgram,
  text: string,
  take: (steps: number) => boolean,
  counter: MatchCounter
): Run => {
  const cps: number[] = []
  const offsets: number[] = []
  let unit = 0
  for (const char of text) {
    cps.push(char.codePointAt(0) ?? 0)
    offsets.push(unit)
    unit += char.length
  }
  offsets.push(unit)
  return {
    program,
    cps,
    offsets,
    take,
    seen: new Int32Array(program.insts.length),
    positions: Array.from<Position | undefined>({ length: cps.length }),
    counter,
    generation: 0,
  }
}

/** The matches of a run, left to right, without overlap, until `limit` are found. */
const matchUpTo = (run: Run, text: string, limit: number): readonly PatternMatch[] | 'over' => {
  const matches: PatternMatch[] = []
  let from = 0
  while (from <= run.cps.length && matches.length < limit) {
    const found = runFrom(run, from)
    if (found === 'over') return 'over'
    if (found === undefined) break
    matches.push(matchOf(run, text, found))
    const start = found[0] ?? 0
    const end = found[1] ?? 0
    from = end > start ? end : end + 1
  }
  return matches
}

/**
 * Every match of `program` in `text`, left to right, without overlap; each
 * step taken from `take`, and `over` once it answers no. A text of L code
 * points costs at most `(L + 1) × P` steps when no match is found; each match
 * found restarts the search where it ended.
 */
export const matchAll = (
  program: PatternProgram,
  text: string,
  take: (steps: number) => boolean,
  counter: MatchCounter = { comparisons: 0, mappings: 0 }
): readonly PatternMatch[] | 'over' =>
  matchUpTo(runOf(program, text, take, counter), text, Number.POSITIVE_INFINITY)

/**
 * The first `limit` matches of `program` in `text`, as {@link matchAll} finds
 * them: a caller asking whether there is one passes 1 and spends no step past
 * the first match.
 */
export const matchFirst = (
  program: PatternProgram,
  text: string,
  take: (steps: number) => boolean,
  limit: number
): readonly PatternMatch[] | 'over' =>
  matchUpTo(runOf(program, text, take, { comparisons: 0, mappings: 0 }), text, limit)
