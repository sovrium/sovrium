/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The evaluator of a sheet's formula: it walks the tree
 * {@link parseSheetFormula} read and calls the catalogue's reference
 * implementations. Its only inputs are the tree, a reader of the document's
 * cells and a step counter: no record, no field, no table, no clock, no
 * random source, no network. No code runs: the tree is interpreted.
 *
 * - An error value carries one of eight codes (`div0`, `value`, `num`, `na`,
 *   `ref`, `cycle`, `name`, `parse`) and passes through every operator and
 *   function that reads it, except `IFERROR`, `ISERROR` and a conditional's
 *   untaken branch.
 * - An operator reads an empty cell as 0, as empty text, as FALSE or as equal
 *   to another empty cell; a function keeps the catalogue's rule.
 * - A call to a name the sheet does not compute is `#NAME?`, and runs
 *   nothing: not the dates, the regular expressions, the random draws, the
 *   entries that read a record, nor the list functions over `current`.
 * - The document's definitions ({@link SheetDefinitions}) are found by their
 *   key, the name in ASCII capitals. A bare name is a placeholder of the
 *   function being evaluated, else a named range read as the range it
 *   labels, else `#NAME?`. A call to a name no catalogue entry spells runs
 *   the document's function of that key: its arguments evaluated once each,
 *   left to right, then its body over them; a wrong count of arguments is
 *   `#N/A`, and past {@link SHEET_MAX_OPEN_CALLS} calls open at once the
 *   next is `#NUM!`, its body never evaluated. A function reads its
 *   placeholders, the named ranges and its literals: nothing else.
 * - Every step is counted ({@link SheetStepCounter}); once the counter
 *   refuses, the walk takes no further step and ends at once.
 *
 * Total: every input ends in a value or an error value. The recursion over a
 * tree is bounded by the depth ceiling, since a run of one level is one node.
 */

import { CATALOGUE_IMPLEMENTATIONS } from './catalogue/catalogue-implementations'
import { catalogueEntriesFor } from './catalogue/catalogue-index'
import { fitsArity, type CatalogueSignature } from './catalogue/catalogue-signature'
import { withinTextCap } from './catalogue/formula-text-service'
import {
  BLANK,
  bool,
  isBlank,
  isError,
  list,
  toBoolean,
  textPointsOf,
  toNumber,
  toText,
  tooLong,
  txt,
  type FormulaValue,
} from './catalogue/formula-value'
import { compareValues } from './catalogue/logical-family'
import { callSteps, joinSteps, operandSteps, textValueSteps } from './formula-sheet-charges'
import type { CatalogueImplementation } from './catalogue/catalogue-implementation'
import type {
  SheetCellReference,
  SheetFormulaNode,
  SheetOperator,
  SheetRangeReference,
} from './formula-sheet-parser'

/** Why a formula cell holds an error value. */
export type SheetErrorCode = 'div0' | 'value' | 'num' | 'na' | 'ref' | 'cycle' | 'name' | 'parse'

/** The error value each code shows, as a cell's `v`. */
export const SHEET_ERROR_TEXT: Readonly<Record<SheetErrorCode, string>> = {
  div0: '#DIV/0!',
  value: '#VALUE!',
  num: '#NUM!',
  na: '#N/A',
  ref: '#REF!',
  cycle: '#REF!',
  name: '#NAME?',
  parse: '#ERROR!',
}

type ErrorValue = Extract<FormulaValue, { readonly kind: 'error' }>
type CodedError = ErrorValue & { readonly code: SheetErrorCode }

const CODED: Readonly<Record<SheetErrorCode, CodedError>> = {
  div0: { kind: 'error', cause: 'a division by zero', code: 'div0' },
  value: { kind: 'error', cause: 'a value of the wrong type', code: 'value' },
  num: { kind: 'error', cause: 'a value of the wrong type', code: 'num' },
  na: { kind: 'error', cause: 'ERROR()', code: 'na' },
  ref: { kind: 'error', cause: 'a value of the wrong type', code: 'ref' },
  cycle: { kind: 'error', cause: 'a value of the wrong type', code: 'cycle' },
  name: { kind: 'error', cause: 'a value of the wrong type', code: 'name' },
  parse: { kind: 'error', cause: 'a value of the wrong type', code: 'parse' },
}

