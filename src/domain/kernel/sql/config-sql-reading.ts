/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reading of a piece of configuration SQL (a view's query, a check, an
 * index condition, a domain's check) before any database sees it, per engine.
 *
 * It is the FIRST line: it gives the sentence, and makes `sovrium validate`,
 * every start and a reload refuse for the same reasons. The guarantee is the
 * database's own parser, through the single-statement executor. So the
 * reading is fail-closed: it refuses every construct on which a reader of the
 * text could disagree with the engine about where quoted text ends, and a
 * piece holding a statement separator outside quoted text.
 *
 * Positions count characters (code points) from 1, in the piece as written.
 */

/** The engine whose reading applies. */
export type SqlEngine = 'postgres' | 'sqlite'

/** What a piece is: a whole SELECT, or a condition written inside a statement. */
export type SqlPieceKind = 'query' | 'condition'

/** What is left open at the end of a piece. */
export type OpenConstruct = 'a string' | 'a quoted name' | 'a dollar-quoted string' | 'a comment'

/** Why a piece is refused, and where. */
export type SqlPieceRefusal =
  | { readonly kind: 'second-statement'; readonly position: number }
  | { readonly kind: 'semicolon'; readonly position: number }
  | { readonly kind: 'carriage-return'; readonly position: number }
  | { readonly kind: 'control'; readonly position: number; readonly code: string }
  | { readonly kind: 'nul'; readonly position: number }
  | { readonly kind: 'non-ascii'; readonly position: number; readonly character: string }
  | { readonly kind: 'dollar'; readonly position: number }
  | { readonly kind: 'parameter'; readonly position: number; readonly marker: string }
  | { readonly kind: 'continued'; readonly position: number }
  | { readonly kind: 'backslash'; readonly position: number }
  | { readonly kind: 'nested-comment'; readonly position: number }
  | { readonly kind: 'open'; readonly what: OpenConstruct }
  | { readonly kind: 'ends-in-comment' }

/** The reading: the statement the engine writes, or the refusal. */
export type SqlPieceReading =
  | { readonly ok: true; readonly statement: string }
  | { readonly ok: false; readonly refusal: SqlPieceRefusal }

type State =
  | { readonly in: 'code' }
  | { readonly in: 'tail' }
  | { readonly in: 'string'; readonly escapes: boolean; readonly opened: number }
  | { readonly in: 'after-string'; readonly lineBreak: boolean }
  | { readonly in: 'name'; readonly close: string }
  | { readonly in: 'dollar'; readonly tag: string }
  | { readonly in: 'line-comment'; readonly from: 'code' | 'tail' }
  | { readonly in: 'block-comment'; readonly from: 'code' | 'tail' }

interface Walk {
  readonly at: number
  readonly state: State
  readonly separator: number | undefined
  readonly refusal: SqlPieceRefusal | undefined
}

interface Context {
  readonly chars: readonly string[]
  readonly engine: SqlEngine
  readonly kind: SqlPieceKind
}

const CODE: State = { in: 'code' }
const SEPARATORS_OUTSIDE = new Set(['\u000B', '\u000C', '\u0085', ' ', ' '])
/** What may stand before a `$` that opens a dollar-quoted string on PostgreSQL. */
const BEFORE_DOLLAR = new Set(Array.from(' \t\n\r(,=<>+-*/%^|&!~[:'))

/** The dollar quote opening at `at` (`$$` or `$tag$`), or `undefined`. */
const dollarTagAt = (chars: readonly string[], at: number): string | undefined => {
  const match = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(chars.slice(at, at + 66).join(''))
  return match?.[0]
}

const refused = (walk: Walk, refusal: SqlPieceRefusal): Walk => ({ ...walk, refusal })
const move = (walk: Walk, state: State, width = 1): Walk => ({
  ...walk,
  at: walk.at + width,
  state,
})

/** A string's opening quote on PostgreSQL: `E'…'` takes backslash escapes. */
const openPostgresString = (context: Context, walk: Walk): Walk => {
  const before = context.chars[walk.at - 1] ?? ''
  const prefixed = /[Ee]/.test(before) && !/[A-Za-z0-9_$]/.test(context.chars[walk.at - 2] ?? '')
  return move(walk, { in: 'string', escapes: prefixed, opened: walk.at })
}

/** A dollar sign in code on PostgreSQL: it opens a dollar-quoted string, or is refused. */
const postgresDollar = (context: Context, walk: Walk): Walk => {
  const tag = dollarTagAt(context.chars, walk.at)
  const before = context.chars[walk.at - 1]
  const placed = before === undefined || BEFORE_DOLLAR.has(before)
  return tag !== undefined && placed
    ? move(walk, { in: 'dollar', tag }, tag.length)
    : refused(walk, { kind: 'dollar', position: walk.at + 1 })
}

/** A comment opening at the current character, or `undefined`. */
const openComment = (context: Context, walk: Walk, tail: boolean): Walk | undefined => {
  const pair = `${context.chars[walk.at] ?? ''}${context.chars[walk.at + 1] ?? ''}`
  const from = tail ? 'tail' : 'code'
  if (pair === '--') return move(walk, { in: 'line-comment', from }, 2)
  return pair === '/*' ? move(walk, { in: 'block-comment', from }, 2) : undefined
}

/** A line or paragraph separator outside quoted text, refused. */
const controlRefusal = (char: string, walk: Walk): Walk | undefined => {
  if (!SEPARATORS_OUTSIDE.has(char)) return undefined
  const code = (char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')
  return refused(walk, { kind: 'control', position: walk.at + 1, code })
}

/** After a query's first separator: only white space and semicolons (comments open above). */
const stepTailChar = (char: string, walk: Walk): Walk =>
  /[\s;]/.test(char)
    ? move(walk, walk.state)
    : refused(walk, { kind: 'second-statement', position: (walk.separator ?? walk.at) + 1 })

/** A quoted string or name opening at the current character, as `engine` quotes, or `undefined`. */
const openQuoted = (context: Context, walk: Walk, char: string): Walk | undefined => {
  if (char === "'") {
    return context.engine === 'postgres'
      ? openPostgresString(context, walk)
      : move(walk, { in: 'string', escapes: false, opened: walk.at })
  }
  if (char === '"') return move(walk, { in: 'name', close: '"' })
  if (context.engine !== 'sqlite') return undefined
  if (char === '`') return move(walk, { in: 'name', close: '`' })
  return char === '[' ? move(walk, { in: 'name', close: ']' }) : undefined
}

/** A dollar sign or a character outside ASCII in code, on PostgreSQL. */
const postgresCodeChar = (context: Context, walk: Walk, char: string): Walk | undefined => {
  if (context.engine !== 'postgres') return undefined
  if (char === '$') return postgresDollar(context, walk)
  return (char.codePointAt(0) ?? 0) > 0x7f
    ? refused(walk, { kind: 'non-ascii', position: walk.at + 1, character: char })
    : undefined
}

/** Whether `char` can be the last character of a name, so a `$` after it continues the name. */
const endsAName = (char: string): boolean =>
  /[A-Za-z0-9_]/.test(char) || (char.codePointAt(0) ?? 0) > 0x7f

/**
 * A parameter in code, on SQLite: `?` with its digits, or `:`, `@` or `$`
 * followed by a name. A `$` inside a name (`a$b`) belongs to the name.
 */
const sqliteParameter = (context: Context, walk: Walk, char: string): Walk | undefined => {
  if (context.engine !== 'sqlite' || !'?:@$'.includes(char)) return undefined
  if (char === '$' && endsAName(context.chars[walk.at - 1] ?? '')) return undefined
  const rest = context.chars.slice(walk.at + 1, walk.at + 130).join('')
  const name = (char === '?' ? /^[0-9]*/ : /^[A-Za-z0-9_]+/).exec(rest)?.[0]
  return name === undefined
    ? undefined
    : refused(walk, { kind: 'parameter', position: walk.at + 1, marker: `${char}${name}` })
}

/** A statement separator in code: refused in a condition, the start of a query's tail. */
const separatorAt = (context: Context, walk: Walk): Walk =>
  context.kind === 'condition'
    ? refused(walk, { kind: 'semicolon', position: walk.at + 1 })
    : { ...move(walk, { in: 'tail' }), separator: walk.at }

/** One character in code (or after a query's first separator, in the tail). */
const stepCode = (context: Context, walk: Walk, tail: boolean): Walk => {
  const char = context.chars[walk.at] ?? ''
  const early = openComment(context, walk, tail) ?? controlRefusal(char, walk)
  if (early !== undefined) return early
  if (tail) return stepTailChar(char, walk)
  if (char === ';') return separatorAt(context, walk)
  return (
    openQuoted(context, walk, char) ??
    postgresCodeChar(context, walk, char) ??
    sqliteParameter(context, walk, char) ??
    move(walk, walk.state)
  )
}

/** A string's closing quote: a backslash just before it is refused on PostgreSQL (plain strings). */
const closeString = (
  context: Context,
  walk: Walk,
  state: Extract<State, { in: 'string' }>
): Walk => {
  if (context.engine !== 'postgres') return move(walk, CODE)
  return !state.escapes && context.chars[walk.at - 1] === '\\'
    ? refused(walk, { kind: 'backslash', position: walk.at })
    : move(walk, { in: 'after-string', lineBreak: false })
}

/** One character inside a `'…'` string. */
const stepString = (
  context: Context,
  walk: Walk,
  state: Extract<State, { in: 'string' }>
): Walk => {
  const char = context.chars[walk.at] ?? ''
  if (state.escapes && char === '\\') return move(walk, state, 2)
  if (char !== "'") return move(walk, state)
  return context.chars[walk.at + 1] === "'"
    ? move(walk, state, 2)
    : closeString(context, walk, state)
}

/** After a string's closing quote on PostgreSQL: a `'` after a line break continues the string. */
const stepAfterString = (
  context: Context,
  walk: Walk,
  state: Extract<State, { in: 'after-string' }>
): Walk => {
  const char = context.chars[walk.at] ?? ''
  if (char === '\n' || char === '\r') return move(walk, { in: 'after-string', lineBreak: true })
  if (char === ' ' || char === '\t') return move(walk, state)
  if (char === "'" && state.lineBreak) {
    return refused(walk, { kind: 'continued', position: walk.at + 1 })
  }
  return stepCode(context, { ...walk, state: CODE }, false)
}

/** One character inside a quoted name. */
const stepName = (context: Context, walk: Walk, close: string): Walk => {
  const char = context.chars[walk.at] ?? ''
  if (char !== close) return move(walk, walk.state)
  if (close !== ']' && context.chars[walk.at + 1] === close) return move(walk, walk.state, 2)
  return move(walk, CODE)
}

/** One character inside a `--` comment: it ends at a line feed (or, on PostgreSQL, a carriage return). */
const stepLineComment = (
  context: Context,
  walk: Walk,
  state: Extract<State, { in: 'line-comment' }>
): Walk => {
  const char = context.chars[walk.at] ?? ''
  const ends = char === '\n' || (context.engine === 'postgres' && char === '\r')
  return ends ? move(walk, state.from === 'tail' ? { in: 'tail' } : CODE) : move(walk, state)
}

/** One character inside a block comment; PostgreSQL nests them, so an inner one is refused. */
const stepBlockComment = (
  context: Context,
  walk: Walk,
  state: Extract<State, { in: 'block-comment' }>
): Walk => {
  const pair = `${context.chars[walk.at] ?? ''}${context.chars[walk.at + 1] ?? ''}`
  if (pair === '*/') return move(walk, state.from === 'tail' ? { in: 'tail' } : CODE, 2)
  return context.engine === 'postgres' && pair === '/*'
    ? refused(walk, { kind: 'nested-comment', position: walk.at + 1 })
    : move(walk, state)
}

const step = (context: Context, walk: Walk): Walk => {
  const { state } = walk
  switch (state.in) {
    case 'code':
      return stepCode(context, walk, false)
    case 'tail':
      return stepCode(context, walk, true)
    case 'string':
      return stepString(context, walk, state)
    case 'after-string':
      return stepAfterString(context, walk, state)
    case 'name':
      return stepName(context, walk, state.close)
    case 'dollar':
      return context.chars.slice(walk.at, walk.at + state.tag.length).join('') === state.tag
        ? move(walk, CODE, state.tag.length)
        : move(walk, state)
    case 'line-comment':
      return stepLineComment(context, walk, state)
    case 'block-comment':
      return stepBlockComment(context, walk, state)
  }
}

/** A refusal anywhere in the text, inside quoted text too: a NUL, a lone carriage return. */
const anywhereRefusal = (chars: readonly string[]): SqlPieceRefusal | undefined => {
  const nul = chars.indexOf('\u0000')
  if (nul >= 0) return { kind: 'nul', position: nul + 1 }
  const lone = chars.findIndex((char, index) => char === '\r' && chars[index + 1] !== '\n')
  return lone >= 0 ? { kind: 'carriage-return', position: lone + 1 } : undefined
}

/** What each quoted construct is called when the end of a piece leaves it open. */
const LEFT_OPEN: Readonly<Partial<Record<State['in'], OpenConstruct>>> = {
  string: 'a string',
  name: 'a quoted name',
  dollar: 'a dollar-quoted string',
  'block-comment': 'a comment',
}

/** What the end of the reading leaves open, or a condition ending in a `--` comment. */
const endRefusal = (context: Context, state: State): SqlPieceRefusal | undefined => {
  const open = LEFT_OPEN[state.in]
  if (open !== undefined) return { kind: 'open', what: open }
  return state.in === 'line-comment' && state.from === 'code' && context.kind === 'condition'
    ? { kind: 'ends-in-comment' }
    : undefined
}

/** The reading folded over every character, stopping at the first refusal. */
const walkPiece = (context: Context): Walk =>
  context.chars.reduce<Walk>(
    (walk, _char, index) =>
      walk.refusal !== undefined || index < walk.at ? walk : step(context, walk),
    { at: 0, state: CODE, separator: undefined, refusal: undefined }
  )

/**
 * Read a piece of configuration SQL as `engine` does. A query may end with
 * semicolons, white space and comments after its first separator: the
 * statement is the text up to that separator, the rest dropped.
 */
export const readConfigSql = (
  text: string,
  engine: SqlEngine,
  kind: SqlPieceKind
): SqlPieceReading => {
  const chars = Array.from(text)
  const context: Context = { chars, engine, kind }
  const end = walkPiece(context)
  const refusal = anywhereRefusal(chars) ?? end.refusal ?? endRefusal(context, end.state)
  if (refusal !== undefined) return { ok: false, refusal }
  return {
    ok: true,
    statement: chars
      .slice(0, end.separator ?? chars.length)
      .join('')
      .trimEnd(),
  }
}

type ClauseOf = {
  readonly [K in SqlPieceRefusal['kind']]: (
    refusal: Extract<SqlPieceRefusal, { kind: K }>
  ) => string
}

/** The clause of each refusal, as the sentence after its object says it (each ends with `instead.`). */
const CLAUSES: ClauseOf = {
  'second-statement': ({ position }) =>
    `holds a second statement after the semicolon at position ${position}: a view's query is one SELECT, which may end with semicolons and comments, so remove what follows the first statement instead.`,
  semicolon: ({ position }) =>
    `holds a semicolon at position ${position} outside quoted text: a condition is one expression, so remove the semicolon and what follows it instead.`,
  'carriage-return': ({ position }) =>
    `holds a carriage return at position ${position} that no line feed follows: end each line with a line feed, or with a carriage return and a line feed, instead.`,
  control: ({ position, code }) =>
    `holds the character U+${code} at position ${position} outside quoted text: use a space or a line feed instead.`,
  nul: ({ position }) => `holds a NUL character at position ${position}: remove it instead.`,
  'non-ascii': ({ position, character }) =>
    `holds the character "${character}" at position ${position} outside quoted text: on PostgreSQL write a name holding it between double quotes instead.`,
  dollar: ({ position }) =>
    `holds a dollar sign at position ${position} that does not open a dollar-quoted string: put a space before $$ or $tag$, or write the text between single quotes instead.`,
  parameter: ({ position, marker }) =>
    `holds the parameter "${marker}" at position ${position}: a piece of configuration SQL takes no parameters, so write the value itself instead.`,
  continued: ({ position }) =>
    `continues a string on the next line at position ${position}: write the string on one line instead.`,
  backslash: ({ position }) =>
    `holds a backslash before the closing quote of a string at position ${position}: write that string as E'…' with the backslash doubled instead.`,
  'nested-comment': ({ position }) =>
    `opens a comment inside a comment at position ${position}: close the first comment before opening another instead.`,
  open: ({ what }) => `leaves ${what} open at its end: close it instead.`,
  'ends-in-comment': () =>
    'ends inside a -- comment: end the comment with a line break, or remove it, instead.',
}

/** The clause of a refusal, as the sentence after its object says it. */
export const configSqlClause = (refusal: SqlPieceRefusal): string =>
  (CLAUSES[refusal.kind] as (refusal: SqlPieceRefusal) => string)(refusal)
