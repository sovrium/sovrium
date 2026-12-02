/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The parser of the formula language: tokens to a syntax tree, by binding
 * power, following the language's twelve levels (loosest first):
 *
 *   1 `c ? a : b` (right)   2 OR   3 AND, &&   4 NOT (prefix, loose)
 *   5 comparisons, IS [NOT] NULL, [NOT] IN, [NOT] BETWEEN (no chaining)
 *   6 `&`, `||`   7 `+`, `-`   8 `*`, `/`, `%`   9 `^` (left)
 *   10 prefix `-`, `+`, `!`   11 `x::type`, `x.f(…)`, `x[i]`   12 primaries
 *
 * It reads text only: whether a name is a field or a function is the
 * resolver's question. It does know the table's field names, so a field
 * named like an SQL word (`order`, `values`) still reads as the field.
 *
 * Pure and total: a formula it cannot read yields a {@link ParseFailure},
 * never a throw. The reader's recursion is bounded by
 * {@link READER_NESTING_GUARD}.
 */

import { READER_NESTING_GUARD } from './formula-limits'
import { parsePostfix, parsePrefixForm } from './formula-parser-forms'
import {
  expectOperator,
  expectWord,
  isFail,
  isOperator,
  isWord,
  lower,
  tokenAt,
  unexpected,
  unreadable,
  type ParseFailure,
  type Reader,
  type Step,
} from './formula-reader'
import { tokenize, type Token } from './formula-tokenizer'
import type { BinaryOperator, FormulaNode } from './formula-tree'

export type { ParseFailure } from './formula-reader'

export type ParseResult =
  | { readonly ok: true; readonly tree: FormulaNode }
  | { readonly ok: false; readonly failure: ParseFailure }

/** What the parser knows of the table: its field names, lower-cased. */
export interface ParseContext {
  readonly fieldNames?: ReadonlySet<string> | undefined
}

// ---------------------------------------------------------------------------
// Binding powers
// ---------------------------------------------------------------------------

const BP = {
  conditional: 10,
  or: 20,
  and: 30,
  notOperand: 35,
  comparison: 50,
  concatenation: 60,
  additive: 70,
  multiplicative: 80,
  power: 90,
  prefixOperand: 100,
  postfix: 110,
} as const

const COMPARISONS: Readonly<Record<string, BinaryOperator>> = {
  '=': '=',
  '==': '=',
  '!=': '!=',
  '<>': '!=',
  '<': '<',
  '<=': '<=',
  '>': '>',
  '>=': '>=',
  '~': '~',
  '~*': '~*',
  '!~': '!~',
  '!~*': '!~*',
}

const ARITHMETIC: Readonly<Record<string, readonly [BinaryOperator, number]>> = {
  '&': ['&', BP.concatenation],
  '||': ['||', BP.concatenation],
  '+': ['+', BP.additive],
  '-': ['-', BP.additive],
  '*': ['*', BP.multiplicative],
  '/': ['/', BP.multiplicative],
  '%': ['%', BP.multiplicative],
  '^': ['^', BP.power],
}

/** SQL words outside the language's SQL forms: refused unless a field bears the name. */
const SQL_WORDS: ReadonlySet<string> = new Set([
  'select',
  'from',
  'where',
  'union',
  'intersect',
  'except',
  'insert',
  'update',
  'delete',
  'drop',
  'create',
  'alter',
  'table',
  'join',
  'limit',
  'offset',
  'order',
  'group',
  'having',
  'into',
  'values',
  'pragma',
  'attach',
  'detach',
  'exec',
  'execute',
  'truncate',
  'grant',
  'revoke',
  'returning',
  'vacuum',
  'begin',
  'commit',
  'rollback',
  'distinct',
  'exists',
  'like',
  'ilike',
  'similar',
  'collate',
])

// ---------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------

