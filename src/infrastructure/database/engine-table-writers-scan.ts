/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the censuses of the engine tables read from the code: every statement
 * that stores something, Drizzle's `insert` and `update` and `INSERT`, `UPDATE`
 * or `MERGE` in SQL, with the table it is on. The table is followed from the
 * statement through the file's constants, its import aliases and what it
 * imports. Used by tests alone; its canaries are in
 * `engine-table-writers-census.test.ts`.
 *
 * Not seen: a statement whose table is only known as it runs, and what the
 * sign-in library writes itself.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getTableConfig } from 'drizzle-orm/pg-core'

const SRC = join(import.meta.dir, '..', '..')

const withoutComments = (source: string): string =>
  source
    .split('\n')
    .filter((line) => !/^\s*(?:\/\/|\/?\*)/.test(line))
    .join('\n')

/** The product's source files without their comments, by path from `src/`. */
export const sources = new Map(
  [...new Bun.Glob('**/*.{ts,tsx}').scanSync({ cwd: SRC })]
    .filter((path) => !/\.(?:test|generated)\.tsx?$/.test(path))
    .toSorted()
    .map((path) => [path, withoutComments(readFileSync(join(SRC, path), 'utf8'))] as const)
)

/** `const name = …`, or `const { name } = …`: what it is made of, up to the next one. */
const definitionsOf = (name: string, source: string): readonly string[] =>
  [
    ...source.matchAll(
      new RegExp(
        String.raw`\bconst (?:${name}\b|\{[^}\n]*\b${name}\b[^}\n]*\})[^=\n]*=\s*([\s\S]{0,160})`,
        'g'
      )
    ),
  ].map(([, made = '']) => made.split(/\n\s*(?:\n|const |export |return )/)[0] ?? '')

/** The file each exported constant is made in, for a table another file imports. */
const madeIn = new Map(
  [...sources.values()].flatMap((source) =>
    [...source.matchAll(/^export const (\w+)/gm)].map(([, name = '']) => [name, source] as const)
  )
)

/** The engine's tables, by the name the code gives them and by their own. */
const loadEngineTables = async (): Promise<ReadonlyMap<string, string>> => {
  const directories = [
    join(import.meta.dir, 'drizzle/schema'),
    join(import.meta.dir, '../auth/better-auth'),
  ]
  const paths = directories.flatMap((directory) =>
    readdirSync(directory)
      .filter((file) => file.endsWith('.ts') && !file.includes('.test.'))
      .map((file) => join(directory, file))
  )
  const modules = await Promise.all(
    paths.map((path) => import(path).catch(() => ({})) as Promise<Record<string, unknown>>)
  )
  return new Map(
    modules
      .flatMap((module) => Object.entries(module))
      .flatMap(([name, value]) => {
        try {
          const table = getTableConfig(value as Parameters<typeof getTableConfig>[0])
          const qualified = `${table.schema ?? 'system'}.${table.name}`
          return [
            [name, qualified],
            [`'${table.name}'`, qualified],
            [qualified, qualified],
          ] as const
        } catch {
          return []
        }
      })
  )
}
export const engineTables = await loadEngineTables()

/** A file that imports the engine's tables, by the names of {@link engineTables}. */
const importsTables = (source: string): boolean =>
  /from '[^']*(?:drizzle\/schema|better-auth\/schema|\/schema-tables|\/audit-log-table)/.test(
    source
  )

/** `formSubmissionsTable` and `authUsersTable` select the table their name says. */
const selected = (word: string): string | undefined => {
  const bare = /^(?:auth(?=[A-Z]))?(\w+)Table$/.exec(word)?.[1]
  return bare === undefined
    ? undefined
    : engineTables.get(bare.charAt(0).toLowerCase() + bare.slice(1))
}

/** How many names a table is followed through: a local constant, an alias, a selector. */
const MAX_HOPS = 4

/** What a word of a file was found to name, so that it is looked for once. */
const followed = new Map<string, readonly string[]>()

/** The engine table a word of `source` names by itself, if any. */
const directlyNamed = (word: string, source: string): readonly string[] => {
  const named = !/^\w+$/.test(word) || importsTables(source) ? engineTables.get(word) : undefined
  return [named ?? selected(word)].filter((name) => name !== undefined)
}

/**
 * The engine tables a word of `source` names, none for a table of the app. It is
 * followed to what it is made of here, to the name it was imported under, then
 * to where another file makes it.
 */
const tablesOfWord = (word: string, source: string, hops: number): readonly string[] => {
  const direct = directlyNamed(word, source)
  if (hops === 0 || !/^\w+$/.test(word)) return direct
  const made = definitionsOf(word, source)
  if (made.length > 0) return made.flatMap((text) => tablesNamed(text, source, hops - 1))
  const alias = new RegExp(String.raw`\b(\w+) as ${word}\b`).exec(source)?.[1]
  if (alias !== undefined) return tablesNamed(alias, source, hops - 1)
  const elsewhere = madeIn.get(word)
  if (direct.length > 0 || elsewhere === undefined || elsewhere === source) return direct
  return definitionsOf(word, elsewhere).flatMap((text) => tablesNamed(text, elsewhere, 0))
}

/** The engine tables an expression of `source` names. */
const tablesNamed = (
  expression: string,
  source: string,
  hops: number = MAX_HOPS
): readonly string[] => {
  const words = new Set(expression.match(/(?:system|auth)\.\w+|'\w+'|[A-Za-z_]\w*/g) ?? [])
  const found = [...words].flatMap((word) => {
    const key = `${hops} ${word} ${Bun.hash(source)}`
    const known = followed.get(key) ?? tablesOfWord(word, source, hops)
    followed.set(key, known)
    return known
  })
  return [...new Set(found)]
}

/** A write: Drizzle's, by the method that follows it, or one in SQL. */
const WRITE =
  /\.(insert|update)\(\s*([\w$.]+(?:\([^()]*\))?)\s*\)\s*\.(?:values|set|select)\b|\b(INSERT|UPDATE|MERGE)(?: OR \w+)?(?: INTO)?\s+("?\$\{[^}]*\}|(?:system|auth)\.\w+)/g

interface Write {
  readonly verb: string
  readonly drizzle: boolean
  readonly target: string
  readonly tables: readonly string[]
}

/** The writes of one file. */
export const writesIn = (source: string): readonly Write[] =>
  [...source.matchAll(WRITE)].map(([, method, table, statement = '', named = '']) => ({
    verb: method ?? statement.toLowerCase(),
    drizzle: method !== undefined,
    target: table ?? named,
    tables: tablesNamed(table ?? named, source),
  }))

/** Every write of the product. */
export const writes = [...sources].flatMap(([file, source]) =>
  writesIn(source).map((write) => ({ file, ...write }))
)

/** file → the verbs of its statements on `table`, in source order. */
export const writersOf = (table: string): Readonly<Record<string, readonly string[]>> => {
  const own = writes.filter(({ tables }) => tables.includes(table))
  return Object.fromEntries(
    own.map(({ file }) => [
      file,
      own.filter((write) => write.file === file).map(({ verb }) => verb),
    ])
  )
}

/** The files that store a new row in the table. */
export const insertersOf = (table: string): readonly string[] =>
  Object.entries(writersOf(table))
    .filter(([, verbs]) => verbs.includes('insert'))
    .map(([file]) => file)
