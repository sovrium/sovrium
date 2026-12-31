/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The primary and postfix forms of the formula language: literals, references in their four
 * spellings, calls, the SQL forms kept with their SQL meaning (`CASE`, `CAST`, `EXTRACT`,
 * `SUBSTRING … FROM … FOR`, `OVERLAY … PLACING`, `INTERVAL`, `CURRENT_DATE`, `CURRENT_TIMESTAMP`),
 * the prefix operators, `x::type`, the method form `x.f(…)` and an array subscript. An SQL word
 * outside those forms, and a dotted name, stop the reading with sentence S3's token.
 */

import {
  expectOperator,
  expectWord,
  isFail,
  isOperator,
  isWord,
  lower,
  tokenAt,
  type Fail,
  type Step,
} from './formula-reader'
import type { FormsToolkit } from './formula-parser'
import type { FormulaNode, UnaryOperator } from './formula-tree'

type Parsed = { readonly value: FormulaNode; readonly next: number }

const vocabulary = (token: string): Fail => ({ failure: { kind: 'vocabulary', token } })

/** An A1 cell name (`B2`, `AA10`), as a spreadsheet writes it. */
const CELL_NAME = /^[A-Z]{1,3}[1-9]\d*$/

const PREFIX_OPERATORS: Readonly<Record<string, UnaryOperator>> = { '-': '-', '+': '+', '!': '!' }

// ---------------------------------------------------------------------------
// Prefix and primary forms
// ---------------------------------------------------------------------------

/** One primary form, or a prefix operator applied to one. */
export const parsePrefixForm = (
  kit: FormsToolkit,
  position: number,
  nesting: number
): Step<FormulaNode> => {
  const token = tokenAt(kit.reader, position)
  if (token === undefined) return kit.unexpected(kit.reader, position)
  switch (token.kind) {
    case 'number':
      return {
        value: { kind: 'number', value: Number(token.raw), raw: token.raw, at: token.at },
        next: position + 1,
      }
    case 'text':
      return { value: { kind: 'text', value: token.value, at: token.at }, next: position + 1 }
    case 'brace':
      return {
        value: { kind: 'reference', name: token.value.trim(), form: 'brace', at: token.at },
        next: position + 1,
      }
    case 'name':
      return parseName(kit, position, nesting)
    case 'operator':
      return parseOperatorPrefix(kit, position, nesting)
    case 'refused':
    case 'unclosed-text':
    case 'unexpected':
      return kit.unexpected(kit.reader, position)
  }
}

const parseOperatorPrefix = (
  kit: FormsToolkit,
  position: number,
  nesting: number
): Step<FormulaNode> => {
  const token = tokenAt(kit.reader, position)
  if (isOperator(token, '(')) return parseGroup(kit, position, nesting)
  const operator = token === undefined ? undefined : PREFIX_OPERATORS[token.value]
  if (operator === undefined || token === undefined) return kit.unexpected(kit.reader, position)
  return unary(
    operator,
    token.at,
    kit.parseExpression(kit.reader, position + 1, kit.prefixOperandPower, nesting + 1)
  )
}

const unary = (
  operator: UnaryOperator,
  at: number,
  operand: Step<FormulaNode>
): Step<FormulaNode> =>
  isFail(operand)
    ? operand
    : { value: { kind: 'unary', operator, operand: operand.value, at }, next: operand.next }

/** `( expression )`: parentheses group and add no node. */
const parseGroup = (kit: FormsToolkit, position: number, nesting: number): Step<FormulaNode> => {
  const openAt = tokenAt(kit.reader, position)?.at ?? 0
  const inner = kit.parseExpression(kit.reader, position + 1, 0, nesting + 1)
  if (isFail(inner)) return inner
  if (isOperator(tokenAt(kit.reader, inner.next), ')')) {
    return { value: inner.value, next: inner.next + 1 }
  }
  return tokenAt(kit.reader, inner.next) === undefined
    ? kit.unreadable(openAt, 'a parenthesis is not closed')
    : kit.unexpected(kit.reader, inner.next)
}