/** One expression whose operators all bind tighter than `minimum`. */
const parseExpression = (
  reader: Reader,
  position: number,
  minimum: number,
  nesting: number
): Step<FormulaNode> => {
  if (nesting > READER_NESTING_GUARD) return { failure: { kind: 'nesting', nesting } }
  const prefix = parsePrefix(reader, position, nesting)
  return isFail(prefix)
    ? prefix
    : parseInfix(reader, prefix, { minimum, nesting, afterComparison: false })
}

/** The operators after `left`, while they bind tighter than `minimum`. */
const parseInfix = (
  reader: Reader,
  left: { readonly value: FormulaNode; readonly next: number },
  scope: ComparisonScope
): Step<FormulaNode> => {
  const step = infixStep(reader, left, scope)
  if (step === undefined) return left
  if (isFail(step.result)) return step.result
  return parseInfix(reader, step.result, { ...scope, afterComparison: step.comparison })
}

type InfixStep = { readonly result: Step<FormulaNode>; readonly comparison: boolean } | undefined

const binary = (
  operator: BinaryOperator,
  left: FormulaNode,
  right: Step<FormulaNode>,
  at: number
): Step<FormulaNode> =>
  isFail(right)
    ? right
    : { value: { kind: 'binary', operator, left, right: right.value, at }, next: right.next }

const infixStep = (
  reader: Reader,
  left: { readonly value: FormulaNode; readonly next: number },
  scope: ComparisonScope
): InfixStep => {
  const token = tokenAt(reader, left.next)
  if (token === undefined) return undefined
  const { minimum, nesting } = scope
  return (
    logicalStep(reader, left, minimum, nesting) ??
    comparisonStep(reader, left, scope) ??
    arithmeticStep(reader, left, minimum, nesting) ??
    postfixStep(reader, left, minimum, nesting)
  )
}

const logicalStep = (
  reader: Reader,
  left: { readonly value: FormulaNode; readonly next: number },
  minimum: number,
  nesting: number
): InfixStep => {
  const token = tokenAt(reader, left.next)
  if (isOperator(token, '?') && BP.conditional > minimum) {
    return { result: parseConditional(reader, left, nesting), comparison: false }
  }
  const word = lower(token)
  const isOr = word === 'or'
  const isAnd = word === 'and' || isOperator(token, '&&')
  const power = isOr ? BP.or : BP.and
  if (!(isOr || isAnd) || power <= minimum || token === undefined) return undefined
  const right = parseExpression(reader, left.next + 1, power, nesting + 1)
  return { result: binary(isOr ? 'or' : 'and', left.value, right, token.at), comparison: false }
}

const parseConditional = (
  reader: Reader,
  test: { readonly value: FormulaNode; readonly next: number },
  nesting: number
): Step<FormulaNode> => {
  const at = tokenAt(reader, test.next)?.at ?? reader.end
  const then = parseExpression(reader, test.next + 1, 0, nesting + 1)
  if (isFail(then)) return then
  const colon = expectOperator(reader, then.next, ':')
  if (isFail(colon)) return colon
  const otherwise = parseExpression(reader, colon.next, BP.conditional - 1, nesting + 1)
  if (isFail(otherwise)) return otherwise
  return {
    value: {
      kind: 'conditional',
      test: test.value,
      then: then.value,
      otherwise: otherwise.value,
      at,
    },
    next: otherwise.next,
  }
}

interface ComparisonScope {
  readonly minimum: number
  readonly nesting: number
  readonly afterComparison: boolean
}

/** The comparison operator at `position`, if any. */
const comparisonAt = (reader: Reader, position: number): BinaryOperator | undefined => {
  const token = tokenAt(reader, position)
  return token?.kind === 'operator' ? COMPARISONS[token.value] : undefined
}

/** A comparison operator after a comparison: refused, comparisons do not chain. */
const chained = (reader: Reader, position: number): InfixStep => ({
  result: unreadable(tokenAt(reader, position)?.at ?? reader.end, 'comparisons do not chain'),
  comparison: true,
})