/** The error value of `code`, as a formula value. */
export const sheetError = (code: SheetErrorCode): FormulaValue => CODED[code]

const CODE_OF_CAUSE: Readonly<Record<ErrorValue['cause'], SheetErrorCode>> = {
  'a division by zero': 'div0',
  'a text that is not a number': 'value',
  'a date that does not exist': 'num',
  'a result over its size limit': 'value',
  'ERROR()': 'na',
  'a value of the wrong type': 'value',
}

/** The code of an error value: its own, or the one its catalogue cause maps to. */
export const sheetErrorCodeOf = (value: ErrorValue): SheetErrorCode =>
  'code' in value ? (value as CodedError).code : CODE_OF_CAUSE[value.cause]

/** The size of a sheet an address is judged against. */
export interface SheetBounds {
  readonly rowCount: number
  readonly columnCount: number
}

/** What the evaluator may read: the document's sheets, by the name a reference qualifies them with. */
export interface SheetFormulaReader<S extends SheetBounds> {
  /** The sheet a reference names (`undefined`: the formula's own); none when the document holds no such sheet. */
  readonly sheet: (qualifier: string | undefined) => S | undefined
  /** The value of one cell of `sheet`. */
  readonly cell: (sheet: S, row: number, column: number) => FormulaValue
}

/** Counts the steps of one recalculation: `take` answers false, and counts nothing, past its ceiling. */
export interface SheetStepCounter {
  readonly take: (steps: number) => boolean
}

/** A function of the document, as a call runs it: its placeholders by key, and its body. */
export interface SheetDefinedFunction {
  /** The placeholders' keys, in the order a call gives its arguments. */
  readonly params: readonly string[]
  /** The body; none when its formula cannot be run (a call to it is `#ERROR!`). */
  readonly body: SheetFormulaNode | undefined
}

/** The document's definitions a formula reads, each found by its key (the name in ASCII capitals). */
export interface SheetDefinitions {
  /** The cell or range node a named range reads as, its sheet named. */
  readonly range: (key: string) => SheetFormulaNode | undefined
  /** The named function of a key. */
  readonly fn: (key: string) => SheetDefinedFunction | undefined
}

/** The most calls of named functions open at once: the next one is `#NUM!`. */
export const SHEET_MAX_OPEN_CALLS = 32

/** The key a definition is found by: a name in ASCII capitals. */
const keyOf = (name: string): string => name.toUpperCase()

/** The families a sheet does not compute in this release, and the entries that read a record. */
const UNCOMPUTED_FAMILIES: ReadonlySet<CatalogueSignature['family']> = new Set([
  'date-and-time',
  'regular-expressions',
  'random',
  'record-and-people',
  'attachments',
])

/** Whether a sheet computes an entry: it has a reference implementation and reads nothing outside the cell. */
const computedInSheet = (signature: CatalogueSignature): boolean =>
  CATALOGUE_IMPLEMENTATIONS.has(signature.name) &&
  !UNCOMPUTED_FAMILIES.has(signature.family) &&
  signature.postgresOnly !== true &&
  signature.listFunction !== true

/** An entry a call names, fitting its count of arguments: its implementation and its family. */
interface Callee {
  readonly entry: CatalogueImplementation
  readonly family: CatalogueSignature['family']
}

/**
 * The entry a call names, for its count of arguments: `undefined` when the
 * name is none a sheet computes, `wrongCount` when no spelling of it takes
 * that many arguments.
 */
const implementationFor = (name: string, count: number): Callee | 'wrongCount' | undefined => {
  const entries = catalogueEntriesFor(name).filter(computedInSheet)
  if (entries.length === 0) return undefined
  const fitting = entries.find((signature) => fitsArity(signature.arity, count))
  const entry = fitting === undefined ? undefined : CATALOGUE_IMPLEMENTATIONS.get(fitting.name)
  return fitting === undefined || entry === undefined
    ? 'wrongCount'
    : { entry, family: fitting.family }
}

