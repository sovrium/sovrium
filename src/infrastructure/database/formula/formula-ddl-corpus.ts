/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The formula corpus: every formula the repository holds,
 * with the DDL today's translator emits for it on each engine.
 *
 * Sources: the E2E specs, the templates, the YAML fences of the manual's
 * `*.docs.md` fragments, and the translator's own unit tests. A formula found
 * inside a YAML list of fields (a template table, a manual fence) keeps that
 * list as its context and is frozen as its COLUMN definition on each engine
 * (generated expression, storage, or the plain column a trigger or a view
 * fills) beside its translated expression. A formula found in TypeScript has
 * no context the collector can read without running the file, so it is frozen
 * as its translated expression only.
 *
 * Used by the `Formula DDL Parity` unit test, which recomputes every frozen
 * entry and fails on any byte that moved; the baseline is rewritten only on
 * purpose (`FORMULA_DDL_BASELINE=write`).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { generateColumnDefinition } from '../sql/sql-column-generators'
import { translateFormula } from './formula-translation'
import type { Fields } from '@/domain/models/app/tables/fields'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** One field of a context table, reduced to the keys DDL generation reads. */
export type CorpusField = Readonly<Record<string, unknown>> & { readonly name: string }

/** A formula as found, with the table it sits in when the source gives one. */
export interface FormulaCorpusEntry {
  readonly formula: string
  /** The repository paths it was found in, sorted. */
  readonly sources: readonly string[]
  /** The formula field's name inside {@link fields}, when a context was read. */
  readonly field?: string
  /** Every field of the formula's table, when a context was read. */
  readonly fields?: readonly CorpusField[]
}

/** The DDL one engine emits for an entry: the expression, and the column when a context exists. */
export interface DialectDdl {
  readonly expression: string
  readonly column?: string
}

/** A corpus entry frozen with its DDL on both engines. */
export interface FrozenFormulaEntry extends FormulaCorpusEntry {
  readonly postgres: DialectDdl
  readonly sqlite: DialectDdl
}

const DIALECTS: readonly DatabaseDialect[] = ['postgres', 'sqlite']

/** The field keys that reach DDL generation; labels and prose never do. */
const DDL_KEYS: ReadonlySet<string> = new Set([
  'id',
  'name',
  'type',
  'formula',
  'resultType',
  'relationType',
  'relatedTable',
  'relationshipField',
  'relatedField',
  'lookupField',
  'rollupField',
  'aggregation',
  'precision',
  'includeTime',
  'timeZone',
  'required',
  'default',
  'unique',
  'primaryKey',
  'translatable',
  'format',
])

/** A thrown refusal, frozen as text so a changed sentence is a changed byte. */
const refusalText = (error: unknown): string =>
  `REFUSED: ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}`

const attempt = (compute: () => string): string => {
  try {
    return compute()
  } catch (error) {
    return refusalText(error)
  }
}

/** The DDL today's translator emits for `entry` on `dialect`. */
export const ddlOf = (entry: FormulaCorpusEntry, dialect: DatabaseDialect): DialectDdl => {
  const allFields = entry.fields as readonly Fields[number][] | undefined
  const expression = attempt(() =>
    translateFormula(
      dialect,
      entry.formula,
      allFields as readonly { name: string; type: string }[] | undefined
    )
  )
  const field = allFields?.find((candidate) => candidate.name === entry.field)
  if (allFields === undefined || field === undefined) return { expression }
  return {
    expression,
    column: attempt(() => generateColumnDefinition(field, { dialect, allFields })),
  }
}

/** `entry` frozen with its DDL on both engines. */
export const freezeEntry = (entry: FormulaCorpusEntry): FrozenFormulaEntry => {
  const [postgres, sqlite] = DIALECTS.map((dialect) => ddlOf(entry, dialect))
  return { ...entry, postgres: postgres as DialectDdl, sqlite: sqlite as DialectDdl }
}

// ---------------------------------------------------------------------------
// Collection
// ---------------------------------------------------------------------------

/** A JavaScript string literal: single, double or a template without a hole. */
const LITERAL = String.raw`'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|\x60(?:[^\x60\\$]|\\.)*\x60`

