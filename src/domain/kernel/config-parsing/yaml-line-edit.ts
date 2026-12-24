/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Find and change one place of a block-style YAML document, as LINES.
 *
 * A person's configuration carries comments, ordering and quoting that a parse
 * and a re-serialise would all lose, so a change is made the way a careful
 * person makes it in an editor: find the block, insert or replace the few lines
 * the change needs, and leave every other byte where it was.
 *
 * The reader understands block mappings and block sequences laid out by
 * indentation, and single-line flow collections (`- { id: 1, name: x }`). What
 * it cannot place with certainty (a flow collection over several lines, an
 * anchor, a tab indent) it reports as not found, and the caller refuses rather
 * than guesses. Pure: strings in, strings out.
 */

/** A block mapping: its lines `[start, end)`, its keys at column `indent`. */
export interface YamlBlock {
  readonly start: number
  readonly end: number
  readonly indent: number
  /** The block is an item of a sequence: its first line opens with `- `. */
  readonly item?: true
}

/** The line of one key inside a block, and the block its value spans below it. */
export interface YamlKey {
  readonly line: number
  /** The text after `key:` on its own line, comment included, trimmed. */
  readonly inline: string
  /** The lines below the key holding its value, `[start, end)`; empty when inline. */
  readonly body: YamlBlock
}

/** Whether a line carries content rather than being blank or a comment. */
const isContent = (line: string): boolean => {
  const trimmed = line.trim()
  return trimmed !== '' && !trimmed.startsWith('#')
}

/** How many spaces a line opens with. */
export const indentOf = (line: string): number => line.length - line.trimStart().length

const KEY = /^([A-Za-z_$][\w$-]*)\s*:(?=\s|$)(.*)$/

/** The key a line declares at `indent`, reading through a `- ` item marker on `start`. */
const keyAt = (
  line: string,
  indent: number,
  isBlockStart: boolean
): { readonly key: string; readonly rest: string } | undefined => {
  const marker = indent >= 2 ? line.slice(indent - 2, indent) : ''
  const content =
    indentOf(line) === indent
      ? line.slice(indent)
      : isBlockStart && marker === '- ' && line.slice(0, indent - 2).trim() === ''
        ? line.slice(indent)
        : undefined
  if (content === undefined) return undefined
  const match = KEY.exec(content)
  return match === null ? undefined : { key: match[1] ?? '', rest: (match[2] ?? '').trim() }
}

/** The index after the last content line of `[start, end)`, or `start` when there is none. */
const endOfContent = (lines: readonly string[], start: number, end: number): number => {
  const last = lines.slice(start, end).findLastIndex(isContent)
  return last === -1 ? start : start + last + 1
}

/** The whole document as the root block. */
export const rootBlock = (lines: readonly string[]): YamlBlock => ({
  start: 0,
  end: lines.length,
  indent: 0,
})

/**
 * The value lines below a key: every following line indented deeper, or an
 * item of a sequence written at the key's own column, up to the last content.
 */
const bodyBelow = (lines: readonly string[], block: YamlBlock, keyLine: number): YamlBlock => {
  const start = keyLine + 1
  const stop = lines.slice(start, block.end).findIndex((line) => {
    if (!isContent(line)) return false
    const indent = indentOf(line)
    return indent < block.indent || (indent === block.indent && !line.trimStart().startsWith('-'))
  })
  const end = stop === -1 ? block.end : start + stop
  const firstContent = lines.slice(start, end).find(isContent)
  return {
    start,
    end: endOfContent(lines, start, end),
    indent: firstContent === undefined ? block.indent + 2 : indentOf(firstContent),
  }
}

/** Find `key` among the keys of `block`. */
export const findKey = (
  lines: readonly string[],
  block: YamlBlock,
  key: string
): YamlKey | undefined => {
  const index = lines
    .slice(block.start, block.end)
    .findIndex(
      (line, offset) => keyAt(line, block.indent, offset === 0 && block.item === true)?.key === key
    )
  if (index === -1) return undefined
  const line = block.start + index
  const found = keyAt(lines[line] ?? '', block.indent, index === 0 && block.item === true)
  return { line, inline: found?.rest ?? '', body: bodyBelow(lines, block, line) }
}

/** The items of a block sequence, each as the block mapping it holds. */
export const sequenceItems = (lines: readonly string[], body: YamlBlock): readonly YamlBlock[] => {
  const starts = lines
    .slice(body.start, body.end)
    .flatMap((line, offset) =>
      isContent(line) && indentOf(line) === body.indent && /^-(?:\s|$)/.test(line.trimStart())
        ? [body.start + offset]
        : []
    )
  return starts.map((start, index) => ({
    start,
    end: endOfContent(lines, start, starts[index + 1] ?? body.end),
    indent: body.indent + 2,
    item: true as const,
  }))
}