const comparisonStep = (
  reader: Reader,
  left: { readonly value: FormulaNode; readonly next: number },
  scope: ComparisonScope
): InfixStep => {
  if (BP.comparison <= scope.minimum) return undefined
  const operator = comparisonAt(reader, left.next)
  if (operator === undefined && sqlComparisonForm(reader, left.next) === undefined) {
    return undefined
  }
  if (scope.afterComparison) return chained(reader, left.next)
  if (operator === undefined) {
    return { result: parseSqlComparison(reader, left, scope.nesting), comparison: true }
  }
  const right = parseExpression(reader, left.next + 1, BP.comparison, scope.nesting + 1)
  const at = tokenAt(reader, left.next)?.at ?? reader.end
  return { result: binary(operator, left.value, right, at), comparison: true }
}

/** `IS [NOT] NULL`, `[NOT] IN`, `[NOT] BETWEEN` after an operand, or nothing. */
const sqlComparisonForm = (reader: Reader, position: number): string | undefined => {
  const word = lower(tokenAt(reader, position))
  if (word === 'is' || word === 'in' || word === 'between') return word
  const following = lower(tokenAt(reader, position + 1))
  return word === 'not' && (following === 'in' || following === 'between') ? following : undefined
}

const parseSqlComparison = (
  reader: Reader,
  left: { readonly value: FormulaNode; readonly next: number },
  nesting: number
): Step<FormulaNode> => {
  const at = tokenAt(reader, left.next)?.at ?? reader.end
  const negated = isWord(tokenAt(reader, left.next), 'not')
  const start = negated ? left.next + 1 : left.next
  const word = lower(tokenAt(reader, start))
  if (word === 'is') return parseIsNull(reader, left.value, start + 1, at)
  if (word === 'in')
    return parseInList(reader, { operand: left.value, negated, at }, start + 1, nesting)
  return parseBetween(reader, { operand: left.value, negated, at }, start + 1, nesting)
}

const parseIsNull = (
  reader: Reader,
  operand: FormulaNode,
  position: number,
  at: number
): Step<FormulaNode> => {
  const negated = isWord(tokenAt(reader, position), 'not')
  const nullWord = expectWord(reader, negated ? position + 1 : position, 'null')
  return isFail(nullWord)
    ? nullWord
    : { value: { kind: 'is-null', operand, negated, at }, next: nullWord.next }
}

interface Negatable {
  readonly operand: FormulaNode
  readonly negated: boolean
  readonly at: number
}

const parseInList = (
  reader: Reader,
  head: Negatable,
  position: number,
  nesting: number
): Step<FormulaNode> => {
  const open = expectOperator(reader, position, '(')
  if (isFail(open)) return open
  const list = parseArguments(reader, open.next, nesting + 1, tokenAt(reader, position)?.at ?? 0)
  return isFail(list) ? list : { value: { kind: 'in', ...head, list: list.value }, next: list.next }
}

const parseBetween = (
  reader: Reader,
  head: Negatable,
  position: number,
  nesting: number
): Step<FormulaNode> => {
  const low = parseExpression(reader, position, BP.comparison, nesting + 1)
  if (isFail(low)) return low
  const and = expectWord(reader, low.next, 'and')
  if (isFail(and)) return and
  const high = parseExpression(reader, and.next, BP.comparison, nesting + 1)
  if (isFail(high)) return high
  return {
    value: { kind: 'between', ...head, low: low.value, high: high.value },
    next: high.next,
  }
}

const arithmeticStep = (
  reader: Reader,
  left: { readonly value: FormulaNode; readonly next: number },
  minimum: number,
  nesting: number
): InfixStep => {
  const token = tokenAt(reader, left.next)
  const entry = token?.kind === 'operator' ? ARITHMETIC[token.value] : undefined
  if (entry === undefined || token === undefined || entry[1] <= minimum) return undefined
  const [operator, power] = entry
  const right = parseExpression(reader, left.next + 1, power, nesting + 1)
  return { result: binary(operator, left.value, right, token.at), comparison: false }
}

