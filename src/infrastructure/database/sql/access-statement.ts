/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether a read-only statement may leave the primary: only when every table it
 * names is a table of the app itself. Everything else stays on the primary.
 *
 * A replica may hold an older state, and the engine's own tables are where
 * access is decided: roles and sessions (`auth`), and in `system` a form's
 * edit and result links, a signer's link and status, a short link's switch, a
 * credential request already used, an approval's approvers. So the rule names
 * what MAY go, not what may not: a table the engine adds later is on the
 * primary without being listed. The rule is set where every statement passes
 * (`replica-pool.ts`).
 *
 * An app table is a name written without a schema, or in the `public` schema,
 * that is not a database catalog (a name beginning `pg_`, or
 * `information_schema`). A statement naming any other schema (`auth`,
 * `system`, `drizzle`, `information_schema`, `pg_catalog`, or one added later)
 * runs on the primary.
 *
 * Read from the statement's text, once, left to right (`statement-tokens.ts`),
 * keeping the parentheses it is inside. Every place a relation is named is
 * judged: after `FROM`, after each comma of a `FROM` list at the list's own
 * depth (whatever came before the comma: an alias, a join condition, a
 * sample), after `JOIN` of every kind, after `TABLE`, with `ONLY` or `LATERAL`
 * before it. A sub-select is judged where it stands, wherever it is (a `FROM`
 * item, a `WITH` body, a branch of `UNION`, the select list, `WHERE`, `ON`).
 * The name of a `WITH` query, used later, is read as a name without a schema:
 * its body was judged where it was written.
 *
 * A function runs whatever its body reads, and a type or a collation is
 * resolved by its name too. So a call leaves the primary only when it is one
 * the engine's own reads make (`engine-read-calls.ts`), written without a
 * schema or quotes; the type of a cast (`::`, `CAST(… AS …)`) and a collation
 * only without a schema or in `public`; and a type that looks a relation, a
 * function or a role up by its name (`regclass`…) never, however written.
 *
 * Fail closed: what the reader cannot name with certainty (a function or a
 * parenthesised join where a table belongs, a name in three parts, a call
 * outside that list, an operator named by `OPERATOR(…)`, a string, quoting or
 * character it does not model, parentheses that do not balance, a second
 * statement) keeps the statement on the primary. A missed replica read costs one primary read; a
 * missed rule would answer from an older state of who may see what.
 *
 * A statement may also carry {@link DECIDES_ACCESS_MARKER}: a read of app
 * tables that decides access (the rows a row rule admits through another
 * table) is then read on the primary, like a role or a grant.
 */

import { sql, type SQL, type SQLWrapper } from 'drizzle-orm'
import { isEngineReadCall } from './engine-read-calls'
import { isPunct, isWord, tokenize, type NameToken, type Token } from './statement-tokens'

/** The comment a statement opens with when it decides access, whatever tables it reads. */
export const DECIDES_ACCESS_MARKER = '/* sovrium:decides-access */'

/** {@link DECIDES_ACCESS_MARKER} as a statement's opening fragment. */
// sql-literal: keyword -- a fixed comment of this module, never a caller's value
const DECIDES_ACCESS_SQL = sql.raw(DECIDES_ACCESS_MARKER)

/** `query`, opened with {@link DECIDES_ACCESS_MARKER} when it decides access: read on the primary. */
export const decidingAccess = <Q extends SQLWrapper>(query: Q, decides = true): Q | SQL =>
  decides ? sql`${DECIDES_ACCESS_SQL} ${query}` : query

/** Schemas whose tables are the engine's or the database's, wherever they are named. */
const isEngineSchema = (name: string): boolean =>
  ['auth', 'system', 'drizzle', 'information_schema'].includes(name) || name.startsWith('pg_')

/** A database catalog, as a table name: `pg_…` or `information_schema`, whatever its case. */
const isCatalogName = (name: string): boolean => {
  const lower = name.toLowerCase()
  return lower.startsWith('pg_') || lower === 'information_schema'
}

/** Words that end a `FROM` list at its own depth (`WINDOW` opens its list of definitions). */
const CLAUSE_WORDS: ReadonlySet<string> = new Set([
  'where',
  'group',
  'having',
  'window',
  'order',
  'limit',
  'offset',
  'fetch',
  'for',
  'union',
  'intersect',
  'except',
  'returning',
])

/** Types whose input is a relation, a function or a role named in a string, however written. */
const NAME_LOOKUP_TYPES: ReadonlySet<string> = new Set([
  'regclass',
  'regproc',
  'regprocedure',
  'regoper',
  'regoperator',
  'regrole',
  'regnamespace',
  'regcollation',
  'regconfig',
  'regdictionary',
])

