/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The formula language read in a sheet's cell: a narrower grammar than a
 * table formula's, with cell and range references in place of field names.
 *
 *   comparison (one, no chaining)  <  `&`  <  `+` `-`  <  `*` `/`  <  `^`
 *   <  prefix `-` `+`  <  primaries
 *
 * A primary is a number, a text between double quotes (a double quote inside
 * written twice), `TRUE`/`FALSE`, a call `NAME(…)`, a parenthesised
 * expression, a cell (`B2`, `$B$2`, any letter case), a range (`B2:D9`, in
 * either order), either qualified by a sheet name (`Costs!B2`,
 * `'Q4 costs'!A1`), or a bare name, which a sheet does not read. A
 * single-quoted text that qualifies nothing is a table form: it parses, so a
 * call around it still answers by its name, and evaluates as unreadable.
 * Everything else of the table language (braces, `current`, the method form,
 * the SQL forms, `||`, `%`, `==`, `!=`, `!`, `?:`, `AND` as an operator) does
 * not parse.
 *
 * A run of operators of one level is one node with every operand, so a chain
 * of 4,096 `+` is read, measured and computed without recursing 4,096 deep;
 * nesting (parentheses, prefixes and calls) is bounded by the reader's guard.
 * Pure and total: never a throw.
 */

import { FORMULA_LIMITS, READER_NESTING_GUARD } from './formula-limits'

/** A cell a formula reads; the anchors are kept as written and change nothing here. */
export interface SheetCellReference {
  readonly sheet: string | undefined
  readonly column: number
  readonly row: number
  readonly columnAnchored: boolean
  readonly rowAnchored: boolean
}

/** A rectangle a formula reads, its corners inclusive, as the range was written. */
export interface SheetRangeReference {
  readonly sheet: string | undefined
  readonly top: number
  readonly left: number
  readonly bottom: number
  readonly right: number
  readonly written: string
}

/** The operators of a run, each of one level. */
export type SheetOperator = '=' | '<>' | '<' | '<=' | '>' | '>=' | '&' | '+' | '-' | '*' | '/' | '^'

export type SheetFormulaNode =
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'cell'; readonly reference: SheetCellReference }
  | { readonly kind: 'range'; readonly reference: SheetRangeReference }
  /** A word that is not an address: a sheet reads no name. */
  | { readonly kind: 'name'; readonly name: string }
  /** A form of the table language a sheet does not read, inside a formula that parses. */
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'call'; readonly name: string; readonly args: readonly SheetFormulaNode[] }
  | { readonly kind: 'prefix'; readonly operator: '-' | '+'; readonly operand: SheetFormulaNode }
  /** A run of operators of one level, left to right: `operands` has one more entry than `operators`. */
  | {
      readonly kind: 'binary'
      readonly operators: readonly SheetOperator[]
      readonly operands: readonly SheetFormulaNode[]
    }

/** A formula read: its tree, how many tokens it holds, how deep it nests and what it reads. */
export type SheetFormulaParse =
  | {
      readonly ok: true
      readonly tree: SheetFormulaNode
      readonly tokens: number
      /** Levels as the depth ceiling counts them: a call, a prefix or a run of one level each. */
      readonly depth: number
      readonly references: readonly (SheetCellReference | SheetRangeReference)[]
    }
  | {
      readonly ok: false
      readonly tokens: number
      /** It nests past the reader's guard (read as a depth over the ceiling). */
      readonly nested: boolean
    }

type TokenKind = 'number' | 'text' | 'quoted' | 'anchored' | 'word' | 'operator' | 'other'

interface Token {
  readonly kind: TokenKind
  readonly raw: string
}

const TOKEN_PATTERN =
  /(?<space>\s+)|(?<number>(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)|(?<text>"(?:[^"]|"")*")|(?<quoted>'(?:[^']|'')*')|(?<anchored>\$[A-Za-z]{1,3}\$?\d+|[A-Za-z]{1,3}\$\d+)|(?<word>[A-Za-z_][A-Za-z0-9_]*)|(?<operator><>|<=|>=|[-+*/^&=<>(),:!])|(?<other>[\s\S])/gu

const KINDS: readonly TokenKind[] = ['number', 'text', 'quoted', 'anchored', 'word', 'operator']

