/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The text half of `sovrium library add`: the fragment bytes, and the ONE line
 * a YAML root gains.
 *
 * Pure string functions, no I/O, so every wiring decision is testable without a
 * filesystem.
 *
 * ─── THE ROOT IS NEVER RE-SERIALISED ────────────────────────────────────────
 *
 * An operator's `app.yaml` carries comments, ordering and quoting that a parse
 * and a stringify would all lose. So the root is edited as TEXT: exactly one
 * `- $ref: ./library/<kind>/<name>.yaml` line is inserted at the end of the
 * target key's block sequence, or the key is appended at the end of the file
 * when it is absent. Every other byte is left where it was.
 *
 * ─── ANY LAYOUT ─────────────────────────────────────────────────────────────
 *
 * Quoted keys, Windows line endings, a root written as one mapping in braces or
 * as JSON are all read (`yaml-open-path.ts`): what stands in brackets on the way
 * to the key is opened first, one entry per line. An import opens the list
 * itself too (`planYamlAppend`); `library add` leaves a list written in brackets
 * as the operator wrote it and prints the line to place (`planYamlWire`). An
 * empty list (`key: []`) holds nothing to lose, so both write below it.
 *
 * ─── WHEN IT DOES NOT GUESS ─────────────────────────────────────────────────
 *
 * A key written twice, a list kept in another file (`$ref`), an anchor or an
 * alias is `unwirable`, with the reason and what to change. So is an edit whose
 * result would not hold everything the file declared.
 */

import { lostEntry } from '@/domain/kernel/config-parsing/lost-entry'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  appendPoint,
  dropEmptyFlow,
  findKey,
  rootBlock,
} from '@/domain/kernel/config-parsing/yaml-line-edit'
import {
  editInAnyLayout,
  placeName,
  readYaml,
  type LayoutProblem,
} from '@/domain/kernel/config-parsing/yaml-open-path'
import { printConstDeclaration } from './ts-literal'

/** The outcome of planning one insertion into a YAML root. */
export type YamlWirePlan =
  | { readonly kind: 'insert'; readonly text: string; readonly line: string }
  | { readonly kind: 'already-wired' }
  | {
      readonly kind: 'unwirable'
      /** What stands in the way, without a final stop: "`tables` is written twice, on lines 2 and 9". */
      readonly reason: string
      /** What to change in the file. */
      readonly fix: string
    }

/** `connection/qonto` → the manual address `library/connection-qonto`. */
export const libraryArticleAddress = (id: string): string => `library/${id.replace('/', '-')}`

/** The provenance line every fragment opens with. */
export const provenanceHeader = (id: string, version: string): string =>
  `sovrium-library: ${id}@${version}`

/** The header lines, one comment each: the provenance, then the parameters when recorded. */
const headerLines = (header: string | readonly string[], marker: string): string =>
  (typeof header === 'string' ? [header] : header).map((line) => `${marker} ${line}\n`).join('')

/**
 * A value that ends a line as one double-quoted scalar whose only escapes are
 * double quotes: the scalar Prettier rewrites in single quotes. The scalar is
 * the line's first double quote onwards, so a scalar holding another escape
 * (a `\\n`) is never cut at an inner quote and left as written.
 */