/** One walk: its reader, its counter, the definitions, and the placeholders of the function it is in. */
interface Walk<S extends SheetBounds> {
  readonly reader: SheetFormulaReader<S>
  readonly steps: SheetStepCounter
  readonly definitions: SheetDefinitions | undefined
  /** The arguments bound to the placeholders of the function being evaluated, by key. */
  readonly frame: ReadonlyMap<string, FormulaValue> | undefined
  /** The calls of named functions open around this walk. */
  readonly open: number
}

const finite = (value: number): FormulaValue =>
  Number.isFinite(value) ? { kind: 'number', value } : sheetError('num')

/** An operand of arithmetic: an empty cell is 0, a text that is not a number the wrong type. */
const arithmeticOperand = (value: FormulaValue): number | undefined =>
  isBlank(value) ? 0 : toNumber(value)

const ARITHMETIC: Readonly<Record<string, (a: number, b: number) => FormulaValue>> = {
  '+': (a, b) => finite(a + b),
  '-': (a, b) => finite(a - b),
  '*': (a, b) => finite(a * b),
  '/': (a, b) => (b === 0 ? sheetError('div0') : finite(a / b)),
  '^': (a, b) => finite(a ** b),
}

/** A blank operand of a comparison, read as the other side's kind of empty. */
const comparedBlank = (other: FormulaValue): FormulaValue => {
  if (other.kind === 'text') return { kind: 'text', value: '' }
  if (other.kind === 'boolean') return bool(false)
  return { kind: 'number', value: 0 }
}

const HOLDS: Readonly<Record<string, (order: number) => boolean>> = {
  '=': (order) => order === 0,
  '<>': (order) => order !== 0,
  '<': (order) => order < 0,
  '<=': (order) => order <= 0,
  '>': (order) => order > 0,
  '>=': (order) => order >= 0,
}

/** Where a kind sorts among the others: every number, then every text, then every boolean. */
const KIND_RANK: Readonly<Partial<Record<FormulaValue['kind'], number>>> = {
  number: 0,
  text: 1,
  boolean: 2,
}

/**
 * Two values of a sheet compared: of one kind, by number, by code point or
 * FALSE before TRUE; of two kinds among number, text and boolean, by kind,
 * never equal and never coerced; any other pair cannot be.
 */
const sheetOrder = (left: FormulaValue, right: FormulaValue): number | undefined => {
  const a = KIND_RANK[left.kind]
  const b = KIND_RANK[right.kind]
  if (a === undefined || b === undefined) return compareValues(left, right)
  return a === b ? compareValues(left, right) : Math.sign(a - b)
}

/**
 * A comparison operator: after the blank rule (a blank reads as the other
 * side's kind of empty), values of two kinds are ordered, never equal.
 */
const compare = (operator: SheetOperator, left: FormulaValue, right: FormulaValue) => {
  if (isBlank(left) && isBlank(right)) return bool(HOLDS[operator]?.(0) ?? false)
  const a = isBlank(left) ? comparedBlank(right) : left
  const b = isBlank(right) ? comparedBlank(left) : right
  const order = sheetOrder(a, b)
  return order === undefined ? sheetError('value') : bool(HOLDS[operator]?.(order) ?? false)
}

/** `left & right`: judged against the text cap before it is built. */
const joinedText = (left: FormulaValue, right: FormulaValue): FormulaValue =>
  withinTextCap(textPointsOf(left) + textPointsOf(right))
    ? txt(toText(left) + toText(right))
    : tooLong()

