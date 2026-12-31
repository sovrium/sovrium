/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reader of `SQL Read Shape`: what one generated statement reads, and how
 * it joins, from its TOKENS rather than from a regex over its text.
 *
 * A regex over `FROM|JOIN <name>`, which is what the lookup unit test holds,
 * misreads: a `FROM` inside `EXTRACT(… FROM x)` or `TRIM(… FROM x)` is not a
 * read, nor is one inside a string literal or a comment; `base."user"` and
 * `base.user` are the same key, so a textual join identity hides a duplicate.
 * Here:
 *
 * - string literals and comments are dropped before anything is read;
 * - a quoted identifier is unquoted (`"user"` and `user` are one name);
 * - a `FROM` directly inside one of {@link FROM_ARGUMENT_FUNCTIONS} is an
 *   argument, and `IS [NOT] DISTINCT FROM` a comparison: neither is a read;
 * - a relation after `FROM`/`JOIN` is read whatever its depth, so a view read
 *   inside a correlated subquery or a CTE counts like a top-level one;
 * - a join's identity is its relationship, `(<parent alias>, <key column>)`,
 *   from `ON <alias>.id = <parent>.<key>` in either order;
 * - a CTE is the statement's own relation, declared `<name> AS (` or with a
 *   column list, `<name> (<column>, …) AS (` (the day window's list of days),
 *   and a join to one may test any condition (the days a record covers): it is
 *   no relationship of a stored relation, so it carries no key.
 *
 * Shapes the generators do not emit, and that this reader would read wrong,
 * are not guessed at: a schema-qualified relation (`public.x`), a comma join
 * (`FROM a, b`), a relation it cannot name, a `JOIN` of anything but the
 * statement's own CTE whose `ON` is not a key equality, and unbalanced
 * parentheses are each an {@link Oddity}. The check fails on any, so the day a
 * generator starts emitting one, the reader is extended in the same change
 * rather than silently under-reading.
 */

/** Functions whose argument list holds a `FROM` that is not a read. */
const FROM_ARGUMENT_FUNCTIONS: ReadonlySet<string> = new Set([
  'extract',
  'trim',
  'substring',
  'overlay',
  'position',
])

type Token =
  | { readonly kind: 'word'; readonly text: string; readonly quoted: boolean }
  | { readonly kind: 'punct'; readonly text: string }
  | { readonly kind: 'literal' }

/** One relation named after `FROM` or `JOIN`. */
export interface RelationRead {
  readonly name: string
  readonly via: 'from' | 'join'
}

/** A `JOIN` whose `ON` names a relationship: the joined row's id equals `<parent>.<key>`. */
export interface JoinEdge {
  readonly relation: string
  readonly alias: string
  readonly parent: string
  readonly key: string
}

/** A shape this reader does not place, so it refuses to vouch for the statement. */
export interface Oddity {
  readonly kind:
    | 'schema-qualified relation'
    | 'comma join'
    | 'join without a key equality'
    | 'unbalanced parentheses'
    | 'unnamed relation'
  readonly detail: string
}

export interface ScannedSql {
  readonly reads: readonly RelationRead[]
  readonly joins: readonly JoinEdge[]
  /** Names a `WITH` declares: read like relations, but they are the statement's own. */
  readonly ctes: ReadonlySet<string>
  /** CTEs declared with a column list, for the census. */
  readonly cteColumnLists: number
  /** Joins to one of {@link ctes} on a condition other than a key equality, for the census. */
  readonly cteJoins: number
  readonly oddities: readonly Oddity[]
  /** `FROM`s skipped as function arguments or `DISTINCT FROM`, for the census. */
  readonly argumentFroms: number
}

const isWordStart = (char: string): boolean => /[A-Za-z_]/.test(char)
const isWordChar = (char: string): boolean => /[A-Za-z0-9_$]/.test(char)

/** Split `sql` into words, punctuation and literal placeholders; comments dropped. */
const tokenize = (sql: string): readonly Token[] => {
  const tokens: Token[] = []
  let at = 0
  while (at < sql.length) {
    const char = sql[at] ?? ''
    const next = sql[at + 1] ?? ''
    if (/\s/.test(char)) {
      at += 1
    } else if (char === '-' && next === '-') {
      const end = sql.indexOf('\n', at)
      at = end === -1 ? sql.length : end + 1
    } else if (char === '/' && next === '*') {
      const end = sql.indexOf('*/', at + 2)
      at = end === -1 ? sql.length : end + 2
    } else if (char === "'") {
      // A literal; `''` inside it is an escaped quote.
      at += 1
      while (at < sql.length && !(sql[at] === "'" && sql[at + 1] !== "'")) {
        at += sql[at] === "'" ? 2 : 1
      }
      at += 1
      tokens.push({ kind: 'literal' })
    } else if (char === '"') {
      let text = ''
      at += 1
      while (at < sql.length && !(sql[at] === '"' && sql[at + 1] !== '"')) {
        text += sql[at] ?? ''
        at += sql[at] === '"' ? 2 : 1
      }
      at += 1
      tokens.push({ kind: 'word', text, quoted: true })
    } else if (isWordStart(char)) {
      let end = at
      while (end < sql.length && isWordChar(sql[end] ?? '')) end += 1
      tokens.push({ kind: 'word', text: sql.slice(at, end), quoted: false })
      at = end
    } else if (/[0-9]/.test(char)) {
      while (at < sql.length && /[0-9.eE]/.test(sql[at] ?? '')) at += 1
      tokens.push({ kind: 'literal' })
    } else {
      tokens.push({ kind: 'punct', text: char })
      at += 1
    }
  }
  return tokens
}

/** A bare keyword: an unquoted word, compared case-insensitively. */
const keyword = (token: Token | undefined): string | undefined =>
  token?.kind === 'word' && !token.quoted ? token.text.toLowerCase() : undefined

const isPunct = (token: Token | undefined, text: string): boolean =>
  token?.kind === 'punct' && token.text === text

/** A name: a quoted identifier as written, an unquoted one folded to lower case. */
const nameOf = (token: Token | undefined): string | undefined => {
  if (token?.kind !== 'word') return undefined
  return token.quoted ? token.text : token.text.toLowerCase()
}

/** Words that end a relation's alias position, so are never read as the alias. */
const CLAUSE_WORDS: ReadonlySet<string> = new Set([
  'where',
  'on',
  'left',
  'right',
  'inner',
  'outer',
  'full',
  'cross',
  'join',
  'group',
  'order',
  'limit',
  'having',
  'union',
  'window',
  'natural',
  'using',
])

/** `<alias>.<column>` starting at `at`, or undefined. */
const qualifiedAt = (
  tokens: readonly Token[],
  at: number
): { readonly alias: string; readonly column: string } | undefined => {
  const alias = nameOf(tokens[at])
  const column = nameOf(tokens[at + 2])
  return alias !== undefined && isPunct(tokens[at + 1], '.') && column !== undefined
    ? { alias, column }
    : undefined
}

/** The index of the `)` closing the `(` at `open`, or undefined when it is never closed. */
const closingParen = (tokens: readonly Token[], open: number): number | undefined => {
  let depth = 0
  for (let at = open; at < tokens.length; at += 1) {
    if (isPunct(tokens[at], '(')) depth += 1
    if (isPunct(tokens[at], ')')) depth -= 1
    if (depth === 0) return at
  }
  return undefined
}

/** Whether `tokens` is a column list: names separated by commas, at least one. */
const isColumnList = (tokens: readonly Token[]): boolean =>
  tokens.length > 0 &&
  tokens.length % 2 === 1 &&
  tokens.every((token, at) => (at % 2 === 0 ? token.kind === 'word' : isPunct(token, ',')))

/**
 * The names a `WITH` declares, read before the statement so a CTE is placed
 * wherever it is named: `<name> AS (` or `<name> (<column>, …) AS (`, after
 * `WITH` or a comma.
 */
const ctesOf = (
  tokens: readonly Token[]
): { readonly names: ReadonlySet<string>; readonly columnLists: number } => {
  const names = new Set<string>()
  let columnLists = 0
  tokens.forEach((token, index) => {
    const before = tokens[index - 1]
    if (token.kind !== 'word' || !(keyword(before) === 'with' || isPunct(before, ','))) return
    const close = isPunct(tokens[index + 1], '(') ? closingParen(tokens, index + 1) : undefined
    const listed = close !== undefined && isColumnList(tokens.slice(index + 2, close))
    const as = listed ? close + 1 : index + 1
    if (keyword(tokens[as]) !== 'as' || !isPunct(tokens[as + 1], '(')) return
    names.add(nameOf(token) ?? '')
    if (listed) columnLists += 1
  })
  return { names, columnLists }
}

/** Read one statement: every relation it reads, every join's relationship, every oddity. */
export const scanSql = (sql: string): ScannedSql => {
  const tokens = tokenize(sql)
  const reads: RelationRead[] = []
  const joins: JoinEdge[] = []
  const { names: ctes, columnLists: cteColumnLists } = ctesOf(tokens)
  const oddities: Oddity[] = []
  const cteJoins = { count: 0 }
  // The function each open parenthesis belongs to ('' for a bare group).
  const parens: string[] = []
  let argumentFroms = 0

  tokens.forEach((token, index) => {
    if (isPunct(token, '(')) {
      const before = tokens[index - 1]
      parens.push(before?.kind === 'word' && !before.quoted ? before.text.toLowerCase() : '')
      return
    }
    if (isPunct(token, ')')) {
      if (parens.pop() === undefined) {
        oddities.push({ kind: 'unbalanced parentheses', detail: `a ')' at token ${index}` })
      }
      return
    }
    const word = keyword(token)
    if (word !== 'from' && word !== 'join') return
    if (word === 'from') {
      const inArgument = FROM_ARGUMENT_FUNCTIONS.has(parens.at(-1) ?? '')
      const distinctFrom = keyword(tokens[index - 1]) === 'distinct'
      if (inArgument || distinctFrom) {
        argumentFroms += 1
        return
      }
    }
    readRelationAt(tokens, index, word, { reads, joins, oddities, ctes, cteJoins })
  })
  if (parens.length > 0) {
    oddities.push({ kind: 'unbalanced parentheses', detail: `${parens.length} '(' left open` })
  }
  return {
    reads,
    joins,
    ctes,
    cteColumnLists,
    cteJoins: cteJoins.count,
    oddities,
    argumentFroms,
  }
}

interface Sink {
  readonly reads: RelationRead[]
  readonly joins: JoinEdge[]
  readonly oddities: Oddity[]
  readonly ctes: ReadonlySet<string>
  readonly cteJoins: { count: number }
}

/** The relation after the `FROM`/`JOIN` at `index`, its alias, and a join's `ON`. */
const readRelationAt = (
  tokens: readonly Token[],
  index: number,
  via: 'from' | 'join',
  sink: Sink
): void => {
  const target = tokens[index + 1]
  // A derived table: its own `FROM` is read where it stands.
  if (isPunct(target, '(')) return
  const name = nameOf(target)
  if (name === undefined) {
    sink.oddities.push({ kind: 'unnamed relation', detail: `after ${via.toUpperCase()}` })
    return
  }
  // A table-valued function (`json_each(…)`) reads its argument, not a relation.
  if (isPunct(tokens[index + 2], '(')) return
  if (isPunct(tokens[index + 2], '.')) {
    sink.oddities.push({
      kind: 'schema-qualified relation',
      detail: `${name}.${nameOf(tokens[index + 3]) ?? '?'}`,
    })
    return
  }
  sink.reads.push({ name, via })
  const afterName = index + 2
  const hasAs = keyword(tokens[afterName]) === 'as'
  const aliasToken = tokens[hasAs ? afterName + 1 : afterName]
  const aliasWord = keyword(aliasToken)
  const hasAlias =
    aliasToken?.kind === 'word' && (hasAs || !CLAUSE_WORDS.has(aliasWord ?? '')) && aliasToken
  const alias = hasAlias ? (nameOf(aliasToken) ?? name) : name
  const afterAlias = hasAlias ? (hasAs ? afterName + 2 : afterName + 1) : afterName
  if (isPunct(tokens[afterAlias], ',')) {
    sink.oddities.push({ kind: 'comma join', detail: `${name} AS ${alias}, …` })
    return
  }
  if (via !== 'join') return
  if (keyword(tokens[afterAlias]) !== 'on') {
    sink.oddities.push({ kind: 'join without a key equality', detail: `${name} AS ${alias}` })
    return
  }
  const left = qualifiedAt(tokens, afterAlias + 1)
  const right = qualifiedAt(tokens, afterAlias + 5)
  const equals = isPunct(tokens[afterAlias + 4], '=')
  const edge =
    left !== undefined && right !== undefined && equals
      ? left.alias === alias && left.column === 'id'
        ? { parent: right.alias, key: right.column }
        : right.alias === alias && right.column === 'id'
          ? { parent: left.alias, key: left.column }
          : undefined
      : undefined
  if (edge === undefined && sink.ctes.has(name)) {
    // The statement's own relation, joined on the condition it is for.
    sink.cteJoins.count += 1
    return
  }
  if (edge === undefined) {
    sink.oddities.push({ kind: 'join without a key equality', detail: `${name} AS ${alias}` })
    return
  }
  sink.joins.push({ relation: name, alias, ...edge })
}

/** The relationships joined more than once, as `<parent>.<key>`. */
export const duplicateJoins = (joins: readonly JoinEdge[]): readonly string[] => {
  const keys = joins.map((join) => `${join.parent}.${join.key}`)
  return [...new Set(keys.filter((key, index) => keys.indexOf(key) !== index))]
}