/** The words that read as a form of their own rather than a name. */
const WORD_FORMS: Readonly<
  Record<string, (kit: FormsToolkit, position: number, nesting: number) => Step<FormulaNode>>
> = {
  true: (kit, position) => literalWord(kit, position, true),
  false: (kit, position) => literalWord(kit, position, false),
  null: (kit, position) => ({
    value: { kind: 'blank', at: atOf(kit, position) },
    next: position + 1,
  }),
  not: (kit, position, nesting) =>
    unary(
      'not',
      atOf(kit, position),
      kit.parseExpression(kit.reader, position + 1, kit.notOperandPower, nesting + 1)
    ),
  case: (kit, position, nesting) => parseCase(kit, position, nesting),
  interval: (kit, position) => parseInterval(kit, position),
  current_date: (kit, position) => clock(kit, position, 'CURRENT_DATE'),
  current_timestamp: (kit, position) => clock(kit, position, 'CURRENT_TIMESTAMP'),
}

const atOf = (kit: FormsToolkit, position: number): number => tokenAt(kit.reader, position)?.at ?? 0

const literalWord = (kit: FormsToolkit, position: number, value: boolean): Step<FormulaNode> => ({
  value: { kind: 'boolean', value, at: atOf(kit, position) },
  next: position + 1,
})

const clock = (
  kit: FormsToolkit,
  position: number,
  name: 'CURRENT_DATE' | 'CURRENT_TIMESTAMP'
): Step<FormulaNode> => ({
  value: { kind: 'clock', name, at: atOf(kit, position) },
  next: position + 1,
})

const parseInterval = (kit: FormsToolkit, position: number): Step<FormulaNode> => {
  const text = tokenAt(kit.reader, position + 1)
  return text?.kind === 'text'
    ? { value: { kind: 'interval', text: text.value, at: atOf(kit, position) }, next: position + 2 }
    : kit.unexpected(kit.reader, position + 1)
}

/** The reference a bare name is when it is nothing else. */
const bareReference = (kit: FormsToolkit, position: number): Step<FormulaNode> => {
  const token = tokenAt(kit.reader, position)
  return {
    value: { kind: 'reference', name: token?.value ?? '', form: 'bare', at: token?.at ?? 0 },
    next: position + 1,
  }
}

/** A name that is no field: a word form, an SQL word (refused), a cell, or a reference. */
const parseKeywordName = (
  kit: FormsToolkit,
  position: number,
  nesting: number
): Step<FormulaNode> => {
  const word = lower(tokenAt(kit.reader, position))
  const form = WORD_FORMS[word]
  if (form !== undefined) return form(kit, position, nesting)
  if (kit.sqlWords.has(word)) return vocabulary(tokenAt(kit.reader, position)?.raw ?? word)
  return parseCell(kit, position) ?? bareReference(kit, position)
}

/** A name: a call, a word form, a cell, or a reference. Fields win over SQL words. */
const parseName = (kit: FormsToolkit, position: number, nesting: number): Step<FormulaNode> => {
  const word = lower(tokenAt(kit.reader, position))
  // SQL's NOT and CASE keep their SQL reading even before a parenthesis.
  const sqlWord = word === 'not' || word === 'case' ? WORD_FORMS[word] : undefined
  if (sqlWord !== undefined) return sqlWord(kit, position, nesting)
  if (isOperator(tokenAt(kit.reader, position + 1), '(')) return parseCall(kit, position, nesting)
  return kit.reader.fieldNames.has(word)
    ? bareReference(kit, position)
    : parseKeywordName(kit, position, nesting)
}

/** `A1:C3` and `Sheet1!A1` read as cells (refused in a table by the resolver), or nothing. */
const parseCell = (kit: FormsToolkit, position: number): Step<FormulaNode> | undefined => {
  const first = tokenAt(kit.reader, position)
  const separator = tokenAt(kit.reader, position + 1)
  const second = tokenAt(kit.reader, position + 2)
  if (first === undefined || second?.kind !== 'name' || !CELL_NAME.test(second.value)) {
    return undefined
  }
  const range = isOperator(separator, ':') && CELL_NAME.test(first.value)
  const sheet = isOperator(separator, '!')
  if (!range && !sheet) return undefined
  return {
    value: {
      kind: 'cell',
      reference: `${first.value}${separator?.value ?? ''}${second.value}`,
      at: first.at,
    },
    next: position + 3,
  }
}

