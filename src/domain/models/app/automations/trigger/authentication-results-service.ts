/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An `Authentication-Results` header value read as RFC 8601 tokens.
 *
 * The value is `authserv-id [version] ; resinfo ; resinfo …`. A comment is
 * `( … )`, nested and escaped with `\`; a quoted string is `" … "`, escaped
 * the same way. Neither ends a result: a `;` inside a quoted value or a
 * comment is text, and a `dmarc=pass` written there is no result at all. Each
 * result is `method[/version]=result`, then properties `ptype.property=value`,
 * the value a token or a quoted string.
 */

/** One result of the header: its method, its result, and its properties by `ptype.property`. */
export interface AuthenticationResult {
  readonly method: string
  readonly result: string
  readonly properties: Readonly<Record<string, string>>
}

/** A parsed header: who wrote it, and the results it reports. */
export interface AuthenticationResults {
  readonly authservId: string
  readonly results: readonly AuthenticationResult[]
}

/** A lexical piece of the value: a token, a quoted string's content, or a separator. */
type Piece =
  | { readonly kind: 'word'; readonly text: string }
  | { readonly kind: 'quoted'; readonly text: string }
  | { readonly kind: 'semicolon' }
  | { readonly kind: 'equals' }
  | { readonly kind: 'space' }

/** Where the scanner stands. */
interface Scan {
  readonly at: number
  readonly pieces: readonly Piece[]
}

/** The end of a comment opened at `start` (the index past its `)`), nested comments included. */
const commentEnd = (value: string, start: number, depth: number): number => {
  if (start >= value.length) return value.length
  const char = value[start]
  if (char === '\\') return commentEnd(value, start + 2, depth)
  if (char === '(') return commentEnd(value, start + 1, depth + 1)
  if (char === ')') return depth === 1 ? start + 1 : commentEnd(value, start + 1, depth - 1)
  return commentEnd(value, start + 1, depth)
}

/** The content and end of a quoted string opened at `start`, escapes undone. */
const quotedAt = (
  value: string,
  start: number,
  text: string
): { readonly text: string; readonly end: number } => {
  if (start >= value.length) return { text, end: value.length }
  const char = value[start] ?? ''
  if (char === '\\') return quotedAt(value, start + 2, text + (value[start + 1] ?? ''))
  if (char === '"') return { text, end: start + 1 }
  return quotedAt(value, start + 1, text + char)
}

/** The end of the word starting at `start`. */
const wordEnd = (value: string, start: number): number =>
  start < value.length && !/[\s;=()"]/.test(value[start] ?? '') ? wordEnd(value, start + 1) : start

/** The next piece at the scanner's place, and where the scanner goes on. */
const step = (value: string, at: number): { readonly piece?: Piece; readonly next: number } => {
  const char = value[at] ?? ''
  if (/\s/.test(char)) return { piece: { kind: 'space' }, next: at + 1 }
  if (char === '(') return { piece: { kind: 'space' }, next: commentEnd(value, at, 0) }
  if (char === ';') return { piece: { kind: 'semicolon' }, next: at + 1 }
  if (char === '=') return { piece: { kind: 'equals' }, next: at + 1 }
  if (char === '"') {
    const quoted = quotedAt(value, at + 1, '')
    return { piece: { kind: 'quoted', text: quoted.text }, next: quoted.end }
  }
  if (char === ')') return { next: at + 1 } // a stray close is dropped
  const end = wordEnd(value, at)
  return { piece: { kind: 'word', text: value.slice(at, end) }, next: end }
}

/** Every piece of the value, comments read as spaces. */
const piecesOf = (value: string): readonly Piece[] => {
  const scan = (state: Scan): Scan => {
    if (state.at >= value.length) return state
    const { piece, next } = step(value, state.at)
    return scan({ at: next, pieces: piece === undefined ? state.pieces : [...state.pieces, piece] })
  }
  return scan({ at: 0, pieces: [] }).pieces
}

/** The pieces between semicolons. */
const segmentsOf = (pieces: readonly Piece[]): readonly (readonly Piece[])[] =>
  pieces.reduce<readonly (readonly Piece[])[]>(
    (segments, piece) =>
      piece.kind === 'semicolon'
        ? [...segments, []]
        : [...segments.slice(0, -1), [...(segments.at(-1) ?? []), piece]],
    [[]]
  )

/** The `name=value` pairs of one segment, spaces around `=` allowed. */
const pairsOf = (segment: readonly Piece[]): readonly (readonly [string, string])[] => {
  const tokens = segment.filter((piece) => piece.kind !== 'space')
  return tokens.flatMap((piece, index) => {
    const value = tokens[index + 2]
    return piece.kind === 'word' &&
      tokens[index + 1]?.kind === 'equals' &&
      value !== undefined &&
      (value.kind === 'word' || value.kind === 'quoted')
      ? [[piece.text, value.text] as const]
      : []
  })
}

/** One result segment, or none when it does not open with `method=result`. */
const resultOf = (segment: readonly Piece[]): AuthenticationResult | undefined => {
  const pairs = pairsOf(segment)
  const first = pairs[0]
  if (first === undefined || first[0].includes('.')) return undefined
  return {
    method: (first[0].split('/')[0] ?? '').toLowerCase(),
    result: first[1].toLowerCase(),
    properties: Object.fromEntries(
      pairs.slice(1).map(([name, value]) => [name.toLowerCase(), value] as const)
    ),
  }
}

/** The longest value read: a header past it is cut, never parsed whole. */
const MAX_VALUE_LENGTH = 8192

/** Parse one header value; its first segment names who wrote it. */
export const parseAuthenticationResults = (value: string): AuthenticationResults => {
  const [head = [], ...rest] = segmentsOf(piecesOf(value.slice(0, MAX_VALUE_LENGTH)))
  const id = head.find((piece) => piece.kind === 'word' || piece.kind === 'quoted')
  return {
    authservId: id === undefined || !('text' in id) ? '' : id.text.toLowerCase(),
    results: rest.flatMap((segment) => {
      const result = resultOf(segment)
      return result === undefined ? [] : [result]
    }),
  }
}
