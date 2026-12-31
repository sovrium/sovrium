/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The three keys of `catalog.yaml` that name templates, for `bun run template:rename` and
 * `bun run template:merge`: `order`, `ready` (the templates that passed the ready-to-use bar)
 * and `bringIn` (the page where a person brings their own data in).
 *
 * A rename gives all three the new name. A merge takes the folded template out of all three:
 * its mark goes to nobody, since the target has yet to pass the bar with what it takes in;
 * its import page goes to a target that names none. Pure; no other line of the file changes.
 */

import { TEMPLATE_CATALOGUE } from '../lib/template-root'

export const asRecord = (value: unknown): Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}

/** What an edited YAML text says now, `undefined` when the edit broke it. */
export const readBack = (text: string): Readonly<Record<string, unknown>> | undefined => {
  try {
    return asRecord(Bun.YAML.parse(text))
  } catch {
    return undefined
  }
}

/**
 * The lines of a YAML block that opens at the margin: `[first, past the last)`. A list may
 * have its dashes at the margin too, so a dash there does not end the block.
 */
export const topLevelBlock = (lines: readonly string[], key: string): readonly [number, number] => {
  const start = lines.findIndex((line) => line.startsWith(`${key}:`))
  if (start < 0) return [0, 0]
  const length = lines
    .slice(start + 1)
    .findIndex((line) => /^[^\s#]/.test(line) && !/^-(?:\s|$)/.test(line))
  return [start, length < 0 ? lines.length : start + 1 + length]
}

/** The first key an edit of `catalog.yaml` did not leave as it must be, as a refusal. */
export const misreadCatalogue = (
  after: Readonly<Record<string, unknown>> | undefined,
  expected: Readonly<Record<string, unknown>>
): string | undefined => {
  const shape = 'is written in a shape this command cannot edit'
  if (after === undefined) return `${TEMPLATE_CATALOGUE} ${shape}`
  const key = Object.keys(expected).find((name) => !Bun.deepEquals(after[name], expected[name]))
  return key === undefined ? undefined : `${TEMPLATE_CATALOGUE}: \`${key}\` ${shape}`
}

/** The keys of `catalog.yaml` that name templates, once `oldSlug` is `jobSlug` in each. */
export const renamedCatalogue = (
  before: string,
  oldSlug: string,
  jobSlug: string
): Readonly<Record<string, unknown>> => {
  const { order, ready, bringIn } = asRecord(Bun.YAML.parse(before))
  const renamed = (slug: unknown): unknown => (slug === oldSlug ? jobSlug : slug)
  const list = (slugs: unknown): unknown => (Array.isArray(slugs) ? slugs.map(renamed) : slugs)
  // A page named after the template takes the new name, as its `path` in the overlay does.
  const page = (path: unknown): string => String(path).split('/').map(renamed).join('/')
  return {
    order: list(order),
    ready: list(ready),
    bringIn:
      bringIn === undefined
        ? undefined
        : Object.fromEntries(
            Object.entries(asRecord(bringIn)).map(([slug, path]) => [renamed(slug), page(path)])
          ),
  }
}

export interface CatalogueFold {
  readonly text: string
  /** What became of the folded template's mark and import page, for the report. */
  readonly notes: readonly string[]
}

type Lines = readonly string[]

const editBlock = (text: string, key: string, edit: (block: Lines) => Lines): string => {
  const lines = text.split('\n')
  const [first, end] = topLevelBlock(lines, key)
  if (first === end) return text
  return [...lines.slice(0, first), ...edit(lines.slice(first, end)), ...lines.slice(end)].join(
    '\n'
  )
}

const withoutRow = (block: Lines, slug: string): Lines =>
  block.filter((line) => !new RegExp(`^\\s*- ['"]?${slug}['"]?\\s*(?:#.*)?$`).test(line))

/** The `ready` block once `left` is what remains of it, on one line or one per row. */
const readyBlock = ([head = '', ...rows]: Lines, folded: string, left: Lines): Lines => {
  const listed = /^ready:[ \t]*\[/.test(head) || left.length === 0
  return [
    listed ? head.replace(/^ready:(?:[ \t]*\[[^\]]*\])?/, `ready: [${left.join(', ')}]`) : head,
    ...withoutRow(rows, folded),
  ]
}

/** `catalog.yaml` once `folded` has joined `target`, or why it cannot be edited. */
export const foldCatalogue = (
  before: string,
  folded: string,
  target: string
): CatalogueFold | { readonly error: string } => {
  const said = asRecord(Bun.YAML.parse(before))
  const slugs = (key: string): Lines => (Array.isArray(said[key]) ? said[key].map(String) : [])
  const pages = asRecord(said['bringIn'])
  const wasReady = slugs('ready').includes(folded)
  const page = pages[folded]
  const own = pages[target]
  const takes = page !== undefined && own === undefined

  const left = slugs('ready').filter((slug) => slug !== folded)
  const row = new RegExp(`^(\\s+)(['"]?)${folded}\\2(?=\\s*:)`)
  const ordered = editBlock(before, 'order', (block) => withoutRow(block, folded))
  const marked = wasReady
    ? editBlock(ordered, 'ready', (block) => readyBlock(block, folded, left))
    : ordered
  const text = editBlock(marked, 'bringIn', (block) =>
    takes
      ? block.map((line) => line.replace(row, (_row, indent: string) => `${indent}${target}`))
      : block.filter((line) => !row.test(line))
  )

  // Read it back, the whole file: a shape the edit does not know must not pass for one.
  const { [folded]: _gone, ...others } = pages
  const error = misreadCatalogue(readBack(text), {
    ...said,
    order: slugs('order').filter((slug) => slug !== folded),
    ...(wasReady ? { ready: left } : {}),
    ...(page === undefined ? {} : { bringIn: takes ? { ...others, [target]: page } : others }),
  })
  if (error !== undefined) return { error }
  return {
    text,
    notes: [
      ...(wasReady
        ? [
            `ready: \`${folded}\` leaves the list, and gives \`${target}\` no mark: it takes its own once it passes the bar.`,
          ]
        : []),
      ...(page === undefined
        ? []
        : takes
          ? [
              `bringIn: \`${target}\` takes ${page}. The build refuses it until \`${target}\` has that page: move it, or name another.`,
            ]
          : [`bringIn: \`${target}\` keeps ${own}; ${page} of \`${folded}\` goes.`]),
    ],
  }
}