/** `formula: <literal>`, `formula(<id>, <name>, <literal>` and the translator calls. */
const TS_PATTERNS: readonly RegExp[] = [
  new RegExp(String.raw`\bformula\s*:\s*(${LITERAL})`, 'g'),
  new RegExp(String.raw`\bformula\(\s*\d+\s*,\s*(?:${LITERAL})\s*,\s*(${LITERAL})`, 'g'),
  new RegExp(
    String.raw`\btranslate(?:Formula\w*|PortableDates)\(\s*(?:'(?:postgres|sqlite)'\s*,\s*)?(${LITERAL})`,
    'g'
  ),
]

const ESCAPES: Readonly<Record<string, string>> = {
  n: '\n',
  t: '\t',
  r: '\r',
  b: '\b',
  f: '\f',
  v: '\v',
  '0': '\0',
}

/** The text a JavaScript string literal denotes (no evaluation). */
export const unquoteLiteral = (literal: string): string =>
  literal
    .slice(1, -1)
    .replace(
      /\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g,
      (_match, escape: string) => {
        if (escape.startsWith('u{'))
          return String.fromCodePoint(Number.parseInt(escape.slice(2, -1), 16))
        if (escape.length > 1) return String.fromCodePoint(Number.parseInt(escape.slice(1), 16))
        return ESCAPES[escape] ?? escape
      }
    )

/**
 * The formulas a TypeScript source spells as plain literals. A literal opening
 * with `=` is a sheet cell's formula (`{ formula: '=SUM(B2:B4)' }`), which the
 * engine computes in the document and no database ever lowers: it has no DDL.
 */
export const formulasInTypeScript = (source: string): readonly string[] =>
  TS_PATTERNS.flatMap((pattern) =>
    [...source.matchAll(pattern)].map((match) => unquoteLiteral(match[1] ?? "''"))
  ).filter((formula) => formula.trim() !== '' && !formula.startsWith('='))

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isFormulaField = (value: unknown): value is CorpusField & { readonly formula: string } =>
  isRecord(value) &&
  value['type'] === 'formula' &&
  typeof value['formula'] === 'string' &&
  typeof value['name'] === 'string'

const reduceField = (field: Readonly<Record<string, unknown>>): CorpusField =>
  Object.fromEntries(Object.entries(field).filter(([key]) => DDL_KEYS.has(key))) as CorpusField

/**
 * Every formula field in a parsed YAML value, each with the list of fields it
 * sits in (the fields of its table, or the fragment a manual fence shows).
 */
export const formulasInYamlValue = (
  value: unknown
): readonly {
  readonly field: string
  readonly formula: string
  readonly fields: readonly CorpusField[]
}[] => {
  if (Array.isArray(value)) {
    const fields = value.filter(
      (item): item is Readonly<Record<string, unknown>> & { readonly name: string } =>
        isRecord(item) && typeof item['name'] === 'string'
    )
    const here = value.filter(isFormulaField).map((field) => ({
      field: field.name,
      formula: field.formula,
      fields: fields.map(reduceField),
    }))
    return [
      ...here,
      ...value.flatMap((item) => (isFormulaField(item) ? [] : formulasInYamlValue(item))),
    ]
  }
  return isRecord(value) ? Object.values(value).flatMap(formulasInYamlValue) : []
}

const parseYaml = (text: string): unknown => {
  try {
    return Bun.YAML.parse(text)
  } catch {
    return undefined
  }
}

/** The bodies of the fenced code blocks of a markdown text, with their language. */
const fencesOf = (markdown: string): readonly { readonly lang: string; readonly body: string }[] =>
  [...markdown.matchAll(/^```(\w*)[^\n]*\n([\s\S]*?)^```/gm)].map((match) => ({
    lang: (match[1] ?? '').toLowerCase(),
    body: match[2] ?? '',
  }))

type Found = Omit<FormulaCorpusEntry, 'sources'> & { readonly source: string }

const foundInYaml = (source: string, text: string): readonly Found[] =>
  formulasInYamlValue(parseYaml(text)).map((found) => ({ ...found, source }))

const foundInTypeScript = (source: string, text: string): readonly Found[] =>
  formulasInTypeScript(text).map((formula) => ({ formula, source }))

const foundInMarkdown = (source: string, text: string): readonly Found[] =>
  fencesOf(text).flatMap(({ lang, body }) =>
    lang === 'yaml' || lang === 'yml' ? foundInYaml(source, body) : foundInTypeScript(source, body)
  )