const tokenize = (text: string): readonly Token[] =>
  [...text.matchAll(TOKEN_PATTERN)].flatMap((match): readonly Token[] => {
    const groups = match.groups ?? {}
    if (groups['space'] !== undefined) return []
    const kind = KINDS.find((each) => groups[each] !== undefined) ?? 'other'
    return [{ kind, raw: match[0] }]
  })

/** The last column (XFD) and the last row an address may name. */
const LAST_COLUMN = 16_384
const LAST_ROW = 1_048_576

const ADDRESS = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)$/

const columnOf = (letters: string): number =>
  [...letters.toUpperCase()].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0)

/** A word read as an address, within the grid's bounds; `undefined` when it is none. */
const addressOf = (raw: string, sheet: string | undefined): SheetCellReference | undefined => {
  const match = ADDRESS.exec(raw)
  if (match === null) return undefined
  const column = columnOf(match[2] ?? '')
  const row = Number(match[4])
  if (column > LAST_COLUMN || row < 1 || row > LAST_ROW) return undefined
  return { sheet, column, row, columnAnchored: match[1] === '$', rowAnchored: match[3] === '$' }
}

/** Whether a word reads as a cell address of the sheet language (`B2`, `xfd1048576`). */
export const isSheetAddress = (raw: string): boolean => addressOf(raw, undefined) !== undefined

const COMPARISONS: ReadonlySet<string> = new Set(['=', '<>', '<', '<=', '>', '>='])

/** The run levels, loosest first, below the comparison. */
const LEVELS: readonly ReadonlySet<string>[] = [
  new Set(['&']),
  new Set(['+', '-']),
  new Set(['*', '/']),
  new Set(['^']),
]

interface Read {
  readonly node: SheetFormulaNode
  readonly depth: number
}

/** A number or a double-quoted text, a double quote inside it written twice; nothing else. */
const literalOf = (token: Token): Read | undefined => {
  if (token.kind === 'number')
    return { node: { kind: 'number', value: Number(token.raw) }, depth: 0 }
  if (token.kind !== 'text') return undefined
  return { node: { kind: 'text', value: token.raw.slice(1, -1).replaceAll('""', '"') }, depth: 0 }
}

/** A range's second corner, and how it was written. */
type Corner = SheetCellReference & { readonly written: string }

const SIGNS: ReadonlySet<string> = new Set(['-', '+'])

/* eslint-disable functional/no-let, functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- one reader's own cursor, local to one call: a run of 4,096 operators is read by a loop, never by recursion that deep */

