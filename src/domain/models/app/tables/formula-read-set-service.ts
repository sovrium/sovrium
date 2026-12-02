/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fields a formula field reads, directly or through another formula of
 * its table: what decides who may read it.
 *
 * A formula is read only by a reader who may read every field it reads. The
 * set computed here is deliberately CONSERVATIVE: every name in the formula
 * text that could name a field of the table counts as read, a function name
 * that happens to equal a field name included, and so does a double-quoted
 * name or a name in braces. Only a single-quoted text literal is never a
 * field. When in doubt a field counts as read, so a formula is left out for a
 * reader rather than shown to one who may not read what it is computed from.
 *
 * Names are matched in any letter case, as a formula names its fields.
 */

/** The structural shape of a table this service reads. */
interface FormulaBearingTable {
  readonly fields: readonly {
    readonly name: string
    readonly type?: string
    readonly formula?: unknown
  }[]
}

/** A single-quoted text literal, SQL's doubled quote included: never a field. */
const TEXT_LITERAL = /'(?:[^']|'')*'?/g

/**
 * How SQLite scans a formula: a text literal, a quoted name (double quotes,
 * backticks or square brackets) and a comment, leftmost first.
 */
const SQLITE_TOKENS =
  /'(?:[^']|'')*'?|"((?:[^"]|"")*)"?|`((?:[^`]|``)*)`?|\[([^\]]*)\]?|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g

/**
 * How PostgreSQL scans a formula: an escape string (`E'…'`, where a backslash
 * escapes a quote), a text literal, a dollar-quoted text, a quoted name and a
 * comment, leftmost first.
 */
const POSTGRES_TOKENS =
  /(?<![\w$])[eE]'(?:[^'\\]|\\[\s\S]|'')*'?|'(?:[^']|'')*'?|(?<![\w$])\$([A-Za-z_\u0080-￿][\w\u0080-￿]*)?\$[\s\S]*?(?:\$\1\$|$)|"((?:[^"]|"")*)"?|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g

/** A square-bracketed text SQLite reads as a name, not an array subscript (`[1:2]`). */
const NAME_LIKE = /^\s*[A-Za-z_]/

/** A quoted name written back in double quotes, a quote inside it doubled. */
const asQuotedName = (name: string): string => `"${name.replace(/"/g, '""')}"`

/** One scanner's token, rewritten: a literal as `''`, a comment as a space, a name in double quotes. */
const rewriteToken = (
  token: string,
  quoted: {
    readonly double?: string | undefined
    readonly backtick?: string | undefined
    readonly bracket?: string | undefined
  }
): string => {
  if (quoted.double !== undefined) return asQuotedName(quoted.double.replace(/""/g, '"'))
  if (quoted.backtick !== undefined) return asQuotedName(quoted.backtick.replace(/``/g, '`'))
  if (quoted.bracket !== undefined)
    return NAME_LIKE.test(quoted.bracket) ? asQuotedName(quoted.bracket) : token
  return token.startsWith('-') || token.startsWith('/') ? ' ' : "''"
}

/**
 * The formula text as each engine could read it: every text literal emptied
 * to `''`, every comment a space, every quoted name in double quotes. Three
 * readings, because the engines do not agree on what is text: SQLite's,
 * PostgreSQL's (escape strings and dollar quotes), and the plain one that
 * empties single-quoted text alone. A decision about what a formula reads asks
 * all three and keeps the widest answer, so a name one engine reads as code is
 * never taken for text.
 */
export const formulaTextReadings = (formula: string): readonly string[] => [
  formula.replace(SQLITE_TOKENS, (token, double?: string, backtick?: string, bracket?: string) =>
    rewriteToken(token, { double, backtick, bracket })
  ),
  formula.replace(POSTGRES_TOKENS, (token, _tag?: string, double?: string) =>
    rewriteToken(token, { double })
  ),
  formula.replace(TEXT_LITERAL, "''"),
]

/** How the plain reading delimits quoted text for the character check: single quotes, and double. */
const PLAIN_QUOTED = /'(?:[^']|'')*'?|"(?:[^"]|"")*"?/g

/** A span of the formula as written, start included and end excluded, in UTF-16 units. */
export type QuotedSpan = readonly [start: number, end: number]