// ---------------------------------------------------------------------------
// Calls and the SQL call forms
// ---------------------------------------------------------------------------

const CALL_FORMS: Readonly<
  Record<
    string,
    (kit: FormsToolkit, position: number, nesting: number) => Step<FormulaNode> | undefined
  >
> = {
  cast: (kit, position, nesting) => parseCast(kit, position, nesting),
  extract: (kit, position, nesting) =>
    isWord(tokenAt(kit.reader, position + 3), 'from')
      ? parseExtract(kit, position, nesting)
      : undefined,
  substring: (kit, position, nesting) => parseKeywordCall(kit, position, nesting, 'substring'),
  overlay: (kit, position, nesting) => parseKeywordCall(kit, position, nesting, 'overlay'),
  prop: (kit, position) => parseNamedReference(kit, position, 'prop'),
  field: (kit, position) => parseNamedReference(kit, position, 'field'),
}

const parseCall = (kit: FormsToolkit, position: number, nesting: number): Step<FormulaNode> => {
  const token = tokenAt(kit.reader, position)
  const form = CALL_FORMS[lower(token)]?.(kit, position, nesting)
  if (form !== undefined) return form
  const args = kit.parseArguments(
    kit.reader,
    position + 2,
    nesting + 1,
    tokenAt(kit.reader, position + 1)?.at ?? 0
  )
  return isFail(args)
    ? args
    : {
        value: {
          kind: 'call',
          name: token?.value ?? '',
          args: args.value,
          method: false,
          at: token?.at ?? 0,
        },
        next: args.next,
      }
}

/** `prop("name")` and `field('name')`: a reference spelled as a call, or an ordinary call. */
const parseNamedReference = (
  kit: FormsToolkit,
  position: number,
  form: 'prop' | 'field'
): Step<FormulaNode> | undefined => {
  const name = tokenAt(kit.reader, position + 2)
  if (name?.kind !== 'text' || !isOperator(tokenAt(kit.reader, position + 3), ')')) return undefined
  return {
    value: { kind: 'reference', name: name.value, form, at: atOf(kit, position) },
    next: position + 4,
  }
}

/** A type name as SQL writes it: one or two words, with an optional `(n[, m])`. */
const parseTypeName = (kit: FormsToolkit, position: number): Step<string> => {
  const first = tokenAt(kit.reader, position)
  if (first?.kind !== 'name') return kit.unexpected(kit.reader, position)
  const second = lower(tokenAt(kit.reader, position + 1))
  const twoWords = second === 'precision' || second === 'varying'
  const words = twoWords ? `${lower(first)} ${second}` : lower(first)
  const after = twoWords ? position + 2 : position + 1
  if (!isOperator(tokenAt(kit.reader, after), '(')) return { value: words, next: after }
  const close = [after + 2, after + 4].find((index) => isOperator(tokenAt(kit.reader, index), ')'))
  return close === undefined
    ? kit.unexpected(kit.reader, after + 2)
    : {
        value: `${words}(${kit.reader.tokens
          .slice(after + 1, close)
          .map((token) => token.raw)
          .join('')})`,
        next: close + 1,
      }
}

/** `CAST(x AS type)`. */
const parseCast = (kit: FormsToolkit, position: number, nesting: number): Step<FormulaNode> => {
  const operand = kit.parseExpression(kit.reader, position + 2, 0, nesting + 1)
  if (isFail(operand)) return operand
  const as = expectWord(kit.reader, operand.next, 'as')
  if (isFail(as)) return as
  const type = parseTypeName(kit, as.next)
  if (isFail(type)) return type
  const close = expectOperator(kit.reader, type.next, ')')
  if (isFail(close)) return close
  return {
    value: {
      kind: 'cast',
      operand: operand.value,
      type: type.value,
      form: 'cast',
      at: atOf(kit, position),
    },
    next: close.next,
  }
}