/** The scalar a key holds inline, comment removed, as YAML reads it. */
export const inlineScalar = (inline: string): unknown => {
  if (inline === '') return undefined
  try {
    return (Bun.YAML.parse(`v: ${inline}`) as { readonly v?: unknown }).v
  } catch {
    return undefined
  }
}

/** A single-line flow mapping item (`- { a: 1 }`): its value, and the text around it. */
export const readFlowItem = (
  line: string
):
  | {
      readonly value: Readonly<Record<string, unknown>>
      readonly prefix: string
      readonly suffix: string
    }
  | undefined => {
  const open = line.indexOf('{')
  const close = line.lastIndexOf('}')
  if (open === -1 || close < open || !/^\s*-\s*$/.test(line.slice(0, open))) return undefined
  try {
    const value = Bun.YAML.parse(line.slice(open, close + 1)) as unknown
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
    return {
      value: value as Readonly<Record<string, unknown>>,
      prefix: line.slice(0, open),
      suffix: line.slice(close + 1),
    }
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const RESERVED = /^(?:true|false|yes|no|on|off|null|y|n|~)$/i

/** A string YAML reads back as the same string without quotes. */
const isPlainSafe = (text: string): boolean =>
  /^[\p{L}/][\p{L}\p{N} _.'/-]*$/u.test(text) && !text.endsWith(' ') && !RESERVED.test(text)

/** One value, on one line, as YAML writes it inside a block or a flow collection. */
export const renderFlowValue = (value: unknown): string => {
  if (typeof value === 'string') return isPlainSafe(value) ? value : JSON.stringify(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return `[${value.map(renderFlowValue).join(', ')}]`
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).filter(([, entry]) => entry !== undefined)
    return `{ ${entries.map(([key, entry]) => `${key}: ${renderFlowValue(entry)}`).join(', ')} }`
  }
  return 'null'
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether an object is small enough to sit on one line: no nested mapping or list of them. */
const isFlat = (value: Readonly<Record<string, unknown>>): boolean =>
  Object.values(value).every(
    (entry) => !isRecord(entry) && (!Array.isArray(entry) || !entry.some(isRecord))
  )

/** The lines of `key: value` at `indent`, block style, each nested level two deeper. */
export const renderBlockEntry = (
  key: string,
  value: unknown,
  indent: number
): readonly string[] => {
  const pad = ' '.repeat(indent)
  if (Array.isArray(value) && value.some(isRecord))
    return [`${pad}${key}:`, ...value.flatMap((item) => renderSequenceItem(item, indent + 2))]
  if (isRecord(value))
    return [
      `${pad}${key}:`,
      ...Object.entries(value).flatMap(([child, entry]) =>
        entry === undefined ? [] : renderBlockEntry(child, entry, indent + 2)
      ),
    ]
  return [`${pad}${key}: ${renderFlowValue(value)}`]
}

/** One item of a block sequence whose `- ` sits at `indent`: one line when flat. */
export const renderSequenceItem = (value: unknown, indent: number): readonly string[] => {
  const pad = ' '.repeat(indent)
  if (!isRecord(value) || isFlat(value)) return [`${pad}- ${renderFlowValue(value)}`]
  const lines = Object.entries(value).flatMap(([key, entry]) =>
    entry === undefined ? [] : renderBlockEntry(key, entry, indent + 2)
  )
  const [first = '', ...rest] = lines
  return [`${pad}- ${first.trimStart()}`, ...rest]
}

/** `lines` with `added` inserted before index `at`. */
export const insertLines = (
  lines: readonly string[],
  at: number,
  added: readonly string[]
): readonly string[] => [...lines.slice(0, at), ...added, ...lines.slice(at)]

/** `lines` with the line at `at` replaced by `replacement`. */
export const replaceLine = (
  lines: readonly string[],
  at: number,
  replacement: string
): readonly string[] => [...lines.slice(0, at), replacement, ...lines.slice(at + 1)]

/**
 * Set `key` to a one-line `value` in `block`: the line is rewritten when the key
 * is there inline (its trailing comment kept), or added after the block's last
 * content line when it is not. `undefined` when the key holds a nested block,
 * which one line cannot replace.
 */
export const setInlineKey = (
  lines: readonly string[],
  block: YamlBlock,
  key: string,
  value: unknown
): readonly string[] | undefined => {
  const found = findKey(lines, block, key)
  const rendered = `${key}: ${renderFlowValue(value)}`
  if (found === undefined)
    return insertLines(lines, endOfContent(lines, block.start, block.end), [
      `${' '.repeat(block.indent)}${rendered}`,
    ])
  if (found.inline === '' || found.body.end > found.body.start) return undefined
  const comment = /\s#.*$/.exec(found.inline)?.[0] ?? ''
  const head = (lines[found.line] ?? '').slice(0, block.indent)
  return replaceLine(lines, found.line, `${head}${rendered}${comment}`)
}

/** The index after the last content line of a block: where an appended line goes. */
export const appendPoint = (lines: readonly string[], block: YamlBlock): number =>
  endOfContent(lines, block.start, block.end)