const DOUBLE_QUOTED_TAIL = /^([^"]*)"((?:[^"\\']|\\")*\\"(?:[^"\\']|\\")*)"$/

/**
 * A YAML fragment: the provenance comments, then the item, block-style, as
 * Prettier writes it at its default options.
 *
 * - The value is copied through JSON first: `Bun.YAML.stringify` writes an
 *   object the item reaches twice as an anchor and an alias, which an operator
 *   reading the file should not meet, and which Prettier moves.
 * - `Bun.YAML.stringify` leaves a trailing space after every key whose value is
 *   a nested block (`props: `); those are trimmed. The trim cannot change
 *   meaning — a trailing space after a colon is never part of a value.
 * - A double-quoted scalar escaping double quotes, and holding no single one,
 *   is written in single quotes, where a double quote needs no escape.
 */
export const renderYamlFragment = (header: string | readonly string[], value: unknown): string => {
  const body = Bun.YAML.stringify(JSON.parse(JSON.stringify(value) ?? 'null'), null, 2)
    .split('\n')
    .map((line) => line.trimEnd())
    .map((line) => {
      const match = DOUBLE_QUOTED_TAIL.exec(line)
      if (match === null) return line
      const [, head = '', body = ''] = match
      return `${head}'${body.replaceAll('\\"', '"')}'`
    })
    .join('\n')
  return `${headerLines(header, '#')}${body.endsWith('\n') ? body : `${body}\n`}`
}

/**
 * A TypeScript fragment: the provenance comments, then a default export, laid
 * out as Prettier writes it at its default options (`ts-literal.ts`).
 */
export const renderTsFragment = (
  header: string | readonly string[],
  binding: string,
  value: unknown
): string =>
  `${headerLines(header, '//')}\n${printConstDeclaration(binding, value)}\n\nexport default ${binding};\n`

/** `hero-home` → `heroHome`: the binding a TypeScript fragment exports. */
export const bindingName = (name: string): string =>
  name.replace(/-([a-z0-9])/g, (_match, next: string) => next.toUpperCase())

/** The line a YAML root gains, at the given indentation. */
export const refLine = (indent: number, refPath: string): string =>
  `${' '.repeat(indent)}- $ref: ${refPath}`

/** What stands in the way of an edit, and what to change in the file, for a person to read. */
export const layoutProblemWords = ({
  kind,
  at,
  lines,
}: LayoutProblem): { readonly reason: string; readonly fix: string } => {
  const place = at === '' ? 'the file' : `\`${at}\``
  if (kind === 'twice') {
    const where = lines.length === 0 ? '' : `, on lines ${lines.join(' and ')}`
    return { reason: `${place} is written twice${where}`, fix: 'Merge the two' }
  }
  if (kind === 'elsewhere')
    return {
      reason: `${place} is kept in another file`,
      fix: `Write ${place} in this file as a list, one entry per line`,
    }
  const where = lines.length === 0 ? '' : `, on line ${lines.join(' and ')},`
  return {
    reason: `${place}${where} is written in a way no entry can be added to`,
    fix: `Write ${place} one entry per line`,
  }
}

/** The item text at a given indentation: one `- $ref:` line, or whole rendered items. */
type ItemAt = (indent: number) => string

/** Append `key:` and its item after everything the file holds, a blank line above it. */
const appendKey = (
  lines: readonly string[],
  key: string,
  { indent, end }: { readonly indent: number; readonly end: number },
  item: string
): readonly string[] => {
  const isLastLineEnded = end === lines.length && lines.at(-1) === ''
  const above = lines.slice(0, isLastLineEnded ? -1 : end)
  const below = lines.slice(end)
  const separator = above.length === 0 || above.at(-1) === '' ? [] : ['']
  const own = [`${' '.repeat(indent)}${key}:`, ...item.split('\n')]
  return [...above, ...separator, ...own, ...(below.length === 0 ? [''] : below)]
}

/** Why the value under `key` takes no entry, when what it holds already says so. */
const heldProblem = (key: string, held: unknown): LayoutProblem | undefined => {
  if (held === undefined || held === null || Array.isArray(held)) return undefined
  return { kind: isRecord(held) && '$ref' in held ? 'elsewhere' : 'unreadable', at: key, lines: [] }
}

const unwirable = (problem: LayoutProblem): YamlWirePlan => ({
  kind: 'unwirable',
  ...layoutProblemWords(problem),
})

/** Plan item text at the end of the list under `key`, a list in brackets opened first or left alone. */
const planAppend = (
  rootText: string,
  key: string,
  item: ItemAt,
  brackets: 'open' | 'keep'
): YamlWirePlan => {
  const doc = readYaml(rootText)
  const problem = heldProblem(key, isRecord(doc) ? doc[key] : undefined)
  if (problem !== undefined) return unwirable(problem)
  let placed = ''
  const edited = editInAnyLayout(
    rootText,
    () => [{ steps: [key], last: brackets }],
    (given) => {
      const root = rootBlock(given)
      const lines = dropEmptyFlow(given, root, key)
      const found = findKey(lines, root, key)
      if (found === undefined) {
        placed = item(root.indent + 2)
        return appendKey(lines, key, root, placed)
      }
      if (found.inline !== '') return undefined
      const { body } = found
      const first = lines.slice(body.start, body.end).find((line) => !/^\s*(?:#|$)/.test(line))
      // `key:` with nothing under it is an empty value: the item goes right below.
      const isEmpty = lines !== given || first === undefined
      if (!isEmpty && !first.trimStart().startsWith('-')) return undefined
      placed = item(isEmpty ? root.indent + 2 : body.indent)
      const at = isEmpty ? found.line + 1 : appendPoint(lines, body)
      return [...lines.slice(0, at), ...placed.split('\n'), ...lines.slice(at)]
    }
  )
  if (!edited.ok)
    return edited.problem === undefined
      ? {
          kind: 'unwirable',
          reason: `\`${key}\` is written in brackets, not one entry per line`,
          fix: `Write \`${key}\` one entry per line`,
        }
      : unwirable(edited.problem)
  const lost = lostEntry(doc, readYaml(edited.text))
  return lost === undefined
    ? { kind: 'insert', text: edited.text, line: placed }
    : {
        kind: 'unwirable',
        reason: `the file would lose \`${placeName(lost)}\``,
        fix: `Write \`${key}\` one entry per line`,
      }
}

/**
 * Plan the insertion of one `- $ref:` line under `key`.
 *
 * @param rootText - The root config's bytes, exactly as read.
 * @param key - `components`, `connections` or `automations`.
 * @param refPath - `./library/<kind>/<name>.yaml`, relative to the root.
 */
export const planYamlWire = (rootText: string, key: string, refPath: string): YamlWirePlan => {
  const doc = readYaml(rootText)
  const held = isRecord(doc) ? doc[key] : undefined
  if (Array.isArray(held) && held.some((one: unknown) => isRecord(one) && one['$ref'] === refPath))
    return { kind: 'already-wired' }
  return planAppend(rootText, key, (indent) => refLine(indent, refPath), 'keep')
}

/**
 * Plan the insertion of item text at the end of the list under `key`, whatever
 * layout it is written in — the general form of {@link planYamlWire}, used by
 * `sovrium import` to add whole entries. `item` renders the text at the
 * sequence's indentation; it may span several lines and hold several items,
 * each line already carrying that indentation.
 */
export const planYamlAppend = (rootText: string, key: string, item: ItemAt): YamlWirePlan =>
  planAppend(rootText, key, item, 'open')