/** One reader over the tokens of one formula. */
const readerOf = (tokens: readonly Token[]) => {
  let at = 0
  let nested = false
  const references: (SheetCellReference | SheetRangeReference)[] = []

  const peek = (offset = 0): Token | undefined => tokens[at + offset]
  const isAmong = (token: Token | undefined, operators: ReadonlySet<string>): token is Token =>
    token?.kind === 'operator' && operators.has(token.raw)
  const isOp = (token: Token | undefined, text: string): boolean =>
    token?.kind === 'operator' && token.raw === text

  /** A qualified or plain address at the cursor, then an optional `:` and a second one. */
  const reference = (sheet: string | undefined, first: Token): Read | undefined => {
    const start = addressOf(first.raw, sheet)
    if (start === undefined) return undefined
    if (!isOp(peek(), ':')) {
      references.push(start)
      return { node: { kind: 'cell', reference: start }, depth: 0 }
    }
    at += 1
    const end = rangeEnd(sheet)
    if (end === undefined) return undefined
    const range: SheetRangeReference = {
      sheet,
      top: Math.min(start.row, end.row),
      bottom: Math.max(start.row, end.row),
      left: Math.min(start.column, end.column),
      right: Math.max(start.column, end.column),
      written: `${first.raw}:${end.written}`,
    }
    references.push(range)
    return { node: { kind: 'range', reference: range }, depth: 0 }
  }

  /** The second corner of a range: an address, qualified by the first's sheet if at all. */
  const rangeEnd = (sheet: string | undefined): Corner | undefined => {
    const token = peek()
    return token !== undefined && isQualifier(token)
      ? qualifiedCorner(sheet, token)
      : corner(sheet, token)
  }

  const isQualifier = (token: Token): boolean =>
    (token.kind === 'word' || token.kind === 'quoted') && isOp(peek(1), '!')

  /** An address token at the cursor, read on `sheet`. */
  const corner = (sheet: string | undefined, token: Token | undefined): Corner | undefined => {
    if (token?.kind !== 'word' && token?.kind !== 'anchored') return undefined
    at += 1
    const end = addressOf(token.raw, sheet)
    return end === undefined ? undefined : { ...end, written: token.raw }
  }

  const qualifiedCorner = (sheet: string | undefined, token: Token): Corner | undefined => {
    if (sheet === undefined || qualifierOf(token).toLowerCase() !== sheet.toLowerCase()) {
      return undefined
    }
    at += 2
    return corner(sheet, peek())
  }

  const qualifierOf = (token: Token): string =>
    token.kind === 'quoted' ? token.raw.slice(1, -1).replaceAll("''", "'") : token.raw

  const call = (name: string, nesting: number): Read | undefined => {
    at += 1
    const args: SheetFormulaNode[] = []
    let depth = 0
    if (isOp(peek(), ')')) {
      at += 1
      return { node: { kind: 'call', name, args }, depth: 1 }
    }
    for (;;) {
      const argument = comparison(nesting + 1)
      if (argument === undefined) return undefined
      args.push(argument.node)
      depth = Math.max(depth, argument.depth)
      const next = peek()
      at += 1
      if (isOp(next, ')')) return { node: { kind: 'call', name, args }, depth: depth + 1 }
      if (!isOp(next, ',')) return undefined
    }
  }

  const word = (token: Token, nesting: number): Read | undefined => {
    if (isOp(peek(), '(')) return call(token.raw, nesting)
    if (isOp(peek(), '!')) return qualified(token)
    const upper = token.raw.toUpperCase()
    if (upper === 'TRUE' || upper === 'FALSE') {
      return { node: { kind: 'boolean', value: upper === 'TRUE' }, depth: 0 }
    }
    if (addressOf(token.raw, undefined) !== undefined) return reference(undefined, token)
    return { node: { kind: 'name', name: token.raw }, depth: 0 }
  }

  const qualified = (token: Token): Read | undefined => {
    at += 1
    const corner = peek()
    if (corner === undefined || (corner.kind !== 'word' && corner.kind !== 'anchored')) {
      return undefined
    }
    at += 1
    return reference(qualifierOf(token), corner)
  }

  const primary = (nesting: number): Read | undefined => {
    const token = peek()
    if (token === undefined) return undefined
    at += 1
    if (token.kind === 'word') return word(token, nesting)
    if (token.kind === 'quoted' || token.kind === 'anchored') return referenceForm(token)
    return isOp(token, '(') ? parenthesised(nesting) : literalOf(token)
  }

  /** A quoted sheet name or an anchored address; a quoted text qualifying nothing is a table form. */
  const referenceForm = (token: Token): Read | undefined => {
    if (token.kind === 'anchored') return reference(undefined, token)
    return isOp(peek(), '!') ? qualified(token) : { node: { kind: 'unsupported' }, depth: 0 }
  }

  const parenthesised = (nesting: number): Read | undefined => {
    const inner = comparison(nesting + 1)
    if (inner === undefined || !isOp(peek(), ')')) return undefined
    at += 1
    return inner
  }

  const prefix = (nesting: number): Read | undefined => {
    if (nesting > READER_NESTING_GUARD) {
      nested = true
      return undefined
    }
    const token = peek()
    return isAmong(token, SIGNS) ? signed(token.raw === '-' ? '-' : '+', nesting) : primary(nesting)
  }

  const signed = (operator: '-' | '+', nesting: number): Read | undefined => {
    at += 1
    const operand = prefix(nesting + 1)
    return operand === undefined
      ? undefined
      : { node: { kind: 'prefix', operator, operand: operand.node }, depth: operand.depth + 1 }
  }

  /** A run of operators of the level `level` (an index into {@link LEVELS}). */
  const run = (level: number, nesting: number): Read | undefined => {
    const operators = LEVELS[level]
    if (operators === undefined) return prefix(nesting)
    const next = (): Read | undefined => run(level + 1, nesting)
    const first = next()
    return first === undefined ? undefined : runAfter(first, operators, next)
  }

  /** The rest of a run after its first operand, while the operators are of its level. */
  const runAfter = (
    first: Read,
    operators: ReadonlySet<string>,
    next: () => Read | undefined
  ): Read | undefined => {
    const operands: SheetFormulaNode[] = [first.node]
    const written: SheetOperator[] = []
    let { depth } = first
    for (let token = peek(); isAmong(token, operators); token = peek()) {
      written.push(token.raw as SheetOperator)
      at += 1
      const operand = next()
      if (operand === undefined) return undefined
      operands.push(operand.node)
      depth = Math.max(depth, operand.depth)
    }
    if (written.length === 0) return first
    return { node: { kind: 'binary', operators: written, operands }, depth: depth + 1 }
  }

  /** One comparison at most: comparisons do not chain. */
  const comparison = (nesting: number): Read | undefined => {
    const left = run(0, nesting)
    const operator = peek()
    if (left === undefined || !isAmong(operator, COMPARISONS)) return left
    at += 1
    const right = run(0, nesting)
    return right === undefined || isAmong(peek(), COMPARISONS)
      ? undefined
      : {
          node: {
            kind: 'binary',
            operators: [operator.raw as SheetOperator],
            operands: [left.node, right.node],
          },
          depth: Math.max(left.depth, right.depth) + 1,
        }
  }

  return {
    read: (): Read | undefined => {
      const whole = comparison(0)
      return whole !== undefined && at === tokens.length ? whole : undefined
    },
    references: (): readonly (SheetCellReference | SheetRangeReference)[] => references,
    nested: (): boolean => nested,
  }
}

