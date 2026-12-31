/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The edits an import makes to the tables an app already has, as the text of
 * the files that hold them: a template keeps each table in a file of its own,
 * reached by `$ref`. Each edit is one of the typed ones `sovrium op` makes, so
 * every other line keeps its place, its style and its comments. A table kept in
 * a `.json` file is written back as JSON. The result is read again before it is
 * kept: a file that would not hold every field it had, and the changes, is refused.
 */

import { relative } from 'node:path'
import { refuse } from '@/cli/commands/app-prelude'
import { layoutProblemWords } from '@/cli/commands/library/wire'
import { arrayOf, isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { sameTree } from '@/domain/kernel/config-parsing/ref-tree-compare'
import { readYaml } from '@/domain/kernel/config-parsing/yaml-open-path'
import {
  appendField,
  appendFieldOptions,
  setFieldValue,
  tableLayoutProblem,
} from '@/domain/models/app/edit-operation-yaml-service'
import { withTableChanges, type TableChange } from '@/domain/models/import/match-changes-service'

/** One edit after the other, stopping at the first the text cannot take. */
const edited = (text: string, change: TableChange): string | undefined => {
  const steps: readonly ((current: string) => string | undefined)[] = [
    ...change.lifted.map(
      ({ field, rule }) =>
        (current: string) =>
          setFieldValue(current, change.table, field, { [rule]: false })
    ),
    ...change.options.map(
      ({ field, options }) =>
        (current: string) =>
          appendFieldOptions(current, change.table, field, options)
    ),
    ...change.fields.map((field) => (current: string) => appendField(current, change.table, field)),
  ]
  return steps.reduce<string | undefined>(
    (current, step) => (current === undefined ? undefined : step(current)),
    text
  )
}

/** What the file reads as once the change is made: the table alone in it, or one of its `tables`. */
const changedDocument = (doc: unknown, change: TableChange): unknown => {
  const tables = isRecord(doc) && doc['tables'] !== undefined ? arrayOf(doc['tables']) : undefined
  if (tables === undefined) {
    const { tables: changed } = withTableChanges({ tables: [doc] }, [
      { ...change, position: 0 },
    ]) as {
      readonly tables: readonly unknown[]
    }
    return changed[0]
  }
  const position = tables.findIndex((one) => isRecord(one) && one['name'] === change.table)
  return withTableChanges(doc, [{ ...change, position }])
}

/** A JSON text in the layout of the one it replaces: its indentation, its line endings, its last line. */
const asJson = (before: string, value: unknown): string => {
  const isOneLine = !before.trim().includes('\n')
  const indent = isOneLine ? undefined : (/\n( +|\t)"/.exec(before)?.[1] ?? '  ')
  const written = `${JSON.stringify(value, undefined, indent)}${before.endsWith('\n') ? '\n' : ''}`
  return before.includes('\r\n') ? written.replaceAll('\n', '\r\n') : written
}

/** The file with the change made, or `undefined` when it cannot be made there whole. */
const changedText = (path: string, text: string, change: TableChange): string | undefined => {
  const next = edited(text, change)
  if (next === undefined) return undefined
  const read = readYaml(next)
  if (!sameTree(read, changedDocument(readYaml(text), change))) return undefined
  return path.endsWith('.json') ? asJson(text, read) : next
}

/** Refuse a table no edit reaches, naming its file, what stands in the way and what to change. */
const refuseTable = (table: string, path: string, text: string): never => {
  const problem = tableLayoutProblem(text, table)
  const words = problem === undefined ? undefined : layoutProblemWords(problem)
  const why = words === undefined ? '' : `: ${words.reason}`
  return refuse(
    `Error: The import cannot add to the table "${table}" where it is written (${relative(process.cwd(), path)})${why}. Nothing was written.\n\n` +
      `  ${words?.fix ?? 'Write its `fields` as a list, one field per item'}, then import again.`
  )
}

/** The files a table may be written in: its own, the one holding the list, the root. */
const placesOf = (
  configPath: string,
  refSources: ReadonlyMap<string, string>,
  position: number
): readonly string[] => [
  ...new Set(
    [refSources.get(`tables[${String(position)}]`), refSources.get('tables'), configPath].filter(
      (path): path is string => path !== undefined
    )
  ),
]

/** The new text of every file the changes touch, by absolute path. */
export const planTableEdits = async (
  configPath: string,
  refSources: ReadonlyMap<string, string>,
  changes: readonly TableChange[]
): Promise<ReadonlyMap<string, string>> =>
  changes.reduce<Promise<ReadonlyMap<string, string>>>(async (before, change) => {
    const files = await before
    const places = placesOf(configPath, refSources, change.position)
    const texts = await Promise.all(
      places.map(async (path) => files.get(path) ?? (await Bun.file(path).text()))
    )
    const found = texts
      .map((text, index) => {
        const path = places[index] ?? configPath
        return { path, text: changedText(path, text, change) }
      })
      .find((one) => one.text !== undefined)
    if (found?.text === undefined) {
      // The file that holds the table says why, when one does; else the first it may be in.
      const at = Math.max(
        texts.findIndex((text) => tableLayoutProblem(text, change.table) !== undefined),
        0
      )
      return refuseTable(change.table, places[at] ?? configPath, texts[at] ?? '')
    }
    return new Map([...files, [found.path, found.text] as const])
  }, Promise.resolve(new Map()))
