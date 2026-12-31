/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reading position the formula parser moves through its tokens: the
 * token stream, the table's field names, and the small steps every grammar
 * rule takes (look at a token, expect one, fail at one). Shared by the
 * operator parser and the parser of the primary and postfix forms.
 */

import type { UnreadableReason } from './formula-sentences'
import type { Token } from './formula-tokenizer'

/** Why a formula cannot be read. */
export type ParseFailure =
  | { readonly kind: 'unreadable'; readonly at: number; readonly what: UnreadableReason }
  | { readonly kind: 'vocabulary'; readonly token: string }
  | { readonly kind: 'nesting'; readonly nesting: number }

/** The tokens being read, the table's field names (lower-cased) and where the text ends. */
export interface Reader {
  readonly tokens: readonly Token[]
  readonly fieldNames: ReadonlySet<string>
  /** Where the text ends, for a failure past the last token. */
  readonly end: number
}

export type Fail = { readonly failure: ParseFailure }
export type Step<T> = { readonly value: T; readonly next: number } | Fail

export const isFail = <T>(step: Step<T>): step is Fail => 'failure' in step

export const tokenAt = (reader: Reader, position: number): Token | undefined =>
  reader.tokens[position]

export const lower = (token: Token | undefined): string =>
  token?.kind === 'name' ? token.value.toLowerCase() : ''

export const isOperator = (token: Token | undefined, text: string): boolean =>
  token?.kind === 'operator' && token.value === text

export const isWord = (token: Token | undefined, word: string): boolean => lower(token) === word

export const unreadable = (at: number, what: UnreadableReason): Fail => ({
  failure: { kind: 'unreadable', at, what },
})

export const unexpected = (reader: Reader, position: number): Fail => {
  const token = tokenAt(reader, position)
  if (token === undefined) return unreadable(reader.end, 'an operator is missing its operand')
  if (token.kind === 'unclosed-text') return unreadable(token.at, 'a text is not closed')
  return unreadable(token.at, `unexpected ${token.raw}`)
}

export const expectOperator = (reader: Reader, position: number, text: string): Step<true> =>
  isOperator(tokenAt(reader, position), text)
    ? { value: true, next: position + 1 }
    : unexpected(reader, position)

export const expectWord = (reader: Reader, position: number, word: string): Step<true> =>
  isWord(tokenAt(reader, position), word)
    ? { value: true, next: position + 1 }
    : unexpected(reader, position)