/** The spans of `formula` one reading's `scanner` reads as quoted, as `isQuoted` judges each token. */
const quotedSpansOf = (
  formula: string,
  scanner: Readonly<RegExp>,
  isQuoted: (token: string) => boolean
): readonly QuotedSpan[] =>
  [...formula.matchAll(scanner)]
    .filter((match) => isQuoted(match[0]))
    .map((match) => [match.index, match.index + match[0].length] as const)

/**
 * The text each reading of {@link formulaTextReadings} takes as quoted, on the
 * formula as written: text between single quotes and a name between double
 * quotes, as that reading delimits them (an escape string included). A
 * comment, a dollar quote, a backtick and a square bracket are never quoted
 * text here. The plain reading, which delimits single quotes only, takes a
 * double-quoted name as quoted too.
 */
export const formulaQuotedSpans = (formula: string): readonly (readonly QuotedSpan[])[] => [
  quotedSpansOf(formula, SQLITE_TOKENS, (token) => token.startsWith("'") || token.startsWith('"')),
  quotedSpansOf(formula, POSTGRES_TOKENS, (token) => /^(?:[eE]?'|")/.test(token)),
  quotedSpansOf(formula, PLAIN_QUOTED, () => true),
]

/** A bare name, a double-quoted name or a name in braces. */
const NAME_TOKEN = /"((?:[^"]|"")*)"?|\{([^}]*)\}?|([A-Za-z_][A-Za-z0-9_]*)/g

/** Every name the formula text could use for a field, lower-cased, in any of its readings. */
const candidateNames = (formula: string): ReadonlySet<string> =>
  new Set(
    formulaTextReadings(formula).flatMap((reading) =>
      [...reading.matchAll(NAME_TOKEN)].map((match) =>
        (match[1]?.replace(/""/g, '"') ?? match[2] ?? match[3] ?? '').trim().toLowerCase()
      )
    )
  )

/** The formula text of `fieldName` in `table`, or `undefined` when it is no formula. */
const formulaOf = (table: FormulaBearingTable, fieldName: string): string | undefined => {
  const field = table.fields.find((candidate) => candidate.name === fieldName)
  return field?.type === 'formula' && typeof field.formula === 'string' ? field.formula : undefined
}

/** The fields of `table` a formula text names directly, itself excluded, in the table's order. */
export const formulaDirectReads = (
  table: FormulaBearingTable,
  fieldName: string
): readonly string[] => {
  const formula = formulaOf(table, fieldName)
  if (formula === undefined) return []
  const names = candidateNames(formula)
  return table.fields
    .map((field) => field.name)
    .filter((name) => name !== fieldName && names.has(name.toLowerCase()))
}

/**
 * Every formula of `table` with the fields it names directly, as
 * {@link formulaDirectReads} gives them, the table's fields indexed once by
 * their lower-cased name so a wide table is read in time linear in its size.
 */
const directReadsOf = (table: FormulaBearingTable): ReadonlyMap<string, readonly string[]> => {
  const positions: ReadonlyMap<string, readonly number[]> = new Map(
    [
      ...Map.groupBy(
        table.fields.map((field, index) => ({ key: field.name.toLowerCase(), index })),
        (entry) => entry.key
      ),
    ].map(([key, entries]) => [key, entries.map((entry) => entry.index)] as const)
  )
  return new Map(
    table.fields.flatMap((field) => {
      // Its first namesake, as `formulaOf` finds it, from the index: a scan per formula is quadratic
      const first =
        table.fields[
          positions
            .get(field.name.toLowerCase())
            ?.find((index) => table.fields[index]?.name === field.name) ?? -1
        ]
      const formula = first === undefined ? undefined : formulaOf({ fields: [first] }, field.name)
      if (formula === undefined) return []
      const reads = [...candidateNames(formula)]
        .flatMap((name) => positions.get(name) ?? [])
        .toSorted((left, right) => left - right)
        .map((index) => table.fields[index]?.name ?? '')
        .filter((name) => name !== field.name)
      return [[field.name, reads] as const]
    })
  )
}

/* eslint-disable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/no-let, functional/prefer-immutable-types, no-restricted-syntax -- explicit stacks, local to one call: a recursive walk exhausts the call stack on a chain of tens of thousands of formulas, and a fold would copy the set read so far at every step */