/** One operator applied to two values, an error on either side passing through, the left first. */
const applyOperator = (
  steps: SheetStepCounter,
  operator: SheetOperator,
  left: FormulaValue,
  right: FormulaValue
): FormulaValue => {
  if (isError(left)) return left
  if (isError(right)) return right
  const charge = operator === '&' ? joinSteps(left, right) : operandSteps(left, right)
  if (!steps.take(charge)) return STOPPED
  if (operator === '&') return joinedText(left, right)
  const arithmetic = ARITHMETIC[operator]
  if (arithmetic === undefined) return compare(operator, left, right)
  const a = arithmeticOperand(left)
  const b = arithmeticOperand(right)
  return a === undefined || b === undefined ? sheetError('value') : arithmetic(a, b)
}

const inBounds = (bounds: SheetBounds, row: number, column: number): boolean =>
  row <= bounds.rowCount && column <= bounds.columnCount

const readCell = <S extends SheetBounds>(
  walk: Walk<S>,
  reference: SheetCellReference
): FormulaValue => {
  const sheet = walk.reader.sheet(reference.sheet)
  if (sheet === undefined || !inBounds(sheet, reference.row, reference.column)) {
    return sheetError('ref')
  }
  return walk.steps.take(1) ? walk.reader.cell(sheet, reference.row, reference.column) : STOPPED
}

/** A range as the list of its cells, row by row, blanks included. */
const readRange = <S extends SheetBounds>(
  walk: Walk<S>,
  range: SheetRangeReference
): FormulaValue => {
  const sheet = walk.reader.sheet(range.sheet)
  if (sheet === undefined || !inBounds(sheet, range.bottom, range.right)) return sheetError('ref')
  const width = range.right - range.left + 1
  const area = (range.bottom - range.top + 1) * width
  if (!walk.steps.take(area)) return STOPPED
  return list(
    Array.from({ length: area }, (_, index) =>
      walk.reader.cell(sheet, range.top + Math.floor(index / width), range.left + (index % width))
    )
  )
}

/** What a walk answers once its counter refuses: never stored, the batch is refused. */
const STOPPED = sheetError('parse')

/** A condition read as a boolean, its text charged first: `STOPPED` once the counter refuses. */
const examined = <S extends SheetBounds>(walk: Walk<S>, value: FormulaValue): FormulaValue =>
  walk.steps.take(textValueSteps(value)) ? value : STOPPED

/** The conditionals, computed lazily: only the branch taken is evaluated. */
const LAZY: Readonly<
  Record<
    string,
    <S extends SheetBounds>(
      walk: Walk<S>,
      args: readonly SheetFormulaNode[],
      entry: CatalogueImplementation
    ) => FormulaValue
  >
> = {
  IF: (walk, [test, then, otherwise], entry) => {
    const condition = examined(walk, test === undefined ? BLANK : evaluate(walk, test))
    const holds = toBoolean(condition)
    if (isError(condition) || holds === undefined) return entry.implement([condition])
    const taken = holds ? then : otherwise
    const value = taken === undefined ? BLANK : evaluate(walk, taken)
    return entry.implement(holds ? [condition, value] : [condition, BLANK, value])
  },
  IFERROR: (walk, [argument, fallback], entry) => {
    const value = argument === undefined ? BLANK : evaluate(walk, argument)
    if (!isError(value)) return entry.implement([value])
    return entry.implement([value, fallback === undefined ? BLANK : evaluate(walk, fallback)])
  },
  IFS: (walk, args) => ifs(walk, args, 0),
  INDEX: (walk, [target, row, column]) => indexOf(walk, { target, row, column }),
  SWITCH: (walk, [subject, ...cases]) => {
    const value = subject === undefined ? BLANK : evaluate(walk, subject)
    return isError(value) ? value : switchCase(walk, value, cases, 0)
  },
}

/** A position `INDEX` is given: a whole number from 1, truncated; a blank, a text or under 1 is `#VALUE!`. */
const indexPosition = (value: FormulaValue): number | FormulaValue => {
  if (isError(value)) return value
  const number = isBlank(value) ? undefined : toNumber(value)
  const whole = number === undefined ? 0 : Math.trunc(number)
  return whole < 1 ? sheetError('value') : whole
}