/** `EXTRACT(part FROM x)`. */
const parseExtract = (kit: FormsToolkit, position: number, nesting: number): Step<FormulaNode> => {
  const part = lower(tokenAt(kit.reader, position + 2))
  const operand = kit.parseExpression(kit.reader, position + 4, 0, nesting + 1)
  if (isFail(operand)) return operand
  const close = expectOperator(kit.reader, operand.next, ')')
  if (isFail(close)) return close
  return {
    value: { kind: 'extract', part, operand: operand.value, at: atOf(kit, position) },
    next: close.next,
  }
}

/**
 * `SUBSTRING(x FROM a [FOR b])` and `OVERLAY(x PLACING y FROM a [FOR b])`; a
 * call written with commas is an ordinary call (`undefined` here).
 */
const parseKeywordCall = (
  kit: FormsToolkit,
  position: number,
  nesting: number,
  name: 'substring' | 'overlay'
): Step<FormulaNode> | undefined => {
  const operand = kit.parseExpression(kit.reader, position + 2, 0, nesting + 1)
  if (isFail(operand)) return undefined
  const keyword = name === 'overlay' ? 'placing' : 'from'
  if (!isWord(tokenAt(kit.reader, operand.next), keyword)) return undefined
  const clauses = parseClauses(
    kit,
    operand.next,
    nesting,
    name === 'overlay' ? ['placing', 'from'] : ['from']
  )
  if (isFail(clauses)) return clauses
  const [first, second, length] = clauses.value
  const at = atOf(kit, position)
  const value: FormulaNode =
    name === 'overlay'
      ? {
          kind: 'overlay',
          operand: operand.value,
          placing: first as FormulaNode,
          from: second as FormulaNode,
          length,
          at,
        }
      : {
          kind: 'substring',
          operand: operand.value,
          from: first as FormulaNode,
          length: second,
          at,
        }
  return { value, next: clauses.next }
}

/** The `KEYWORD expr` clauses, then an optional `FOR expr`, then `)`. */
const parseClauses = (
  kit: FormsToolkit,
  position: number,
  nesting: number,
  keywords: readonly string[]
): Step<readonly (FormulaNode | undefined)[]> => {
  const required = keywords.reduce<Step<readonly FormulaNode[]>>(
    (done, keyword) => {
      if (isFail(done)) return done
      const word = expectWord(kit.reader, done.next, keyword)
      if (isFail(word)) return word
      const clause = kit.parseExpression(kit.reader, word.next, 0, nesting + 1)
      return isFail(clause) ? clause : { value: [...done.value, clause.value], next: clause.next }
    },
    { value: [], next: position }
  )
  if (isFail(required)) return required
  const length = isWord(tokenAt(kit.reader, required.next), 'for')
    ? kit.parseExpression(kit.reader, required.next + 1, 0, nesting + 1)
    : undefined
  if (length !== undefined && isFail(length)) return length
  const close = expectOperator(kit.reader, length?.next ?? required.next, ')')
  if (isFail(close)) return close
  return { value: [...required.value, length?.value], next: close.next }
}

/** The optional `x` of `CASE x WHEN …`; none for `CASE WHEN …`. */
const parseCaseSubject = (
  kit: FormsToolkit,
  position: number,
  nesting: number
): Step<FormulaNode | undefined> =>
  isWord(tokenAt(kit.reader, position), 'when')
    ? { value: undefined, next: position }
    : kit.parseExpression(kit.reader, position, 0, nesting + 1)

/** The optional `ELSE c`. */
const parseCaseElse = (
  kit: FormsToolkit,
  position: number,
  nesting: number
): Step<FormulaNode | undefined> =>
  isWord(tokenAt(kit.reader, position), 'else')
    ? kit.parseExpression(kit.reader, position + 1, 0, nesting + 1)
    : { value: undefined, next: position }

