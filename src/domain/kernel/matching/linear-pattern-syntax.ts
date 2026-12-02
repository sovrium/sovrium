/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The syntax the linear matcher reads (`linear-pattern.ts`), read into a
 * tree: literals and escapes, classes, `\d \w \s` and their negations, `.`,
 * `^ $ \b \B`, groups (capturing, non-capturing, named), alternation, and
 * the quantifiers `* + ? {n} {n,} {n,m}`, greedy or lazy. Anything else is no
 * tree, and the reader names the construct it did not read.
 *
 * A character is tested at a {@link Position}: its code point, and when case
 * is folded its upper case and its folded form (upper case, then lower case,
 * one code point each way), mapped once per position by the matcher. A class
 * is a sorted table of ranges searched by halves; its weight in the program's
 * size is 1 + ⌈log₂(r + 1)⌉ for r ranges, three times the search when case is
 * folded. Pure, no I/O.
 */

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements, functional/no-throw-statements, functional/prefer-immutable-types, no-restricted-syntax -- a recursive-descent reader over one pattern, local to one call: a construct it does not read abandons the whole pattern at once, caught at its single entry */

/** The largest count a repeat may give: past the matcher's program ceiling it is refused anyway. */
import {
  caseOf,
  CLASS_ESCAPES,
  inTable,
  LINE_BREAKS,
  tableOf,
  type Plain,
  type Position,
  type TestCounter,
} from './linear-pattern-characters'

export const PATTERN_COUNT_CEILING = 2049

/** Whether a character is one an atom takes. */
export type Test = (at: Position, counter: TestCounter) => boolean

/** A pattern read into a tree. */
export type Node =
  | { readonly t: 'char'; readonly test: Test; readonly weight: number }
  | { readonly t: 'cat' | 'alt'; readonly items: readonly Node[] }
  | { readonly t: 'group'; readonly index: number | undefined; readonly body: Node }
  | {
      readonly t: 'rep'
      readonly min: number
      readonly max: number
      readonly lazy: boolean
      readonly body: Node
    }
  | { readonly t: 'assert'; readonly kind: AssertKind }

/** An assertion between two characters. */
export type AssertKind = 'start' | 'end' | 'word' | 'notWord'

const CONTROL_ESCAPES: Readonly<Record<string, number>> = {
  n: 10,
  r: 13,
  t: 9,
  v: 11,
  f: 12,
  '0': 0,
}

/** A letter or a digit: escaped, it names a construct or nothing, never itself. */
const ALPHANUMERIC = /^[A-Za-z0-9]$/

/** A valid counted repeat at the start of a text: `{n}`, `{n,}` or `{n,m}`. */
const COUNT = /^\{\d+(?:,\d*)?\}/

/** Whether the `{` at `at` opens a valid count; any other `{` is a literal, as JavaScript reads it without `u`. */
const opensCount = (reader: Reader, at: number): boolean => {
  const close = reader.cps.indexOf(0x7d, at)
  if (close < 0) return false
  return COUNT.test(String.fromCodePoint(...reader.cps.slice(at, close + 1)))
}

/** Thrown inside the parser to abandon a pattern; carries the construct it did not read. */
class Unsupported extends Error {}

/** A parser over the pattern's code points. */
interface Reader {
  readonly cps: readonly number[]
  at: number
  groups: number
  readonly names: Map<string, number>
  readonly ignoreCase: boolean
}

const peek = (reader: Reader, ahead = 0): string | undefined => {
  const cp = reader.cps[reader.at + ahead]
  return cp === undefined ? undefined : String.fromCodePoint(cp)
}

/** The pattern's text from `from` to where the reader stands, the construct a refusal names. */
const textFrom = (reader: Reader, from: number): string =>
  String.fromCodePoint(...reader.cps.slice(from, Math.max(reader.at, from + 1)))

const unread = (reader: Reader, from: number): Unsupported =>
  new Unsupported(textFrom(reader, from))

const take = (reader: Reader): string => {
  const next = peek(reader)
  if (next === undefined) throw unread(reader, Math.max(reader.at - 1, 0))
  reader.at += 1
  return next
}

/** A code point given by hexadecimal digits, `\xHH`, `\uHHHH` or `\u{…}`. */
const hexEscape = (reader: Reader, kind: string, from: number): number => {
  const braced = kind === 'u' && peek(reader) === '{'
  if (braced) take(reader)
  const text = hexDigits(reader, braced ? Number.POSITIVE_INFINITY : kind === 'x' ? 2 : 4)
  if (braced && take(reader) !== '}') throw unread(reader, from)
  const complete = braced ? text !== '' : text.length === (kind === 'x' ? 2 : 4)
  if (!complete) throw unread(reader, from)
  return Number.parseInt(text, 16)
}

/** Up to `most` hexadecimal digits. */
const hexDigits = (reader: Reader, most: number): string => {
  let text = ''
  while (text.length < most && /^[0-9a-fA-F]$/.test(peek(reader) ?? '')) text += take(reader)
  return text
}