/** Whether the name starting at `at` (a type, a collation) has no schema, or is in `public`. */
const unqualifiedOrPublic = (tokens: readonly Token[], at: number): boolean => {
  const first = tokens[at]
  if (first?.kind !== 'name' || !isPunct(tokens[at + 1], '.')) return true
  return first.value === 'public' && !isPunct(tokens[at + 3], '.')
}

/**
 * Whether the name at `index`, inside a level opened by `opener`, resolves
 * only what a replica may: never a name-lookup type (quoted, in a schema,
 * after `AS`), a call only to one of the engine's functions
 * ({@link isEngineReadCall}), and the type of a `CAST(… AS …)` or the
 * collation after `COLLATE` without a schema or in `public`.
 */
const resolvesKnownNames = (tokens: readonly Token[], index: number, opener: string): boolean => {
  const token = tokens[index]
  if (token?.kind !== 'name' || NAME_LOOKUP_TYPES.has(token.value)) return false
  if (isPunct(tokens[index + 1], '(') && !isEngineReadCall(tokens, index)) return false
  const namesType = isWord(token, 'collate') || (isWord(token, 'as') && opener === 'cast')
  return !namesType || isPunct(tokens[index - 1], '.') || unqualifiedOrPublic(tokens, index + 1)
}

/** A table name in one or two parts: written without a schema or in `public`, and not a catalog. */
const isAppTableName = (parts: readonly NameToken[]): boolean => {
  const [schema, table] = parts.length === 2 ? parts : [undefined, parts[0]]
  return (
    (schema === undefined || schema.value === 'public') &&
    table !== undefined &&
    !isCatalogName(table.value)
  )
}

/** The parts of the dotted name starting at `at`, whose parts so far are `parts` (three at most). */
const qualifiedName = (
  tokens: readonly Token[],
  at: number,
  parts: readonly NameToken[]
): readonly NameToken[] => {
  const dot = at + parts.length * 2 - 1
  const part = tokens[dot + 1]
  return isPunct(tokens[dot], '.') && part?.kind === 'name' && parts.length <= 2
    ? qualifiedName(tokens, at, [...parts, part])
    : parts
}

/** Whether the `(` at `at` opens a sub-select (`SELECT`, `WITH`, `VALUES`, `TABLE`). */
const opensSubquery = (tokens: readonly Token[], at: number): boolean =>
  isWord(tokens[at + 1], 'select', 'with', 'values', 'table')

/**
 * Judge the relation named at `start` (after `FROM`, `JOIN`, `TABLE` or a
 * comma of a `FROM` list). The index the reading goes on from: past an app
 * table's name, or at the `(` of a sub-select, which is read where it stands.
 * `-1` for anything else: another schema, a catalog, a function, a name in
 * three parts, a parenthesised join, `ROWS FROM`, or nothing at all.
 */
const relationEnd = (tokens: readonly Token[], start: number): number => {
  const at = isWord(tokens[start], 'only', 'lateral') ? start + 1 : start
  const first = tokens[at]
  if (isPunct(first, '(')) return opensSubquery(tokens, at) ? at : -1
  if (first?.kind !== 'name') return -1
  const parts = qualifiedName(tokens, at, [first])
  const next = at + parts.length * 2 - 1
  const isCall = isPunct(tokens[next], '(') || isWord(tokens[next], 'from')
  if (parts.length > 2 || isCall) return -1
  return isAppTableName(parts) ? next : -1
}

/**
 * One level of parentheses (or brackets), kept as a chain to the level around
 * it: the word that opened it, what closes it, and the clause read at its
 * depth. The reading keeps it as it goes, so it never looks back.
 */
interface Frame {
  readonly opener: string
  readonly closer: string
  readonly outer?: Frame
  mode: 'none' | 'from' | 'window'
}

/** The innermost level the reading is in. */
interface Levels {
  innermost: Frame
}

/** Whether the word at `index` is a name, not a keyword: written after a `.` or after `AS`. */
const isNameOnly = (tokens: readonly Token[], index: number): boolean =>
  isPunct(tokens[index - 1], '.') || isWord(tokens[index - 1], 'as')

/** The `FROM` of `IS [NOT] DISTINCT FROM`, which compares and names no table. */
const isDistinctFrom = (tokens: readonly Token[], index: number): boolean =>
  isWord(tokens[index - 1], 'distinct') &&
  (isWord(tokens[index - 2], 'is') ||
    (isWord(tokens[index - 2], 'not') && isWord(tokens[index - 3], 'is')))

