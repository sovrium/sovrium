/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `migrate` half of `bun run template:merge`: the folded template's entries, one per tool,
 * after the target's own in its `template.yaml`. Pure.
 *
 * The lines are moved as written, only their indentation changes, so comments, quotes and
 * block text survive. What the edited file says is then read back and compared with what the
 * two files said: a shape this does not know is an error, never a quiet loss.
 */

import { migrateEntries } from '@/cli/commands/init/template-migrate-section'
import { asRecord, topLevelBlock } from './template-catalogue-keys'
import type { TemplateManifest, TemplateMigrate } from '@/cli/commands/init/template-manifest'

/** One `template.yaml`. */
export interface ManifestSource {
  readonly path: string
  readonly text: string
}

/** A line of the joined file, and where it is in the tree today (1-based). */
export interface JoinedLine {
  readonly text: string
  readonly path: string
  readonly line: number
}

export interface JoinedMigrate {
  readonly lines: readonly JoinedLine[]
  /** The tools whose entry came from the folded template. */
  readonly added: readonly string[]
  /** The tools both explain: the target's entry stays. */
  readonly kept: readonly string[]
}

interface Manifest {
  readonly path: string
  readonly says: Readonly<Record<string, unknown>>
  /** Its `migrate` entries, and the tool of each. */
  readonly entries: readonly TemplateMigrate[]
  readonly tools: readonly string[]
  readonly lines: readonly JoinedLine[]
}

/** The entries of a block as list items, whichever form it was written in. */
interface Block {
  /** The lines of the entries in the file: `[first, past the last)`. */
  readonly first: number
  readonly end: number
  /** The column of each item's dash. */
  readonly dash: number
  readonly items: readonly (readonly JoinedLine[])[]
}

const readManifest = ({ path, text }: ManifestSource): Manifest => {
  const says = asRecord(Bun.YAML.parse(text))
  const entries = migrateEntries(says['migrate'] as TemplateManifest['migrate'])
  return {
    path,
    says,
    entries,
    tools: entries.map(({ tool }) => String(tool)),
    lines: text.split('\n').map((line, index) => ({ text: line, path, line: index + 1 })),
  }
}

/** A line moved by some columns; an empty one stays empty. */
const shift = (line: JoinedLine, by: number): JoinedLine => ({
  ...line,
  text:
    line.text.trim() === ''
      ? line.text
      : by >= 0
        ? `${' '.repeat(by)}${line.text}`
        : line.text.replace(new RegExp(`^ {0,${-by}}`), ''),
})

const readBlock = ({ lines }: Manifest): Block | undefined => {
  const [key, past] = topLevelBlock(
    lines.map(({ text }) => text),
    'migrate'
  )
  const first = key + 1
  // A blank line or a comment at the margin after the block belongs to what follows it.
  const last = lines.slice(first, past).findLastIndex(({ text }) => /^(?!#).*\S/.test(text))
  const body = lines.slice(first, first + last + 1)
  const opens = body.findIndex(({ text }) => /^\s*[^\s#]/.test(text))
  const opening = body[opens]
  if (opening === undefined) return undefined
  const end = first + body.length
  const dash = opening.text.search(/\S/)

  if (!/^\s*-(?:\s|$)/.test(opening.text)) {
    const item = body.map((line, index) =>
      index < opens
        ? line
        : index === opens
          ? { ...line, text: `${' '.repeat(dash)}- ${line.text.slice(dash)}` }
          : shift(line, 2)
    )
    return { first, end, dash, items: [item] }
  }
  // A comment written over an item goes with it.
  const isOver = (index: number): boolean =>
    new RegExp(`^ {0,${dash}}#`).test(body[index]?.text ?? '')
  const starts = body.flatMap(({ text }, index) => {
    if (!new RegExp(`^ {${dash}}-(?:\\s|$)`).test(text)) return []
    let start = index
    while (isOver(start - 1)) start -= 1
    return [start]
  })
  return {
    first,
    end,
    dash,
    items: starts.map((start, index) => body.slice(index === 0 ? 0 : start, starts[index + 1])),
  }
}

/** A tool's name as the manifest's own check compares it: case and edge spaces aside. */
const sameName = (tool: string): string => tool.trim().toLowerCase()

/** The lines of a joined file as its text. */
export const joinedText = (lines: readonly JoinedLine[]): string =>
  lines.map(({ text }) => text).join('\n')

const readBack = (text: string): unknown => {
  try {
    return Bun.YAML.parse(text)
  } catch {
    return undefined
  }
}

const unknownShape = ({ path }: Manifest): { readonly error: string } => ({
  error: `${path}: its \`migrate\` is written in a shape this command cannot edit`,
})

/** The target's manifest with the folded one's `migrate` entries after its own, or why not. */
export const joinMigrate = (
  targetSource: ManifestSource,
  foldedSource: ManifestSource
): JoinedMigrate | { readonly error: string } => {
  const target = readManifest(targetSource)
  const folded = readManifest(foldedSource)
  const mine = new Set(target.tools.map(sameName))
  const isNew = (tool: string): boolean => !mine.has(sameName(tool))
  const added = folded.tools.filter(isNew)
  const kept = folded.tools.filter((tool) => !isNew(tool))
  if (added.length === 0) return { lines: target.lines, added, kept }

  const theirs = readBlock(folded)
  if (theirs === undefined || theirs.items.length !== folded.tools.length)
    return unknownShape(folded)
  const own = target.tools.length === 0 ? undefined : readBlock(target)
  if (own === undefined && 'migrate' in target.says) return unknownShape(target)

  // A target that explains no tool yet gets the key, at the end of the file.
  const close = target.lines.findLastIndex(({ text }) => text.trim() !== '') + 1
  const key = { text: 'migrate:', path: folded.path, line: theirs.first }
  const { first, end, dash, items } = own ?? { first: close, end: close, dash: 2, items: [[key]] }
  const lines = [
    ...target.lines.slice(0, first),
    ...items.flat(),
    ...theirs.items
      .filter((_, index) => isNew(folded.tools[index] ?? ''))
      .flat()
      .map((line) => shift(line, dash - theirs.dash)),
    ...target.lines.slice(end),
  ]
  const expected = {
    ...target.says,
    migrate: [
      ...target.entries,
      ...folded.entries.filter((_, index) => isNew(folded.tools[index] ?? '')),
    ],
  }
  return Bun.deepEquals(readBack(joinedText(lines)), expected)
    ? { lines, added, kept }
    : unknownShape(target)
}
