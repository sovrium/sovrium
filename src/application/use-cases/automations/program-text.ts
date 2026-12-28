/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Writes values in the source of a program, each as the value it is.
 *
 * It takes a source and the places values go to, and knows nothing of who calls
 * it. A number, a yes/no, a text that is exactly one of them and a list of them
 * are written as they are. Any other text is written between quotes only, where
 * it arrives character for character; outside quotes the program is refused.
 *
 * Two lines hold it, each enough by itself:
 *
 *  1. The source is READ before a value is in it, by the compiler that will
 *     compile it, to know where each place stands. A source it cannot read whole
 *     has no place known to be quoted.
 *  2. A text is WRITTEN so that it is no program wherever it lands: in escapes,
 *     whose first is legal inside quotes alone. The program is then read again,
 *     and refused if it holds one error: the compiler recovers from an error by
 *     itself, so a program that merely compiles proves nothing.
 */

import type Typescript from 'typescript'

/** A place of a source, `[start, end[`, and the value that goes there. */
export interface ProgramPlace {
  readonly start: number
  readonly end: number
  /** What a refusal calls it. */
  readonly name: string
  readonly value: unknown
}

/** The program with its values, or the place that stopped it and why. */
export type WrittenProgram =
  | { readonly source: string }
  | { readonly stoppedBy: string; readonly why: 'outside-quotes' | 'unreadable' }

/** Where a place stands. A regular expression and a tagged template are `outside`. */
type Standing = 'quoted' | 'comment' | 'outside'

type Compiler = Readonly<typeof Typescript>

/** The compiler, required on the first use and never at start (~9 MB). */
const compiler = (): Compiler =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- deferred load, literal for the binary
  require('typescript') as typeof Typescript

/** Whether the compiler reads `source` without one error of syntax. */
const readsWhole = (ts: Compiler, source: string): boolean =>
  (ts.transpileModule(source, {
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.ESNext,
      isolatedModules: true,
    },
  }).diagnostics?.length ?? 0) === 0

/** Whether a tag reads the template `piece` is of: it may read its source, where an escape is no character. */
const isTagged = (ts: Compiler, piece: Readonly<Typescript.TemplateLiteralToken>): boolean => {
  const template = ts.isTemplateSpan(piece.parent) ? piece.parent.parent : piece.parent
  return ts.isTaggedTemplateExpression(template) || ts.isTaggedTemplateExpression(template.parent)
}

/** Where `[start, end[` stands under `node`, a tree read without an error. */
const standingUnder = (
  ts: Compiler,
  file: Readonly<Typescript.SourceFile>,
  node: Readonly<Typescript.Node>,
  place: Pick<ProgramPlace, 'start' | 'end'>
): Standing => {
  if (ts.isJSDoc(node)) return 'comment'
  const holding = node
    .getChildren(file)
    .find((child) => child.getFullStart() <= place.start && place.end <= child.getEnd())
  if (holding !== undefined) return standingUnder(ts, file, holding, place)
  // Before a token stand only blanks and comments, and a place is no blank.
  if (node.getChildCount(file) === 0 && place.end <= node.getStart(file)) return 'comment'
  if (ts.isStringLiteral(node)) return 'quoted'
  return ts.isTemplateLiteralToken(node) && !isTagged(ts, node) ? 'quoted' : 'outside'
}

/** Where each of `places` stands in `source`, read with a plain name in each. */
const standingsOf = (source: string, places: readonly ProgramPlace[]): readonly Standing[] => {
  const ts = compiler()
  const named = splice(source, places, (place) => '$'.padEnd(place.end - place.start, '_'))
  if (!readsWhole(ts, named)) return places.map(() => 'outside')
  const file = ts.createSourceFile('program.ts', named, ts.ScriptTarget.ES2020, true)
  return places.map((place) => standingUnder(ts, file, file, place))
}