const postfixStep = (
  reader: Reader,
  left: { readonly value: FormulaNode; readonly next: number },
  minimum: number,
  nesting: number
): InfixStep => {
  if (BP.postfix <= minimum) return undefined
  const result = parsePostfix(formsOf(reader), left, nesting)
  return result === undefined ? undefined : { result, comparison: false }
}

const parsePrefix = (reader: Reader, position: number, nesting: number): Step<FormulaNode> =>
  parsePrefixForm(formsOf(reader), position, nesting)

/** Comma-separated expressions up to the closing parenthesis opened at `openAt`. */
const parseArguments = (
  reader: Reader,
  position: number,
  nesting: number,
  openAt: number
): Step<readonly FormulaNode[]> => {
  if (isOperator(tokenAt(reader, position), ')')) return { value: [], next: position + 1 }
  return parseArgumentList(reader, position, { nesting, openAt, done: [] })
}

const parseArgumentList = (
  reader: Reader,
  position: number,
  list: {
    readonly nesting: number
    readonly openAt: number
    readonly done: readonly FormulaNode[]
  }
): Step<readonly FormulaNode[]> => {
  const { nesting, openAt, done } = list
  const argument = parseExpression(reader, position, 0, nesting)
  if (isFail(argument)) return argument
  const after = tokenAt(reader, argument.next)
  const args = [...done, argument.value]
  if (isOperator(after, ',')) {
    return parseArgumentList(reader, argument.next + 1, { nesting, openAt, done: args })
  }
  if (isOperator(after, ')')) return { value: args, next: argument.next + 1 }
  return after === undefined
    ? unreadable(openAt, 'a parenthesis is not closed')
    : unexpected(reader, argument.next)
}

/** The toolkit the prefix and postfix forms are written against. */
export interface FormsToolkit {
  readonly reader: Reader
  readonly parseExpression: typeof parseExpression
  readonly parseArguments: typeof parseArguments
  readonly unexpected: typeof unexpected
  readonly unreadable: typeof unreadable
  readonly sqlWords: ReadonlySet<string>
  readonly postfixPower: number
  readonly prefixOperandPower: number
  readonly notOperandPower: number
}

const formsOf = (reader: Reader): FormsToolkit => ({
  reader,
  parseExpression,
  parseArguments,
  unexpected,
  unreadable,
  sqlWords: SQL_WORDS,
  postfixPower: BP.postfix,
  prefixOperandPower: BP.prefixOperand,
  notOperandPower: BP.notOperand,
})

/** The first token outside the closed vocabulary: `;`, a comment, a `$1` parameter, a quoted identifier. */
const firstRefused = (tokens: readonly Token[]): Token | undefined =>
  tokens.find((token) => token.kind === 'refused')

/**
 * Read `text` into a syntax tree, or say why it cannot be read: a token
 * outside the vocabulary (sentence S3) first, then the first place the
 * grammar does not fit (sentence S6).
 */
export const parseFormula = (text: string, context: ParseContext = {}): ParseResult => {
  const tokens = tokenize(text)
  const refused = firstRefused(tokens)
  if (refused !== undefined)
    return { ok: false, failure: { kind: 'vocabulary', token: refused.raw } }
  const reader: Reader = {
    tokens,
    fieldNames: context.fieldNames ?? new Set(),
    end: [...text].length + 1,
  }
  if (tokens.length === 0) {
    return {
      ok: false,
      failure: { kind: 'unreadable', at: 1, what: 'an operator is missing its operand' },
    }
  }
  const parsed = parseExpression(reader, 0, 0, 0)
  if (isFail(parsed)) return { ok: false, failure: parsed.failure }
  if (parsed.next < tokens.length)
    return { ok: false, failure: unexpected(reader, parsed.next).failure }
  return { ok: true, tree: parsed.value }
}