/** `CASE [x] WHEN a THEN b … [ELSE c] END`. */
const parseCase = (kit: FormsToolkit, position: number, nesting: number): Step<FormulaNode> => {
  const subject = parseCaseSubject(kit, position + 1, nesting)
  if (isFail(subject)) return subject
  const branches = parseBranches(kit, subject.next, nesting, [])
  if (isFail(branches)) return branches
  const otherwise = parseCaseElse(kit, branches.next, nesting)
  if (isFail(otherwise)) return otherwise
  const end = expectWord(kit.reader, otherwise.next, 'end')
  if (isFail(end)) return end
  return {
    value: {
      kind: 'case',
      subject: subject.value,
      branches: branches.value,
      otherwise: otherwise.value,
      at: atOf(kit, position),
    },
    next: end.next,
  }
}

type Branch = { readonly when: FormulaNode; readonly then: FormulaNode }

const parseBranches = (
  kit: FormsToolkit,
  position: number,
  nesting: number,
  done: readonly Branch[]
): Step<readonly Branch[]> => {
  if (!isWord(tokenAt(kit.reader, position), 'when')) {
    return done.length === 0
      ? kit.unexpected(kit.reader, position)
      : { value: done, next: position }
  }
  const when = kit.parseExpression(kit.reader, position + 1, 0, nesting + 1)
  if (isFail(when)) return when
  const thenWord = expectWord(kit.reader, when.next, 'then')
  if (isFail(thenWord)) return thenWord
  const then = kit.parseExpression(kit.reader, thenWord.next, 0, nesting + 1)
  if (isFail(then)) return then
  return parseBranches(kit, then.next, nesting, [...done, { when: when.value, then: then.value }])
}

// ---------------------------------------------------------------------------
// Postfix forms
// ---------------------------------------------------------------------------

/** `x::type`, `x.f(…)`, `x[i]`, `x[a:b]` after `left`, or nothing; a dotted name is refused. */
export const parsePostfix = (
  kit: FormsToolkit,
  left: Parsed,
  nesting: number
): Step<FormulaNode> | undefined => {
  const token = tokenAt(kit.reader, left.next)
  if (isOperator(token, '::')) return parseColonCast(kit, left)
  if (isOperator(token, '.')) return parseMember(kit, left, nesting)
  if (isOperator(token, '[')) return parseSubscript(kit, left, nesting)
  return undefined
}

const parseColonCast = (kit: FormsToolkit, left: Parsed): Step<FormulaNode> => {
  const type = parseTypeName(kit, left.next + 1)
  return isFail(type)
    ? type
    : {
        value: {
          kind: 'cast',
          operand: left.value,
          type: type.value,
          form: 'colon',
          at: atOf(kit, left.next),
        },
        next: type.next,
      }
}

const describe = (node: FormulaNode): string => (node.kind === 'reference' ? node.name : '')

const parseMember = (kit: FormsToolkit, left: Parsed, nesting: number): Step<FormulaNode> => {
  const member = tokenAt(kit.reader, left.next + 1)
  if (member?.kind !== 'name') return kit.unexpected(kit.reader, left.next + 1)
  if (!isOperator(tokenAt(kit.reader, left.next + 2), '(')) {
    return vocabulary(`${describe(left.value)}.${member.value}`)
  }
  const args = kit.parseArguments(
    kit.reader,
    left.next + 3,
    nesting + 1,
    tokenAt(kit.reader, left.next + 2)?.at ?? 0
  )
  return isFail(args)
    ? args
    : {
        value: {
          kind: 'call',
          name: member.value,
          args: [left.value, ...args.value],
          method: true,
          at: member.at,
        },
        next: args.next,
      }
}

const parseSubscript = (kit: FormsToolkit, left: Parsed, nesting: number): Step<FormulaNode> => {
  const index = kit.parseExpression(kit.reader, left.next + 1, 0, nesting + 1)
  if (isFail(index)) return index
  const slice = isOperator(tokenAt(kit.reader, index.next), ':')
  const upper = slice ? kit.parseExpression(kit.reader, index.next + 1, 0, nesting + 1) : undefined
  if (upper !== undefined && isFail(upper)) return upper
  const close = expectOperator(kit.reader, upper?.next ?? index.next, ']')
  if (isFail(close)) return close
  return {
    value: {
      kind: 'subscript',
      operand: left.value,
      index: index.value,
      upper: upper?.value,
      at: atOf(kit, left.next),
    },
    next: close.next,
  }
}