/** The rectangle a cell or a range node names, or none for any other node. */
const rectangleOf = (node: SheetFormulaNode): Omit<SheetRangeReference, 'written'> | undefined => {
  if (node.kind === 'range') return node.reference
  if (node.kind !== 'cell') return undefined
  const { sheet, row, column } = node.reference
  return { sheet, top: row, bottom: row, left: column, right: column }
}

/** The row and column `INDEX` reads in a rectangle `height` by `width`, from 1, or its error value. */
const cellOfIndex = (
  row: number,
  column: number | undefined,
  { height, width }: { readonly height: number; readonly width: number }
): { readonly row: number; readonly column: number } | FormulaValue => {
  const at =
    column !== undefined
      ? { row, column }
      : width === 1
        ? { row, column: 1 }
        : height === 1
          ? { row: 1, column: row }
          : undefined
  if (at === undefined) return sheetError('value')
  return at.row > height || at.column > width ? sheetError('ref') : at
}

/** What `INDEX` is given: what it reads in, a row, and a column if any. */
interface IndexArguments {
  readonly target: SheetFormulaNode | undefined
  readonly row: SheetFormulaNode | undefined
  readonly column: SheetFormulaNode | undefined
}

/** A position argument of `INDEX`, evaluated and read as a position. */
const positionAt = <S extends SheetBounds>(
  walk: Walk<S>,
  node: SheetFormulaNode | undefined
): number | FormulaValue | undefined =>
  node === undefined ? undefined : indexPosition(examined(walk, evaluate(walk, node)))

/** The row and the column `INDEX` is given, each read as a position, or the first error value among them. */
const positionsOf = <S extends SheetBounds>(
  walk: Walk<S>,
  args: IndexArguments
): { readonly row: number; readonly column: number | undefined } | FormulaValue => {
  const row = positionAt(walk, args.row) ?? sheetError('value')
  const column = positionAt(walk, args.column)
  if (typeof row !== 'number') return row
  return column === undefined || typeof column === 'number' ? { row, column } : column
}

/**
 * `INDEX(range, row[, column])`, counted from 1: the one cell it answers is
 * the only cell it reads. Past the range `#REF!`; a position under 1, a
 * blank, a text, or one position over a range of more than one row and
 * column `#VALUE!`. Over a list that is no range, the `n`th element.
 */
const indexOf = <S extends SheetBounds>(walk: Walk<S>, args: IndexArguments): FormulaValue => {
  const rectangle = args.target === undefined ? undefined : rectangleOf(args.target)
  if (rectangle === undefined) return indexOfList(walk, args)
  if (!walk.steps.take(1)) return STOPPED
  const sheet = walk.reader.sheet(rectangle.sheet)
  if (sheet === undefined || !inBounds(sheet, rectangle.bottom, rectangle.right)) {
    return sheetError('ref')
  }
  const positions = positionsOf(walk, args)
  if (!('row' in positions)) return positions
  const size = {
    height: rectangle.bottom - rectangle.top + 1,
    width: rectangle.right - rectangle.left + 1,
  }
  const at = cellOfIndex(positions.row, positions.column, size)
  if (!('row' in at)) return at
  if (!walk.steps.take(1)) return STOPPED
  return walk.reader.cell(sheet, rectangle.top + at.row - 1, rectangle.left + at.column - 1)
}

/** `INDEX` over a value that is no range: a list's `n`th element from 1, a single value as a list of one. */
const indexOfList = <S extends SheetBounds>(walk: Walk<S>, args: IndexArguments): FormulaValue => {
  const value = args.target === undefined ? BLANK : evaluate(walk, args.target)
  if (isError(value)) return value
  const positions = positionsOf(walk, args)
  if (!('row' in positions)) return positions
  const items = value.kind === 'list' ? value.value : [value]
  const at = cellOfIndex(positions.row, positions.column ?? 1, { height: items.length, width: 1 })
  return 'row' in at ? (items[at.row - 1] ?? BLANK) : at
}