/** Reads a `{…}` after `\p`, so its refusal names the whole construct. */
const readBraced = (reader: Reader): void => {
  if (peek(reader) !== '{') return
  while (peek(reader) !== undefined && peek(reader) !== '}') take(reader)
  if (peek(reader) === '}') take(reader)
}

/** Reads the rest of an escape it does not read (`\p{…}`, `\cJ`), so its refusal names all of it. */
const unreadEscape = (reader: Reader, next: string, from: number): Unsupported => {
  if (next === 'p' || next === 'P') readBraced(reader)
  else if (next === 'c' && /^[A-Za-z]$/.test(peek(reader) ?? '')) take(reader)
  return unread(reader, from)
}

/**
 * An escape: a class (`\d`), or a code point. A character that is neither a
 * letter nor a digit stands for itself (`\@`, `\:`, `\-`, `\ `), as JavaScript
 * reads it without the `u` flag; a letter or digit that names nothing is not read.
 */
const escapeOf = (reader: Reader): Plain | number => {
  const from = reader.at - 1
  const next = take(reader)
  const known = CLASS_ESCAPES[next] ?? CONTROL_ESCAPES[next]
  if (known !== undefined) return known
  if (next === 'x' || next === 'u') return hexEscape(reader, next, from)
  if (!ALPHANUMERIC.test(next)) return next.codePointAt(0) ?? 0
  throw unreadEscape(reader, next, from)
}

/** A test of a plain predicate, case folded when asked: the character, its upper case or its folded form. */
const plainTest =
  (plain: Plain, ignoreCase: boolean): Test =>
  (at) =>
    plain(at.cp) || (ignoreCase && (plain(at.upper) || plain(at.fold)))

const charTest = (reader: Reader, cp: number): Test => {
  if (!reader.ignoreCase) return (at) => at.cp === cp
  const { fold } = caseOf(cp)
  return (at) => at.cp === cp || at.fold === fold
}

/** A class member: one code point, or a class escape. */
const classAtom = (reader: Reader): Plain | number => {
  const next = take(reader)
  return next === '\\' ? escapeOf(reader) : (next.codePointAt(0) ?? 0)
}

/** One member of a class: a range of code points (one alone is a range of one), or a class escape. */
const classMember = (reader: Reader): readonly [number, number] | Plain => {
  const start = reader.at
  const low = classAtom(reader)
  const ranges = peek(reader) === '-' && peek(reader, 1) !== ']'
  if (typeof low !== 'number') {
    if (!ranges) return low
    // A range from a class (`[\d-z]`) has no ends to read.
    take(reader)
    throw unread(reader, start)
  }
  if (!ranges) return [low, low]
  take(reader)
  const from = reader.at - 1
  const high = classAtom(reader)
  if (typeof high !== 'number' || high < low) throw unread(reader, from)
  return [low, high]
}

/** A bracketed class: a table of ranges and its escapes, negated or not, letter case folded when asked. */
const classOf = (reader: Reader): Node => {
  const negated = peek(reader) === '^'
  if (negated) take(reader)
  const ranges: (readonly [number, number])[] = []
  const escapes: Plain[] = []
  while (peek(reader) !== ']') {
    const member = classMember(reader)
    if (typeof member === 'function') escapes.push(member)
    else ranges.push(member)
  }
  take(reader)
  const table = tableOf(ranges)
  const holds = (cp: number, counter: TestCounter) =>
    inTable(table, cp, counter) || escapes.some((escape) => escape(cp))
  const { ignoreCase } = reader
  const test: Test = (at, counter) => {
    const inside =
      holds(at.cp, counter) || (ignoreCase && (holds(at.upper, counter) || holds(at.fold, counter)))
    return inside !== negated
  }
  const search = Math.ceil(Math.log2(table.length / 2 + escapes.length + 1))
  return { t: 'char', test, weight: 1 + (ignoreCase ? 3 : 1) * search }
}

const ASSERTS: Readonly<Record<string, AssertKind>> = { b: 'word', B: 'notWord' }

/** The atoms one character makes: any character but a line break, the text's start and end. */
const FIXED_ATOMS: Readonly<Record<string, Node>> = {
  '.': { t: 'char', test: (at) => !LINE_BREAKS.has(at.cp), weight: 1 },
  '^': { t: 'assert', kind: 'start' },
  $: { t: 'assert', kind: 'end' },
}

/** One atom: a character, a class, an assertion, or a group. */
const atomOf = (reader: Reader): Node => {
  const from = reader.at
  const next = take(reader)
  const fixed = FIXED_ATOMS[next]
  if (fixed !== undefined) return fixed
  if (next === '[') return classOf(reader)
  if (next === '(') return groupOf(reader)
  if (next === '\\') return escapedAtomOf(reader)
  // `}`, `]` and a `{` that opens no count are literals, as JavaScript reads them without `u`;
  // a count with nothing before it repeats nothing.
  if ('*+?)|'.includes(next) || (next === '{' && opensCount(reader, from))) {
    throw unread(reader, from)
  }
  return { t: 'char', test: charTest(reader, next.codePointAt(0) ?? 0), weight: 1 }
}