/** Where the corpus is read from, relative to the repository root. */
const CORPUS_GLOBS: readonly {
  readonly glob: string
  readonly read: (source: string, text: string) => readonly Found[]
}[] = [
  { glob: 'specs/**/*.spec.ts', read: foundInTypeScript },
  { glob: 'src/infrastructure/database/formula/*.test.ts', read: foundInTypeScript },
  { glob: 'src/templates/**/*.{yaml,yml}', read: foundInYaml },
  { glob: 'src/**/*.docs.md', read: foundInMarkdown },
]

/** The key two finds share when they are the same formula in the same context. */
const keyOf = (found: Omit<FormulaCorpusEntry, 'sources'>): string =>
  JSON.stringify([found.formula, found.field ?? null, found.fields ?? null])

/**
 * Every formula of the repository at `root`, one entry per formula and
 * context, sorted by formula text then context so the baseline is stable.
 */
export const collectFormulaCorpus = (root: string): readonly FormulaCorpusEntry[] => {
  const finds = CORPUS_GLOBS.flatMap(({ glob, read }) =>
    [...new Bun.Glob(glob).scanSync({ cwd: root })]
      .filter((path) => !path.endsWith('formula-ddl-corpus.ts'))
      .flatMap((path) => read(path, readFileSync(join(root, path), 'utf8')))
  )
  const grouped = finds.reduce<ReadonlyMap<string, FormulaCorpusEntry>>((entries, found) => {
    const { source, ...rest } = found
    const key = keyOf(rest)
    const sources = new Set([...(entries.get(key)?.sources ?? []), source])
    return new Map([...entries, [key, { ...rest, sources: [...sources].toSorted() }]])
  }, new Map())
  return [...grouped.entries()]
    .toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([, entry]) => entry)
}

// ---------------------------------------------------------------------------
// Writing the baseline
// ---------------------------------------------------------------------------

/** Raised when a refresh scope names no row the corpus or the baseline holds. */
export class FormulaBaselineRefreshError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FormulaBaselineRefreshError'
  }
}

/**
 * The baseline after a write: the rows it holds whose formula the repository
 * still holds, kept byte for byte; one frozen row for each corpus entry whose
 * formula it lacks; nothing for a formula the repository no longer holds.
 *
 * `refresh` is the one road to change an existing row: path prefixes (a
 * template's directory, `src/templates/<slug>/`) whose rows are re-frozen from
 * the corpus. A row is in scope only when EVERY one of its sources is under a
 * named prefix, so a row another tree shares is never rewritten. A prefix that
 * matches no row on either side is refused, so a misspelt scope is loud.
 */
export const mergeBaseline = (
  existing: readonly FrozenFormulaEntry[],
  corpus: readonly FormulaCorpusEntry[],
  refresh: readonly string[] = [],
  freeze: (entry: FormulaCorpusEntry) => FrozenFormulaEntry = freezeEntry
): readonly FrozenFormulaEntry[] => {
  const inScope = (entry: FormulaCorpusEntry): boolean =>
    refresh.length > 0 &&
    entry.sources.every((source) => refresh.some((prefix) => source.startsWith(prefix)))
  const unmatched = refresh.filter(
    (prefix) =>
      ![...existing, ...corpus].some((entry) =>
        entry.sources.some((source) => source.startsWith(prefix))
      )
  )
  if (unmatched.length > 0) {
    throw new FormulaBaselineRefreshError(
      `FORMULA_DDL_REFRESH names ${unmatched.join(', ')}, which no row's source starts with.`
    )
  }
  const held = new Set(corpus.map((entry) => entry.formula))
  const kept = existing.filter((entry) => held.has(entry.formula) && !inScope(entry))
  const keptFormulas = new Set(kept.map((entry) => entry.formula))
  const added = corpus
    .filter((entry) => inScope(entry) || !keptFormulas.has(entry.formula))
    .map(freeze)
  const keyOfRow = ({ postgres: _p, sqlite: _s, ...found }: FrozenFormulaEntry): string =>
    keyOf(found)
  return [...kept, ...added].toSorted((left, right) => {
    const [a, b] = [keyOfRow(left), keyOfRow(right)]
    return a < b ? -1 : a > b ? 1 : 0
  })
}