const ifs = <S extends SheetBounds>(
  walk: Walk<S>,
  args: readonly SheetFormulaNode[],
  at: number
): FormulaValue => {
  const test = args[at]
  const then = args[at + 1]
  if (test === undefined) return BLANK
  const condition = examined(walk, evaluate(walk, test))
  if (then === undefined || isError(condition)) return condition
  return toBoolean(condition) === true ? evaluate(walk, then) : ifs(walk, args, at + 2)
}

const switchCase = <S extends SheetBounds>(
  walk: Walk<S>,
  subject: FormulaValue,
  cases: readonly SheetFormulaNode[],
  at: number
): FormulaValue => {
  const pattern = cases[at]
  const result = cases[at + 1]
  if (pattern === undefined) return BLANK
  const value = evaluate(walk, pattern)
  if (result === undefined) return value
  if (!walk.steps.take(operandSteps(subject, value))) return STOPPED
  return compareValues(subject, value) === 0
    ? evaluate(walk, result)
    : switchCase(walk, subject, cases, at + 2)
}

/**
 * A call: `#NAME?` for a name a sheet does not compute, `#N/A` for a count of
 * arguments no spelling of it takes; else its arguments, then the texts it
 * examines charged before it runs, then the entry, charging what it produces
 * on the walk's counter before building it.
 */
const call = <S extends SheetBounds>(
  walk: Walk<S>,
  name: string,
  args: readonly SheetFormulaNode[]
): FormulaValue => {
  const found = implementationFor(name, args.length)
  if (found === undefined) return definedCall(walk, name, args)
  if (found === 'wrongCount') return sheetError('na')
  const lazy = LAZY[found.entry.name]
  if (lazy !== undefined) return lazy(walk, args, found.entry)
  const values = args.map((argument) => evaluate(walk, argument))
  if (!walk.steps.take(callSteps(found.entry.name, found.family, values))) return STOPPED
  const value = found.entry.implement(values, walk.steps)
  return walk.steps.take(0) ? value : STOPPED
}

/**
 * A call of the document's function `name`: `#NAME?` for a catalogue
 * spelling or a key the document does not define, `#N/A` for a count of
 * arguments other than its placeholders', `#NUM!` past the open calls. Else
 * one step for the call, its arguments evaluated left to right and one step
 * each to bind them, all before its body runs.
 */
const definedCall = <S extends SheetBounds>(
  walk: Walk<S>,
  name: string,
  args: readonly SheetFormulaNode[]
): FormulaValue => {
  if (catalogueEntriesFor(name).length > 0) return sheetError('name')
  const fn = walk.definitions?.fn(keyOf(name))
  if (fn === undefined) return sheetError('name')
  if (args.length !== fn.params.length) return sheetError('na')
  if (walk.open >= SHEET_MAX_OPEN_CALLS) return sheetError('num')
  if (!walk.steps.take(1)) return STOPPED
  const values = args.map((argument) => evaluate(walk, argument))
  if (!values.every(() => walk.steps.take(1))) return STOPPED
  if (fn.body === undefined) return sheetError('parse')
  const frame = new Map(fn.params.map((param, index) => [param, values[index] ?? BLANK] as const))
  return evaluate({ ...walk, frame, open: walk.open + 1 }, fn.body)
}

/** A bare name: a placeholder of the function being evaluated, else a named range, else `#NAME?`. */
const nameValue = <S extends SheetBounds>(walk: Walk<S>, name: string): FormulaValue => {
  const key = keyOf(name)
  const bound = walk.frame?.get(key)
  if (bound !== undefined) return bound
  const range = walk.definitions?.range(key)
  return range === undefined ? sheetError('name') : leafValueOf(walk, range)
}

const prefixed = (
  steps: SheetStepCounter,
  operator: '-' | '+',
  operand: FormulaValue
): FormulaValue => {
  if (isError(operand)) return operand
  if (!steps.take(textValueSteps(operand))) return STOPPED
  const number = arithmeticOperand(operand)
  if (number === undefined) return sheetError('value')
  return finite(operator === '-' ? -number : number)
}