/** A `FROM` read at `index`: a list of tables opens, unless it is a comparison's. */
const fromStep = (tokens: readonly Token[], index: number, frame: Frame): number => {
  if (isDistinctFrom(tokens, index)) return index + 1
  if (isWord(tokens[index - 1], 'rows')) return -1
  frame.mode = 'from'
  return relationEnd(tokens, index + 1)
}

/** An unquoted word that is a keyword here, at `index`. */
const wordStep = (tokens: readonly Token[], index: number, frame: Frame, word: string): number => {
  if (word === 'from') return fromStep(tokens, index, frame)
  if (word === 'join') {
    frame.mode = 'from'
    return relationEnd(tokens, index + 1)
  }
  if (word === 'table') return relationEnd(tokens, index + 1)
  if (word === 'into') return -1
  if (CLAUSE_WORDS.has(word)) frame.mode = word === 'window' ? 'window' : 'none'
  return index + 1
}

/** A comma at `index`: in a `FROM` list the next relation is judged, in a `WINDOW` list a definition follows. */
const commaStep = (tokens: readonly Token[], index: number, frame: Frame): number => {
  if (frame.mode === 'from') return relationEnd(tokens, index + 1)
  if (frame.mode !== 'window') return index + 1
  const defines =
    tokens[index + 1]?.kind === 'name' &&
    isWord(tokens[index + 2], 'as') &&
    isPunct(tokens[index + 3], '(')
  return defines ? index + 1 : -1
}

const CLOSERS: Readonly<Record<string, string>> = { '(': ')', '[': ']' }

/** Open a level at the `(` or `[` at `index`, named by the word just before it. */
const open = (tokens: readonly Token[], index: number, levels: Levels, closer: string): number => {
  const before = tokens[index - 1]
  const opener = before?.kind === 'name' && !before.quoted ? before.value : ''
  levels.innermost = { opener, closer, outer: levels.innermost, mode: 'none' }
  return index + 1
}

/** Close the innermost level with `value`, which must be what opened it: `-1` otherwise. */
const close = (index: number, levels: Levels, value: string): number => {
  const { innermost } = levels
  if (innermost.outer === undefined || innermost.closer !== value) return -1
  levels.innermost = innermost.outer
  return index + 1
}

/** Punctuation at `index`: a level opens or closes, a comma separates, a `;` ends the one statement. */
const punctStep = (
  tokens: readonly Token[],
  index: number,
  levels: Levels,
  value: string
): number => {
  const closer = CLOSERS[value]
  if (closer !== undefined) return open(tokens, index, levels, closer)
  if (value === ')' || value === ']') return close(index, levels, value)
  if (value === ';') return index + 1 === tokens.length ? index + 1 : -1
  if (value === ':' && isPunct(tokens[index + 1], ':')) {
    return unqualifiedOrPublic(tokens, index + 2) ? index + 2 : -1
  }
  return value === ',' ? commaStep(tokens, index, levels.innermost) : index + 1
}

/** The index after the token at `index`, read in `levels`; `-1` once the statement leaves the primary. */
const step = (tokens: readonly Token[], index: number, levels: Levels): number => {
  const token = tokens[index]
  if (token?.kind === 'punct') return punctStep(tokens, index, levels, token.value)
  if (token?.kind !== 'name') return index + 1
  if (!resolvesKnownNames(tokens, index, levels.innermost.opener)) return -1
  if (token.quoted || isNameOnly(tokens, index)) return index + 1
  return wordStep(tokens, index, levels.innermost, token.value)
}

/** Whether every relation the tokens name is an app table, read once, left to right. */
const namesOnlyAppTables = (tokens: readonly Token[]): boolean => {
  const levels: Levels = { innermost: { opener: '', closer: '', mode: 'none' } }
  let index = 0
  while (index < tokens.length) {
    index = step(tokens, index, levels)
    if (index === -1) return false
  }
  return levels.innermost.outer === undefined
}

/** Whether a name in two parts anywhere in the statement starts with an engine schema. */
const namesEngineSchema = (tokens: readonly Token[]): boolean =>
  tokens.some(
    (token, index) =>
      token.kind === 'name' && isEngineSchema(token.value) && isPunct(tokens[index + 1], '.')
  )

/**
 * Whether `statement` reads only the app's own tables, and may be answered by
 * a read replica. `false` for any other table, for a statement opening with
 * {@link DECIDES_ACCESS_MARKER}, and for whatever cannot be read with certainty.
 */
export const readsOnlyAppTables = (statement: string): boolean => {
  if (statement.includes(DECIDES_ACCESS_MARKER)) return false
  const tokens = tokenize(statement)
  if (tokens === undefined || namesEngineSchema(tokens)) return false
  return namesOnlyAppTables(tokens)
}
