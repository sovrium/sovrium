/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The tokenizer of the formula language.
 *
 * One pass of one regular expression over the text: every character belongs
 * to exactly one token, so a character no rule reads is itself a token of
 * kind `unexpected`. Positions are 1-based characters, as sentence S6 names
 * them. Nothing here judges the vocabulary: a statement separator, a comment
 * or a `$1` parameter is a token like any other, refused by the reader.
 */

/** The kinds of token the reader sees. */
export type TokenKind =
  'number' | 'text' | 'name' | 'brace' | 'operator' | 'refused' | 'unclosed-text' | 'unexpected'

/** One token, with the text as written and where it starts. */
export interface Token {
  readonly kind: TokenKind
  /** The text as written in the formula. */
  readonly raw: string
  /** For `text`, the value; for `brace`, the name inside; otherwise `raw`. */
  readonly value: string
  /** 1-based character position of the token's first character. */
  readonly at: number
}

/**
 * One alternative per token kind, tried in order. The operators run longest
 * first so `<=` is never read as `<` then `=`. `--` and `/*` open a comment
 * and `;` separates statements: read here, refused by the reader with
 * sentence S3, as are a `$1` parameter and a back-quoted identifier.
 */
const TOKEN_PATTERN =
  /(?<space>\s+)|(?<number>(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)|(?<single>'(?:[^']|'')*')|(?<double>"(?:[^"\\]|\\[\s\S])*")|(?<open>['"][\s\S]*)|(?<name>[A-Za-z_][A-Za-z0-9_]*)|(?<brace>\{[^{}]*\})|(?<parameter>\$\d+)|(?<backtick>`[^`]*`)|(?<refusedOperator>;|--|\/\*)|(?<operator>!~\*|::|!~|~\*|==|!=|<>|<=|>=|&&|\|\||[=<>+\-*/%^&!?:(),.~[\]])|(?<bad>[\s\S])/gu

/** The value of a single-quoted text: SQL's doubled quote, a backslash read literally. */
const singleQuotedValue = (raw: string): string => raw.slice(1, -1).replaceAll("''", "'")

/** The value of a double-quoted text: `\"` and `\\` escapes, the spreadsheet tools' rule. */
const doubleQuotedValue = (raw: string): string =>
  raw.slice(1, -1).replace(/\\([\s\S])/g, (_match, escaped: string) => escaped)

type Groups = Readonly<Record<string, string | undefined>>

/** How each group of {@link TOKEN_PATTERN} becomes a token; `space` becomes none. */
const TOKEN_OF_GROUP: readonly (readonly [
  string,
  (raw: string, at: number) => Token | undefined,
])[] = [
  ['space', () => undefined],
  ['number', (raw, at) => ({ kind: 'number', raw, value: raw, at })],
  ['single', (raw, at) => ({ kind: 'text', raw, value: singleQuotedValue(raw), at })],
  ['double', (raw, at) => ({ kind: 'text', raw, value: doubleQuotedValue(raw), at })],
  ['open', (raw, at) => ({ kind: 'unclosed-text', raw, value: raw, at })],
  ['name', (raw, at) => ({ kind: 'name', raw, value: raw, at })],
  ['brace', (raw, at) => ({ kind: 'brace', raw, value: raw.slice(1, -1), at })],
  ['parameter', (raw, at) => ({ kind: 'refused', raw, value: raw, at })],
  ['backtick', (raw, at) => ({ kind: 'refused', raw, value: raw, at })],
  ['refusedOperator', (raw, at) => ({ kind: 'refused', raw, value: raw, at })],
  ['operator', (raw, at) => ({ kind: 'operator', raw, value: raw, at })],
]

const tokenOf = (groups: Groups, raw: string, at: number): Token | undefined => {
  const rule = TOKEN_OF_GROUP.find(([group]) => groups[group] !== undefined)
  return rule === undefined ? { kind: 'unexpected', raw, value: raw, at } : rule[1](raw, at)
}

/**
 * The tokens of `text`, whitespace left out. Positions count characters
 * (code points), so a formula holding an accented letter or an emoji is
 * located where its author sees it.
 */
export const tokenize = (text: string): readonly Token[] => {
  const astral = /[\uD800-\uDFFF]/.test(text)
  return [...text.matchAll(TOKEN_PATTERN)].flatMap((match) => {
    const at = (astral ? [...text.slice(0, match.index)].length : match.index) + 1
    const token = tokenOf(match.groups ?? {}, match[0], at)
    return token === undefined ? [] : [token]
  })
}