/** A run of one level, left to right. */
const binary = <S extends SheetBounds>(
  walk: Walk<S>,
  operators: readonly SheetOperator[],
  operands: readonly SheetFormulaNode[]
): FormulaValue => {
  const [first, ...rest] = operands
  return rest.reduce<FormulaValue>(
    (left, operand, index) =>
      applyOperator(walk.steps, operators[index] ?? '+', left, evaluate(walk, operand)),
    first === undefined ? BLANK : evaluate(walk, first)
  )
}

/** A literal, a reference or a name: a node holding no other. */
const leafValue = <S extends SheetBounds>(
  walk: Walk<S>,
  node: Exclude<SheetFormulaNode, { readonly kind: 'call' | 'prefix' | 'binary' }>
): FormulaValue => {
  if (node.kind === 'number') return finite(node.value)
  if (node.kind === 'text') return { kind: 'text', value: node.value }
  if (node.kind === 'boolean') return bool(node.value)
  if (node.kind === 'cell') return readCell(walk, node.reference)
  if (node.kind === 'range') return readRange(walk, node.reference)
  return node.kind === 'name' ? nameValue(walk, node.name) : sheetError('parse')
}

/** A named range's node read as a leaf: a cell or a range; anything else cannot be read. */
const leafValueOf = <S extends SheetBounds>(walk: Walk<S>, node: SheetFormulaNode): FormulaValue =>
  node.kind === 'cell' || node.kind === 'range' ? leafValue(walk, node) : sheetError('parse')

const evaluate = <S extends SheetBounds>(walk: Walk<S>, node: SheetFormulaNode): FormulaValue => {
  if (!walk.steps.take(1)) return STOPPED
  if (node.kind === 'call') return call(walk, node.name, node.args)
  if (node.kind === 'prefix')
    return prefixed(walk.steps, node.operator, evaluate(walk, node.operand))
  if (node.kind === 'binary') return binary(walk, node.operators, node.operands)
  return leafValue(walk, node)
}

/**
 * The value of a formula's tree, reading cells through `reader` and the
 * document's definitions through `definitions`, and counting each node
 * evaluated and each cell read on `steps`. Never throws: no
 * implementation of the catalogue throws, and the last-resort catch reads a
 * defect as a value of the wrong type (`#VALUE!`), never as a formula that
 * cannot be read.
 */
export const evaluateSheetFormula = <S extends SheetBounds>(
  tree: SheetFormulaNode,
  reader: SheetFormulaReader<S>,
  steps: SheetStepCounter,
  definitions?: SheetDefinitions
): FormulaValue => {
  try {
    return evaluate({ reader, steps, definitions, frame: undefined, open: 0 }, tree)
  } catch {
    return sheetError('value')
  }
}

/** What a formula cell stores beside its formula: its value, and its error's code. */
export interface SheetFormulaResult {
  readonly v: string | number | boolean | null
  readonly e?: SheetErrorCode
}

const errorResult = (code: SheetErrorCode): SheetFormulaResult => ({
  v: SHEET_ERROR_TEXT[code],
  e: code,
})

/**
 * A computed value as a cell stores it: a number to 15 significant digits
 * (`-0` as 0), a text, a boolean, `null` for blank; a list or a value that is
 * not finite is an error; an error stores its text with its code.
 */
export const sheetFormulaResultOf = (value: FormulaValue): SheetFormulaResult => {
  if (value.kind === 'error') return errorResult(sheetErrorCodeOf(value))
  if (value.kind === 'number') return numberResult(value.value)
  if (value.kind === 'text' || value.kind === 'boolean') return { v: value.value }
  // eslint-disable-next-line unicorn/no-null -- a blank result is stored as JSON null
  if (value.kind === 'blank') return { v: null }
  return value.kind === 'list' ? errorResult('value') : { v: toText(value) }
}

/** A number to 15 significant digits, `-0` as 0; one that is not finite is `#NUM!`. */
const numberResult = (value: number): SheetFormulaResult => {
  if (!Number.isFinite(value)) return errorResult('num')
  const rounded = Number(value.toPrecision(15))
  return { v: Object.is(rounded, -0) ? 0 : rounded }
}
