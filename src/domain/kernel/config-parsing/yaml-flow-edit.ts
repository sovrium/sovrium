/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Change one flow collection (`{ … }`, `[ … ]`) where it stands: the value of a
 * key is replaced, a new key or item goes after the last one, and every other
 * character keeps its place. For the small entries a list keeps on one line
 * each; a larger one is opened first (`yaml-open-path.ts`).
 */

import { scanFlow, type FlowCollection, type TextSpan } from './yaml-flow-scan'
import { readFlowItem, readKey, renderFlowValue, renderKey } from './yaml-line-edit'

/** `text` with the stretch `span` replaced. */
const replaced = (text: string, span: TextSpan, by: string): string =>
  `${text.slice(0, span.start)}${by}${text.slice(span.end)}`

/** `text` with `added` written after the last entry of `flow`. */
const appended = (text: string, flow: FlowCollection, added: string): string => {
  const last = flow.entries.at(-1)
  const inside = { start: flow.start + 1, end: flow.end - 1 }
  if (last !== undefined) return replaced(text, { start: last.end, end: last.end }, `, ${added}`)
  return replaced(text, inside, flow.kind === 'mapping' ? ` ${added} ` : added)
}

/** Items written after the last entry of a list over several lines, one line each as its own are. */
const appendedLines = (text: string, flow: FlowCollection, items: readonly string[]): string => {
  const last = flow.entries.at(-1) ?? flow
  const lineStart = text.lastIndexOf('\n', last.start) + 1
  const pad = /^\s*/.exec(text.slice(lineStart, last.start))?.[0] ?? ''
  // What closes the line of the last entry stays there: its comment, or nothing.
  const lineEnd = text.indexOf('\n', last.end)
  const isClosedBelow = lineEnd !== -1 && lineEnd < flow.end
  const beside = isClosedBelow ? text.slice(last.end, lineEnd).replace(/^\s*,/, '') : ''
  const rest = isClosedBelow ? text.slice(lineEnd) : text.slice(flow.end - 1)
  return `${text.slice(0, last.end)},${beside}\n${pad}${items.join(`,\n${pad}`)}${rest}`
}

/** `text` with items appended to the list opening at `start`; `undefined` when none reads there. */
export const appendToFlowList = (
  text: string,
  start: number,
  items: readonly unknown[]
): string | undefined => {
  const flow = scanFlow(text, start)
  if (flow?.kind !== 'sequence') return undefined
  const added = items.map((item) => renderFlowValue(item))
  if (added.length === 0) return text
  const isOverLines =
    flow.entries.length > 0 && text.slice(flow.start, flow.entries.at(-1)?.start).includes('\n')
  return isOverLines ? appendedLines(text, flow, added) : appended(text, flow, added.join(', '))
}

/** The value `key` holds in the mapping opening at `start`, the last one when it is written twice. */
const entryOf = (text: string, flow: FlowCollection, key: string) =>
  flow.entries.findLast(
    (entry) =>
      entry.key !== undefined && readKey(text.slice(entry.key.start, entry.key.end)) === key
  )

/** Where the value of `key` starts in the mapping opening at `start`, when it holds one. */
export const flowValueStart = (text: string, start: number, key: string): number | undefined => {
  const flow = scanFlow(text, start)
  return flow?.kind === 'mapping' ? entryOf(text, flow, key)?.value?.start : undefined
}

/** `line` with one key of the mapping opening at `start` set. */
const withKey = (line: string, start: number, key: string, value: unknown): string => {
  const flow = scanFlow(line, start)
  if (flow?.kind !== 'mapping') return line
  const pair = `${renderKey(key)}: ${renderFlowValue(value)}`
  const held = entryOf(line, flow, key)
  if (held === undefined) return appended(line, flow, pair)
  return held.value === undefined
    ? replaced(line, held, pair)
    : replaced(line, held.value, renderFlowValue(value))
}

/**
 * A one-line item `- { … }` with `entries` set, or `undefined` when the line is
 * not one. A key set to `undefined` is taken out, the item then written anew.
 */
export const setFlowItem = (
  line: string,
  entries: Readonly<Record<string, unknown>>
): string | undefined => {
  const item = readFlowItem(line)
  if (item === undefined) return undefined
  if (Object.values(entries).includes(undefined))
    return `${item.prefix}${renderFlowValue({ ...item.value, ...entries })}${item.suffix}`
  return Object.entries(entries).reduce(
    (current, [key, value]) => withKey(current, item.prefix.length, key, value),
    line
  )
}

/** The space a line opens with, up to `at`. */
const padBefore = (text: string, at: number): string =>
  /^\s*/.exec(text.slice(text.lastIndexOf('\n', at - 1) + 1, at))?.[0] ?? ''

/** Whether the entries of a collection are written over several lines. */
const isOverLines = (text: string, flow: FlowCollection): boolean =>
  text.slice(flow.start, flow.entries.at(-1)?.start ?? flow.start).includes('\n')

/** `added` on a line of its own after the entry `previous`, whose line keeps its comment. */
const insertedBelow = (
  text: string,
  flow: FlowCollection,
  index: number,
  added: string
): string | undefined => {
  const previous = flow.entries[index - 1]
  if (previous === undefined) return undefined
  const following = flow.entries[index]
  const lineEnd = text.indexOf('\n', previous.end)
  if (lineEnd === -1 || lineEnd > (following?.start ?? flow.end)) return undefined
  const beside = text.slice(previous.end, lineEnd).replace(/^\s*,/, '')
  const line = `${padBefore(text, previous.start)}${added}${following === undefined ? '' : ','}`
  return `${text.slice(0, previous.end)},${beside}\n${line}${text.slice(lineEnd)}`
}

/**
 * `text` with `added`, an entry already rendered (`key: value`, or an item),
 * written as the entry `index` of `flow`: on a line of its own where the others are.
 */
export const insertFlowEntry = (
  text: string,
  flow: FlowCollection,
  index: number,
  added: string
): string => {
  const first = flow.entries[0]
  if (first === undefined) return appended(text, flow, added)
  if (index === 0) {
    const after = isOverLines(text, flow) ? `,\n${padBefore(text, first.start)}` : ', '
    return replaced(text, { start: first.start, end: first.start }, `${added}${after}`)
  }
  const below = isOverLines(text, flow) ? insertedBelow(text, flow, index, added) : undefined
  const at = flow.entries[index - 1]?.end ?? first.end
  return below ?? replaced(text, { start: at, end: at }, `, ${added}`)
}

/** `text` without the entry `index` of `flow`, with its line when nothing else stands on it. */
export const removeFlowEntry = (text: string, flow: FlowCollection, index: number): string => {
  const entry = flow.entries[index]
  if (entry === undefined) return text
  const lineStart = text.lastIndexOf('\n', entry.start - 1) + 1
  const lineEnd = text.indexOf('\n', entry.end)
  const isAlone =
    lineStart > flow.start &&
    lineEnd !== -1 &&
    text.slice(lineStart, entry.start).trim() === '' &&
    /^\s*,?\s*(?:#.*)?$/.test(text.slice(entry.end, lineEnd))
  if (isAlone) return replaced(text, { start: lineStart, end: lineEnd + 1 }, '')
  const following = flow.entries[index + 1]
  if (following !== undefined)
    return replaced(text, { start: entry.start, end: following.start }, '')
  return replaced(text, { start: flow.entries[index - 1]?.end ?? entry.start, end: entry.end }, '')
}
