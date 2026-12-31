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
 * indentation, their keys quoted or not, and single-line flow collections
 * (`- { id: 1, name: x }`). A place written in any other layout is opened first
 * (`yaml-open-path.ts`). What it cannot place with certainty (an anchor, a tab
 * indent) it reports as not found, and the caller refuses rather than guesses.
 * Lines carry no ending. Pure: strings in, strings out.
 */

import { isRecord } from './plain-object'
import { scanFlow } from './yaml-flow-scan'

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
  /** The key as written, quotes included. */
  readonly written: string
  /** The text after `key:` on its own line, trimmed, its comment included; empty for a comment alone. */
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

const KEY =
  /^("[^"\\]*(?:\\.[^"\\]*)*"|'[^']*(?:''[^']*)*'|[\p{L}_$][\p{L}\p{N}_$./-]*)\s*:(?=\s|$)(.*)$/u

/** A quoted text a value opens with. */
const QUOTED = /^(?:"[^"\\]*(?:\\.[^"\\]*)*"|'[^']*(?:''[^']*)*')/

/** A key as YAML reads it: itself, or the text its quotes hold. */
export const readKey = (written: string): string =>
  /^["']/.test(written) ? String(Bun.YAML.parse(written)) : written

/** The key a line declares at `indent`, reading through the `- ` item markers on `start`. */
const keyAt = (
  line: string,
  indent: number,
  isBlockStart: boolean
): Pick<YamlKey, 'written' | 'inline'> | undefined => {
  const isAtIndent =
    indentOf(line) === indent || (isBlockStart && /^\s*(?:-\s+)+$/.test(line.slice(0, indent)))
  const match = isAtIndent ? KEY.exec(line.slice(indent)) : undefined
  if (!match) return undefined
  const inline = (match[2] ?? '').trim()
  return { written: match[1] ?? '', inline: inline.startsWith('#') ? '' : inline }
}

/** A line whose value is a text written on the lines below it (`content: |`, `- >-`). */
const SCALAR_HEADER = /(?:^|:\s+|-\s+)(?:[!&]\S+\s+)*[|>][-+\d]*\s*(?:#.*)?$/

/** The column the lines of the text a line opens are all deeper than, or `undefined` when it opens none. */
const scalarColumn = (line: string): number | undefined => {
  if (!SCALAR_HEADER.test(line)) return undefined
  const lead = /^\s*(?:-\s+)*/.exec(line)?.[0] ?? ''
  return /^[|>!&]/.test(line.slice(lead.length)) ? lead.trimEnd().length - 1 : lead.length
}

/**
 * The index after the last content line of `[start, end)`, or `start` when there
 * is none. Inside a text written on its own lines a `#` opens no comment: that
 * line is content too.
 */
const endOfContent = (lines: readonly string[], start: number, end: number): number =>
  lines.slice(start, end).reduce<{ readonly end: number; readonly text: number | undefined }>(
    (state, line, offset) => {
      if (line.trim() === '') return state
      const isText = state.text !== undefined && indentOf(line) > state.text
      if (isText) return { end: start + offset + 1, text: state.text }
      return isContent(line)
        ? { end: start + offset + 1, text: scalarColumn(line) }
        : { end: state.end, text: undefined }
    },
    { end: start, text: undefined }
  ).end

/** The whole document as the root block, its keys at the column of the first one. */
export const rootBlock = (lines: readonly string[]): YamlBlock => {
  const first = lines.find((line) => isContent(line) && !/^(?:---|%)/.test(line))
  const close = lines.findIndex((line) => /^\.\.\.\s*$/.test(line))
  return {
    start: 0,
    end: close === -1 ? lines.length : close,
    indent: first === undefined ? 0 : indentOf(first),
  }
}

/**
 * The value lines below a key: every following line indented deeper, an item of
 * a sequence written at the key's own column, or the bracket closing one, up to
 * the last content.
 */
const bodyBelow = (lines: readonly string[], block: YamlBlock, keyLine: number): YamlBlock => {
  const start = keyLine + 1
  const stop = lines.slice(start, block.end).findIndex((line) => {
    if (!isContent(line) || /^\s*[}\]]/.test(line)) return false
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

/** Every line declaring `key` among the keys of `block`: more than one when it is written twice. */
export const keyLines = (
  lines: readonly string[],
  block: YamlBlock,
  key: string
): readonly number[] =>
  lines.slice(block.start, block.end).flatMap((line, offset) => {
    const found = keyAt(line, block.indent, offset === 0 && block.item === true)
    return found !== undefined && readKey(found.written) === key ? [block.start + offset] : []
  })

/** Find `key` among the keys of `block`. */
export const findKey = (
  lines: readonly string[],
  block: YamlBlock,
  key: string
): YamlKey | undefined => {
  const [line] = keyLines(lines, block, key)
  if (line === undefined) return undefined
  const isBlockStart = line === block.start && block.item === true
  const found = keyAt(lines[line] ?? '', block.indent, isBlockStart)
  return {
    line,
    written: found?.written ?? key,
    inline: found?.inline ?? '',
    body: bodyBelow(lines, block, line),
  }
}

/**
 * The column the keys of an item start at: after its `- ` marker, or on the
 * line below when the marker stands alone.
 */
const itemIndent = (lines: readonly string[], start: number, end: number): number => {
  const line = lines[start] ?? ''
  const marker = /^\s*-\s+(?=[^\s#])/.exec(line)?.[0]
  if (marker !== undefined) return marker.length
  const below = lines.slice(start + 1, end).find(isContent)
  return below === undefined ? indentOf(line) + 2 : indentOf(below)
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
  return starts.map((start, index) => {
    const end = endOfContent(lines, start, starts[index + 1] ?? body.end)
    return { start, end, indent: itemIndent(lines, start, end), item: true as const }
  })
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
  const prefix = /^\s*-\s*(?=\{)/.exec(line)?.[0]
  const flow = prefix === undefined ? undefined : scanFlow(line, prefix.length)
  if (prefix === undefined || flow === undefined) return undefined
  try {
    const value = Bun.YAML.parse(line.slice(flow.start, flow.end)) as unknown
    return isRecord(value) ? { value, prefix, suffix: line.slice(flow.end) } : undefined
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

/** A key as YAML reads it back, quoted when it would read otherwise. */
export const renderKey = (key: string): string =>
  /^[A-Za-z_$][\w$-]*$/.test(key) ? key : JSON.stringify(key)

/** One value, on one line, as YAML writes it inside a block or a flow collection. */
export const renderFlowValue = (value: unknown): string => {
  if (typeof value === 'string') return isPlainSafe(value) ? value : JSON.stringify(value)
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return `[${value.map(renderFlowValue).join(', ')}]`
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).filter(([, entry]) => entry !== undefined)
    return `{ ${entries.map(([key, entry]) => `${renderKey(key)}: ${renderFlowValue(entry)}`).join(', ')} }`
  }
  return 'null'
}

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
  const pad = `${' '.repeat(indent)}${renderKey(key)}`
  if (Array.isArray(value) && value.some(isRecord))
    return [`${pad}:`, ...value.flatMap((item) => renderSequenceItem(item, indent + 2))]
  // An empty mapping keeps its braces: a key alone on its line reads as nothing.
  if (isRecord(value) && Object.values(value).some((entry) => entry !== undefined))
    return [
      `${pad}:`,
      ...Object.entries(value).flatMap(([child, entry]) =>
        entry === undefined ? [] : renderBlockEntry(child, entry, indent + 2)
      ),
    ]
  return [`${pad}: ${renderFlowValue(value)}`]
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

/** A whole document as YAML writes it: a mapping one key a line, a list one item after another. */
export const renderDocument = (
  value: Readonly<Record<string, unknown>> | readonly unknown[]
): string => {
  const lines = isRecord(value)
    ? Object.entries(value).flatMap(([key, entry]) =>
        entry === undefined ? [] : renderBlockEntry(key, entry, 0)
      )
    : value.flatMap((item) => renderSequenceItem(item, 0))
  // Holding nothing, it keeps its brackets: a blank document reads as nothing at all.
  return `${lines.length === 0 ? renderFlowValue(value) : lines.join('\n')}\n`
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

/** The comment closing a value on its own line, the space before it included; empty without one. */
export const commentAfter = (inline: string): string =>
  // A `#` inside a quoted text opens no comment.
  /\s#.*$/.exec(inline.replace(QUOTED, ''))?.[0] ?? ''

/** The value a key holds in brackets, over one line or several: the line it ends on, and what follows it there. */
export const flowValueAt = (
  lines: readonly string[],
  found: YamlKey,
  block: YamlBlock
): { readonly line: number; readonly rest: string } | undefined => {
  const text = lines.slice(found.line, block.end).join('\n')
  const flow = scanFlow(text, text.indexOf(found.inline, block.indent + found.written.length))
  if (flow === undefined) return undefined
  const line = found.line + text.slice(0, flow.end).split('\n').length - 1
  return { line, rest: text.slice(flow.end).split('\n', 1)[0] ?? '' }
}

/**
 * `lines` with the empty brackets a key holds (`key: []`, `key: {}`) taken off,
 * what follows them on their line kept: entries can then go below the key.
 */
export const dropEmptyFlow = (
  lines: readonly string[],
  block: YamlBlock,
  key: string
): readonly string[] => {
  const found = findKey(lines, block, key)
  const empty = /^(?:\[\s*\]|\{\s*\})(?=\s|$)/.exec(found?.inline ?? '')?.[0]
  if (found === undefined || empty === undefined) return lines
  const head = `${(lines[found.line] ?? '').slice(0, block.indent)}${found.written}:`
  return replaceLine(lines, found.line, `${head}${found.inline.slice(empty.length)}`)
}

/**
 * Set `key` to a one-line `value` in `block`: the value is replaced where it is,
 * a list in brackets over several lines included (its trailing comment kept), or
 * the key is added after the block's last content line when it is not there.
 * `undefined` when the key holds a nested block, which one line cannot replace.
 */
export const setInlineKey = (
  lines: readonly string[],
  block: YamlBlock,
  key: string,
  value: unknown
): readonly string[] | undefined => {
  const found = findKey(lines, block, key)
  if (found === undefined)
    return insertLines(lines, endOfContent(lines, block.start, block.end), [
      `${' '.repeat(block.indent)}${renderKey(key)}: ${renderFlowValue(value)}`,
    ])
  const head = `${(lines[found.line] ?? '').slice(0, block.indent)}${found.written}: ${renderFlowValue(value)}`
  const flow = flowValueAt(lines, found, block)
  if (flow !== undefined)
    return [
      ...lines.slice(0, found.line),
      `${head}${flow.rest.trimEnd()}`,
      ...lines.slice(flow.line + 1),
    ]
  const isBlock = found.body.end > found.body.start || /^[|>]/.test(found.inline)
  if (found.inline === '' || isBlock) return undefined
  return replaceLine(lines, found.line, `${head}${commentAfter(found.inline)}`)
}

/** The index after the last content line of a block: where an appended line goes. */
export const appendPoint = (lines: readonly string[], block: YamlBlock): number =>
  endOfContent(lines, block.start, block.end)