/** `source` with what `written` answers in each of `places`, which follow one another. */
const splice = (
  source: string,
  places: readonly ProgramPlace[],
  written: (place: ProgramPlace, index: number) => string
): string =>
  places
    .map((place, index) => {
      const from = index === 0 ? 0 : (places[index - 1]?.end ?? 0)
      return source.slice(from, place.start) + written(place, index)
    })
    .join('') + source.slice(places.at(-1)?.end ?? 0)

const ORDINARY_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/

const isFiniteNumber = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value)

/** A number, a yes/no, a text that is exactly one, or a list of numbers and yes/no. */
const isPlain = (value: unknown): boolean => {
  if (typeof value === 'boolean' || isFiniteNumber(value)) return true
  if (typeof value === 'string') {
    if (value === 'true' || value === 'false') return true
    return ORDINARY_NUMBER.test(value) && Number.isFinite(Number(value))
  }
  return (
    Array.isArray(value) && value.every((item) => typeof item === 'boolean' || isFiniteNumber(item))
  )
}

const textOf = (value: unknown): string =>
  value === undefined || value === null ? '' : String(value)

const escapeOf = (unit: number): string =>
  unit <= 0xff
    ? `\\x${unit.toString(16).padStart(2, '0')}`
    : `\\u${unit.toString(16).padStart(4, '0')}`

/**
 * `text` in escapes: every unit but a plain letter or digit, and the first
 * always. An escape of four digits is legal in a name, so a text that would open
 * with one opens with something no name holds: a line continued between quotes,
 * which adds nothing to the text, or a blank in a comment.
 */
const escaped = (text: string, standing: Standing): string => {
  const units = text
    .split('')
    .map((unit, index) =>
      index > 0 && /[A-Za-z0-9]/.test(unit) ? unit : escapeOf(unit.charCodeAt(0))
    )
    .join('')
  if (text === '' || text.charCodeAt(0) <= 0xff) return units
  return `${standing === 'comment' ? escapeOf(0x20) : '\\\n'}${units}`
}

/** Whether the source holds a backslash of its own before `place`, which would eat its first character. */
const followsBackslash = (source: string, place: ProgramPlace): boolean =>
  (/\\*$/.exec(source.slice(0, place.start))?.[0].length ?? 0) % 2 === 1

/** `text`, plain, after `before`: two minus signs side by side would be another operator. */
const plainAfter = (before: string, text: string): string =>
  before.endsWith('-') && text.startsWith('-') ? ` ${text}` : text

/**
 * Write the value of each place where `standings` says it stands. Exported for
 * the test of the second line, which hands it a standing that is wrong.
 */
export const writeAsStanding = (
  source: string,
  places: readonly ProgramPlace[],
  standings: readonly Standing[]
): WrittenProgram => {
  const texts = places.filter((place) => !isPlain(place.value))
  const outside = places.find(
    (place, index) => !isPlain(place.value) && standings[index] === 'outside'
  )
  if (outside !== undefined) return { stoppedBy: outside.name, why: 'outside-quotes' }
  const at = (index: number): Standing => standings[index] ?? 'outside'
  // Between quotes, a backslash before a place goes with it.
  const taken = places.map((place, index) =>
    at(index) === 'quoted' && followsBackslash(source, place)
      ? { ...place, start: place.start - 1 }
      : place
  )
  const written = splice(source, taken, (place, index) =>
    isPlain(place.value)
      ? plainAfter(source.slice(0, place.start), textOf(place.value))
      : escaped(textOf(place.value), at(index))
  )
  const [first] = texts
  return first === undefined || readsWhole(compiler(), written)
    ? { source: written }
    : { stoppedBy: first.name, why: 'unreadable' }
}

/** `source` with the value of each of `places`, given in the order they stand in. */
export const writeInProgram = (source: string, places: readonly ProgramPlace[]): WrittenProgram =>
  writeAsStanding(
    source,
    places,
    // Plain values are written alike wherever they stand: nothing to read for them alone.
    places.every((place) => isPlain(place.value) && !followsBackslash(source, place))
      ? places.map(() => 'outside')
      : standingsOf(source, places)
  )