/**
 * Every field `root` reaches through `direct`, itself excluded, level by
 * level: the walk a formula on a circle falls back to.
 */
const closureOf = (
  root: string,
  direct: ReadonlyMap<string, readonly string[]>
): ReadonlySet<string> => {
  const seen = new Set<string>()
  let frontier: readonly string[] = direct.get(root) ?? []
  while (frontier.length > 0) {
    const fresh = [...new Set(frontier)].filter((name) => name !== root && !seen.has(name))
    for (const name of fresh) seen.add(name)
    frontier = fresh.flatMap((name) => direct.get(name) ?? [])
  }
  return seen
}

/** One formula the walk has entered, with the next of its reads it follows. */
interface Frame {
  readonly reads: readonly string[]
  readonly name: string
  next: number
}

/**
 * The read set of `root`: the fields it names, then, for each formula among
 * them in turn, that formula's read set, each formula expanded once, so the
 * work grows with the formulas `root` reaches and their references, never
 * with the paths between them. A formula that reaches a circle (refused at
 * load, but a read never trusts that) takes the plain walk of everything it
 * reaches instead.
 */
const readSetOf = (
  root: string,
  direct: ReadonlyMap<string, readonly string[]>
): ReadonlySet<string> => {
  const reads = new Set<string>(direct.get(root) ?? [])
  const expanded = new Set<string>([root])
  const onPath = new Set<string>([root])
  const path: Frame[] = [{ name: root, reads: direct.get(root) ?? [], next: 0 }]
  while (path.length > 0) {
    const frame = path[path.length - 1]!
    if (frame.next >= frame.reads.length) {
      onPath.delete(frame.name)
      path.pop()
      continue
    }
    const read = frame.reads[frame.next]!
    frame.next += 1
    if (!direct.has(read)) continue
    if (onPath.has(read)) return closureOf(root, direct)
    if (expanded.has(read)) continue
    const own = direct.get(read) ?? []
    expanded.add(read)
    onPath.add(read)
    for (const name of own) reads.add(name)
    path.push({ name: read, reads: own, next: 0 })
  }
  return reads
}

/* eslint-enable functional/no-expression-statements, functional/immutable-data, functional/no-loop-statements, functional/no-let, functional/prefer-immutable-types, no-restricted-syntax -- the walks end here */

/** What one table's read sets need: its formulas' direct reads, and the sets asked so far. */
interface TableReadSets {
  readonly direct: ReadonlyMap<string, readonly string[]>
  readonly sets: Map<string, ReadonlySet<string>>
}

/** Per-table memo: a table object is built once per loaded app and never changes. */
const readSetsByTable = new WeakMap<FormulaBearingTable, TableReadSets>()

/**
 * The read set of `fieldName`, computed on first ask and kept for the table:
 * the read predicates ask it for every field of every row.
 */
const readSetFor = (table: FormulaBearingTable, fieldName: string): ReadonlySet<string> => {
  const known = readSetsByTable.get(table) ?? {
    direct: directReadsOf(table),
    sets: new Map<string, ReadonlySet<string>>(),
  }
  // eslint-disable-next-line functional/no-expression-statements -- memoization of a pure function over an immutable input is referentially transparent
  readSetsByTable.set(table, known)
  const cached = known.sets.get(fieldName)
  if (cached !== undefined) return cached
  const computed: ReadonlySet<string> = known.direct.has(fieldName)
    ? readSetOf(fieldName, known.direct)
    : new Set()
  // eslint-disable-next-line functional/no-expression-statements, functional/immutable-data -- memoization of a pure function over an immutable input is referentially transparent
  known.sets.set(fieldName, computed)
  return computed
}

/**
 * Every field of `table` the formula field `fieldName` reads, directly or
 * through another formula, however many formulas deep. Empty for a field that
 * is no formula.
 */
export const formulaReadSet = (
  table: FormulaBearingTable,
  fieldName: string
): ReadonlySet<string> => readSetFor(table, fieldName)

/**
 * The read set of `fieldName` ({@link formulaReadSet}), computed once per
 * table: the read predicates ask it for every field of every row. The one
 * function every decision about what a formula reads asks.
 */
export const formulaInputsOf = (
  table: FormulaBearingTable | undefined,
  fieldName: string
): ReadonlySet<string> => (table === undefined ? new Set() : readSetFor(table, fieldName))