/** An atom after a backslash: a word boundary, a class escape, or an escaped character. */
const escapedAtomOf = (reader: Reader): Node => {
  const assert = ASSERTS[peek(reader) ?? '']
  if (assert !== undefined) {
    take(reader)
    return { t: 'assert', kind: assert }
  }
  const escaped = escapeOf(reader)
  const test =
    typeof escaped === 'number' ? charTest(reader, escaped) : plainTest(escaped, reader.ignoreCase)
  return { t: 'char', test, weight: 1 }
}

/** A named group's name, read and numbered. */
const namedGroup = (reader: Reader, from: number): number => {
  let name = ''
  while (peek(reader) !== '>') name += take(reader)
  take(reader)
  if (!/^[A-Za-z_$][\w$]*$/.test(name) || reader.names.has(name)) throw unread(reader, from)
  reader.groups += 1
  reader.names.set(name, reader.groups)
  return reader.groups
}

/** A group: capturing, non-capturing or named; look-around is no group here. */
const groupOf = (reader: Reader): Node => {
  const from = reader.at - 1
  let index: number | undefined
  if (peek(reader) === '?') {
    take(reader)
    const kind = take(reader)
    if (kind === '<' && peek(reader) !== '=' && peek(reader) !== '!') {
      index = namedGroup(reader, from)
    } else if (kind !== ':') throw unread(reader, from)
  } else {
    reader.groups += 1
    index = reader.groups
  }
  const body = alternationOf(reader)
  if (take(reader) !== ')') throw unread(reader, from)
  return { t: 'group', index, body }
}

/** A counted repeat `{n}`, `{n,}` or `{n,m}`. */
const countedOf = (reader: Reader): { readonly min: number; readonly max: number } => {
  const from = reader.at - 1
  let text = ''
  while (peek(reader) !== '}') text += take(reader)
  take(reader)
  const counted = /^(\d+)(,(\d*))?$/.exec(text)
  if (counted === null) throw unread(reader, from)
  const min = Number(counted[1])
  const max = counted[2] === undefined ? min : counted[3] === '' ? Infinity : Number(counted[3])
  if (max < min || min > PATTERN_COUNT_CEILING) throw unread(reader, from)
  return { min, max: Number.isFinite(max) ? Math.min(max, PATTERN_COUNT_CEILING) : max }
}

const QUANTIFIERS: Readonly<Record<string, { readonly min: number; readonly max: number }>> = {
  '*': { min: 0, max: Infinity },
  '+': { min: 1, max: Infinity },
  '?': { min: 0, max: 1 },
}

/** An atom and the quantifier after it, if any. */
const termOf = (reader: Reader): Node => {
  const body = atomOf(reader)
  const from = reader.at
  const next = peek(reader)
  const fixed = next === undefined ? undefined : QUANTIFIERS[next]
  if (fixed === undefined && (next !== '{' || !opensCount(reader, from))) return body
  take(reader)
  const bounds = fixed ?? countedOf(reader)
  if (body.t === 'assert') throw unread(reader, from)
  const lazy = peek(reader) === '?'
  if (lazy) take(reader)
  return { t: 'rep', ...bounds, lazy, body }
}

const sequenceOf = (reader: Reader): Node => {
  const items: Node[] = []
  while (peek(reader) !== undefined && peek(reader) !== '|' && peek(reader) !== ')') {
    items.push(termOf(reader))
  }
  return { t: 'cat', items }
}

const alternationOf = (reader: Reader): Node => {
  const items = [sequenceOf(reader)]
  while (peek(reader) === '|') {
    take(reader)
    items.push(sequenceOf(reader))
  }
  return items.length === 1 ? items[0]! : { t: 'alt', items }
}

/** Whether a tree can match without reading a character (an assertion reads none). */
export const matchesWithoutReading = (node: Node): boolean => {
  switch (node.t) {
    case 'char':
      return false
    case 'assert':
      return true
    case 'cat':
      return node.items.every(matchesWithoutReading)
    case 'alt':
      return node.items.some(matchesWithoutReading)
    case 'group':
      return matchesWithoutReading(node.body)
    case 'rep':
      return node.min === 0 || matchesWithoutReading(node.body)
  }
}

/**
 * A pattern read: its tree, its capturing groups and their names; or the
 * construct it did not read, named as the pattern writes it.
 */
export const parsePattern = (
  source: string,
  ignoreCase: boolean
):
  | { readonly tree: Node; readonly groups: number; readonly names: ReadonlyMap<string, number> }
  | { readonly unread: string } => {
  const reader: Reader = {
    cps: [...source].map((char) => char.codePointAt(0) ?? 0),
    at: 0,
    groups: 0,
    names: new Map(),
    ignoreCase,
  }
  try {
    const tree = alternationOf(reader)
    return reader.at === reader.cps.length
      ? { tree, groups: reader.groups, names: reader.names }
      : { unread: textFrom(reader, reader.at) }
  } catch (error) {
    if (error instanceof Unsupported) return { unread: error.message }
    throw error
  }
}
