/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A PostgreSQL statement read once, left to right, into the tokens the replica
 * rule judges (`access-statement.ts`): names, the punctuation that nests and
 * separates (`. , ( ) [ ] ;`) or casts (`:`), and everything else as one kind. The reading
 * knows when it is inside a quoted name (`"…"`), a plain string (`'…'`) or a
 * comment (`--`, `/* … *\/`), none of which names a table.
 *
 * It gives up (`undefined`) on what it does not model, and so cannot read with
 * certainty: an `E'…'` string (its backslash escapes), a dollar-quoted string
 * (`$$…$$`, `$tag$…$tag$`; a positional parameter `$1` is not one), a `U&`
 * string or name, a comment nested in another, a quote left open, a control
 * character other than blank space, and any character outside ASCII written
 * outside quotes (PostgreSQL takes such a character as part of a name).
 */

export type Token =
  | { readonly kind: 'name'; readonly value: string; readonly quoted: boolean }
  | { readonly kind: 'punct'; readonly value: string }
  | { readonly kind: 'other' }

export type NameToken = Extract<Token, { kind: 'name' }>

/** The statement's tokens, or `undefined` at the first thing the reading does not model. */
export const tokenize = (statement: string): readonly Token[] | undefined => {
  const read = [...readTokens(statement)]
  return read.includes(undefined) ? undefined : read.filter((token) => token !== undefined)
}

/** Each token in turn, `undefined` (and the end) at the first thing not modelled. */
function* readTokens(statement: string): Generator<Token | undefined> {
  let at = 0
  while (at < statement.length) {
    const read = readToken(statement, at)
    if (read === undefined) {
      yield undefined
      return
    }
    if (read.token !== undefined) yield read.token
    at = read.next
  }
}

/** The end of the quoted run opened at `at` by `quote` (a doubled quote stays inside), or `-1` when it never closes. */
const closingQuote = (statement: string, at: number, quote: string): number => {
  let index = at + 1
  while (index < statement.length) {
    if (statement[index] !== quote) index += 1
    else if (statement[index + 1] === quote) index += 2
    else return index
  }
  return -1
}

/** The end of the block comment opened at `at`, or `-1` when it never closes or nests another. */
const closingComment = (statement: string, at: number): number => {
  const close = statement.indexOf('*/', at + 2)
  if (close === -1) return -1
  return statement.slice(at + 2, close).includes('/*') ? -1 : close + 1
}

type Read = { readonly token?: Token; readonly next: number } | undefined

const IDENTIFIER = /[A-Za-z_][\w$]*/y
const PARAMETER = /\$\d+/y
/** What PostgreSQL reads as blank space between tokens. */
const BLANK = /[ \t\n\r\f\v]/
/** A line comment ends at the first line break of either kind, as PostgreSQL ends it. */
const LINE_END = /[\n\r]/g

/** A comment, read past; `null` when none opens at `at`. */
const readComment = (statement: string, at: number): Read | null => {
  if (statement.startsWith('--', at)) {
    LINE_END.lastIndex = at
    const end = LINE_END.exec(statement)?.index
    return { next: end === undefined ? statement.length : end + 1 }
  }
  if (!statement.startsWith('/*', at)) return null
  const end = closingComment(statement, at)
  return end === -1 ? undefined : { next: end + 1 }
}

/** A plain string (no table) or a quoted name. */
const readQuoted = (statement: string, at: number, quote: string): Read => {
  const end = closingQuote(statement, at, quote)
  if (end === -1) return undefined
  if (quote === "'") return { token: { kind: 'other' }, next: end + 1 }
  const value = statement.slice(at + 1, end).replace(/""/g, '"')
  return { token: { kind: 'name', value, quoted: true }, next: end + 1 }
}

/** A positional parameter; anything else opened by `$` is a dollar quote, not modelled. */
const readDollar = (statement: string, at: number): Read => {
  PARAMETER.lastIndex = at
  const parameter = PARAMETER.exec(statement)
  return parameter === null
    ? undefined
    : { token: { kind: 'other' }, next: at + parameter[0].length }
}

/** A word; `null` when none starts at `at`, `undefined` for an `E'…'` string or a `U&` prefix. */
const readWord = (statement: string, at: number): Read | null => {
  IDENTIFIER.lastIndex = at
  const word = IDENTIFIER.exec(statement)?.[0]
  if (word === undefined) return null
  const next = at + word.length
  const prefixesQuote =
    (/^e$/i.test(word) && statement[next] === "'") || (/^u$/i.test(word) && statement[next] === '&')
  if (prefixesQuote) return undefined
  return { token: { kind: 'name', value: word.toLowerCase(), quoted: false }, next }
}

/** Whether `char` is outside what an unquoted statement is read as: not ASCII, or a control character. */
const unmodelledChar = (char: string): boolean => {
  const code = char.charCodeAt(0)
  return code > 0x7e || code < 0x20
}

/** The token at `at` (none for blank space and comments) and where the next starts; `undefined` for what is not modelled. */
const readToken = (statement: string, at: number): Read => {
  const char = statement[at] ?? ''
  if (BLANK.test(char)) return { next: at + 1 }
  if (unmodelledChar(char)) return undefined
  const comment = readComment(statement, at)
  if (comment !== null) return comment
  if (char === "'" || char === '"') return readQuoted(statement, at, char)
  if (char === '$') return readDollar(statement, at)
  const word = readWord(statement, at)
  if (word !== null) return word
  if ('.,()[];:'.includes(char)) return { token: { kind: 'punct', value: char }, next: at + 1 }
  return { token: { kind: 'other' }, next: at + 1 }
}

/** Whether `token` is one of `words`, written unquoted. */
export const isWord = (token: Token | undefined, ...words: readonly string[]): boolean =>
  token?.kind === 'name' && !token.quoted && words.includes(token.value)

/** Whether `token` is the punctuation `value`. */
export const isPunct = (token: Token | undefined, value: string): boolean =>
  token?.kind === 'punct' && token.value === value