/* eslint-enable functional/no-let, functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- the reader's cursor ends here */

/**
 * Read a cell's formula, the text after its `=`, in a sheet's grammar: its
 * tree and what it reads, or that it cannot be read (an empty formula
 * included).
 */
export const parseSheetFormula = (text: string): SheetFormulaParse => {
  const tokens = tokenize(text)
  if (tokens.some((token) => token.kind === 'other')) {
    return { ok: false, tokens: tokens.length, nested: false }
  }
  const reader = readerOf(tokens)
  const read = reader.read()
  if (read === undefined) return { ok: false, tokens: tokens.length, nested: reader.nested() }
  return {
    ok: true,
    tree: read.node,
    tokens: tokens.length,
    depth: read.depth,
    references: reader.references(),
  }
}

/** The cells a range covers, rows times columns. */
export const rangeArea = (range: SheetRangeReference): number =>
  (range.bottom - range.top + 1) * (range.right - range.left + 1)

/** Whether a reference is a range rather than one cell. */
export const isRangeReference = (
  reference: SheetCellReference | SheetRangeReference
): reference is SheetRangeReference => 'top' in reference

/** Which ceiling a cell's formula crosses, if any, as the batch's refusal reports it. */
export type SheetFormulaCeiling =
  | { readonly ceiling: 'length'; readonly length: number }
  | { readonly ceiling: 'depth'; readonly depth: number | 'more than 2048' }
  | { readonly ceiling: 'range'; readonly range: string; readonly area: number }

/**
 * The first ceiling a formula crosses: its length (characters after the `=`),
 * how deep it nests, or a range it reads; `undefined` within all three. A
 * formula that cannot be read for any other reason crosses none.
 */
export const sheetFormulaCeilingOf = (
  text: string,
  parsed: SheetFormulaParse
): SheetFormulaCeiling | undefined => {
  const { length } = [...text]
  if (length > FORMULA_LIMITS.textCharacters) return { ceiling: 'length', length }
  if (!parsed.ok) return parsed.nested ? { ceiling: 'depth', depth: 'more than 2048' } : undefined
  if (parsed.depth > FORMULA_LIMITS.depth) return { ceiling: 'depth', depth: parsed.depth }
  const wide = parsed.references
    .filter(isRangeReference)
    .find((range) => rangeArea(range) > FORMULA_LIMITS.listElements)
  return wide === undefined
    ? undefined
    : { ceiling: 'range', range: wide.written, area: rangeArea(wide) }
}
