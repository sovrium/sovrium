/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Bring a YAML text from the document it reads as to another one, touching
 * only the lines that say something else.
 *
 * The two documents are compared, never the texts: each difference becomes one
 * small edit (a value set, an entry added, inserted or taken out) made where
 * that place is written, on its own line or inside its brackets. Comments, the
 * order of the keys, the quotes and the layout of everything else keep their
 * bytes, and an entry added to a list takes the shape of the ones beside it.
 *
 * The edited text is read back and must be the document asked for: a place
 * written in a way no line reads as with certainty (an anchor used elsewhere, a
 * key written twice) gives no text at all, never a guess. Pure.
 */

import { isRecord } from './plain-object'
import { sameTree, type Pointer, type PointerStep } from './ref-tree-compare'
import { editsBetween, type TreeEdit } from './ref-tree-edits'
import { includeOf } from './ref-write-back'
import { insertFlowEntry, removeFlowEntry } from './yaml-flow-edit'
import { scanFlow, type FlowCollection, type FlowEntry } from './yaml-flow-scan'
import {
  appendPoint,
  commentAfter,
  findKey,
  flowValueAt,
  indentOf,
  insertLines,
  keyLines,
  readFlowItem,
  readKey,
  renderBlockEntry,
  renderFlowValue,
  renderKey,
  renderSequenceItem,
  rootBlock,
  sequenceItems,
  type YamlBlock,
  type YamlKey,
} from './yaml-line-edit'
import { editInAnyLayout, flowOfBlock, readYaml, type FlowPlace } from './yaml-open-path'

type Lines = readonly string[]

// ---------------------------------------------------------------------------
// Where it is written
// ---------------------------------------------------------------------------

/** Where a list or a mapping is written: on lines of its own, or in brackets from an offset. */
type Place =
  | { readonly kind: 'block'; readonly block: YamlBlock }
  | { readonly kind: 'flow'; readonly start: number }

const isFlowStart = (text: string): boolean => /^[{[]/.test(text)

const offsetOf = (lines: Lines, line: number, column: number): number =>
  lines.slice(0, line).reduce((sum, each) => sum + each.length + 1, 0) + column

const placeOfBlock = (lines: Lines, block: YamlBlock): Place => {
  const flow: FlowPlace | undefined = flowOfBlock(lines, block)
  return flow === undefined
    ? { kind: 'block', block }
    : { kind: 'flow', start: offsetOf(lines, flow.line, flow.column) }
}

/** The one line of `block` declaring `key`; nothing when it is written twice. */
const onlyKey = (lines: Lines, block: YamlBlock, key: string): YamlKey | undefined =>
  keyLines(lines, block, key).length === 1 ? findKey(lines, block, key) : undefined

const underKey = (lines: Lines, block: YamlBlock, key: string): Place | undefined => {
  const found = onlyKey(lines, block, key)
  if (found === undefined) return undefined
  if (found.inline === '')
    return found.body.end > found.body.start ? placeOfBlock(lines, found.body) : undefined
  if (!isFlowStart(found.inline)) return undefined
  const after = block.indent + found.written.length
  const column = (lines[found.line] ?? '').indexOf(found.inline, after)
  return { kind: 'flow', start: offsetOf(lines, found.line, column) }
}

/** The entry of a collection in brackets at `step`, and its index. */
const flowEntryAt = (
  text: string,
  flow: FlowCollection,
  step: PointerStep
): { readonly entry: FlowEntry; readonly index: number } | undefined => {
  const index =
    typeof step === 'number'
      ? step
      : flow.entries.findIndex(
          ({ key }) => key !== undefined && readKey(text.slice(key.start, key.end)) === step
        )
  const entry = flow.entries[index]
  return entry === undefined ? undefined : { entry, index }
}

const under = (lines: Lines, place: Place, step: PointerStep): Place | undefined => {
  if (place.kind === 'block') {
    if (typeof step === 'string') return underKey(lines, place.block, step)
    const item = sequenceItems(lines, place.block)[step]
    return item === undefined ? undefined : placeOfBlock(lines, item)
  }
  const text = lines.join('\n')
  const flow = scanFlow(text, place.start)
  const start = flow === undefined ? undefined : flowEntryAt(text, flow, step)?.entry.value?.start
  return start !== undefined && isFlowStart(text.slice(start, start + 1))
    ? { kind: 'flow', start }
    : undefined
}

const placeAt = (lines: Lines, at: Pointer): Place | undefined =>
  at.reduce<Place | undefined>(
    (place, step) => (place === undefined ? undefined : under(lines, place, step)),
    placeOfBlock(lines, rootBlock(lines))
  )

// ---------------------------------------------------------------------------
// On lines of its own
// ---------------------------------------------------------------------------

/** `lines` with `[start, end)` replaced. */
const spliced = (lines: Lines, start: number, end: number, by: Lines): Lines => [
  ...lines.slice(0, start),
  ...by,
  ...lines.slice(end),
]

/** What stands after a value on its last line, and the line after it. */
const endOfValue = (
  lines: Lines,
  block: YamlBlock,
  found: YamlKey
): { readonly end: number; readonly tail: string } => {
  const flow = isFlowStart(found.inline) ? flowValueAt(lines, found, block) : undefined
  if (flow !== undefined) return { end: flow.line + 1, tail: flow.rest.trimEnd() }
  const end = Math.max(found.line + 1, found.body.end)
  const written = (lines[found.line] ?? '').slice(block.indent + found.written.length)
  if (found.inline === '') return { end, tail: /\s#.*$/.exec(written)?.[0] ?? '' }
  return { end, tail: end === found.line + 1 ? commentAfter(found.inline) : '' }
}

/** A text over several lines written as one, when it stood so and can again. */
const renderLongText = (value: unknown, found: YamlKey): Lines | undefined => {
  if (typeof value !== 'string' || !/^[|>]/.test(found.inline)) return undefined
  const isClosed = value.endsWith('\n')
  const said = (isClosed ? value.slice(0, -1) : value).split('\n')
  if (said.length < 2 || /^\s|^$/.test(said[0] ?? '') || said.at(-1) === '') return undefined
  const pad = ' '.repeat(found.body.indent)
  return [isClosed ? ' |' : ' |-', ...said.map((line) => (line === '' ? '' : `${pad}${line}`))]
}

const isCollection = (value: unknown): boolean => isRecord(value) || Array.isArray(value)

/** An include as a person writes it: its path without quotes when YAML reads it so. */
const includeText = (file: string): string =>
  /^\.{1,2}\/[\p{L}\p{N} _.'/-]*[^ ]$/u.test(file)
    ? `$ref: ${file}`
    : `$ref: ${JSON.stringify(file)}`

const holdsIncludes = (value: unknown): value is readonly unknown[] =>
  Array.isArray(value) && value.some((item) => includeOf(item) !== undefined)

/** The lines of `key: value` at `indent`: each include it holds on a line of its own. */
const entryLines = (key: string, value: unknown, indent: number): Lines => {
  const file = includeOf(value)
  if (file !== undefined)
    return [
      `${' '.repeat(indent)}${renderKey(key)}:`,
      `${' '.repeat(indent + 2)}${includeText(file)}`,
    ]
  if (holdsIncludes(value))
    return [
      `${' '.repeat(indent)}${renderKey(key)}:`,
      ...value.flatMap((item) => itemLines(item, indent + 2, false)),
    ]
  return renderBlockEntry(key, value, indent)
}

const setKey = (lines: Lines, block: YamlBlock, key: string, value: unknown): Lines | undefined => {
  const found = onlyKey(lines, block, key)
  if (found === undefined) return undefined
  const { end, tail } = endOfValue(lines, block, found)
  const head = `${(lines[found.line] ?? '').slice(0, block.indent)}${found.written}:`
  const long = renderLongText(value, found)
  if (long !== undefined)
    return spliced(lines, found.line, end, [`${head}${long[0] ?? ''}`, ...long.slice(1)])
  // Brackets holding nothing yet do not make the files a key names stand on one line.
  const isOpened = /^\[\s*\]/.test(found.inline) && holdsIncludes(value)
  if (!isCollection(value) || (isFlowStart(found.inline) && !isOpened))
    return spliced(lines, found.line, end, [`${head} ${renderFlowValue(value)}${tail}`])
  const [first = '', ...rest] = entryLines(key, value, block.indent)
  const inline = first.slice(block.indent + renderKey(key).length + 1)
  return spliced(lines, found.line, end, [`${head}${inline}${tail}`, ...rest])
}

/** Whether every item of a list is a mapping in braces on a line of its own. */
const areFlowItems = (lines: Lines, items: readonly YamlBlock[]): boolean =>
  items.every(
    (item) => item.end - item.start === 1 && readFlowItem(lines[item.start] ?? '') !== undefined
  )

/** Whether every item of a list is an include in braces: a new one is then written so too. */
const areFlowIncludes = (lines: Lines, items: readonly YamlBlock[]): boolean =>
  items.length > 0 &&
  items.every(({ start }) => includeOf(readFlowItem(lines[start] ?? '')?.value) !== undefined)

const itemLines = (value: unknown, column: number, inBraces: boolean): Lines => {
  const file = includeOf(value)
  if (file !== undefined) {
    const written = includeText(file)
    return [`${' '.repeat(column)}- ${inBraces ? `{ ${written} }` : written}`]
  }
  if (!isRecord(value) || inBraces || Object.keys(value).length === 0)
    return isRecord(value)
      ? [`${' '.repeat(column)}- ${renderFlowValue(value)}`]
      : renderSequenceItem(value, column)
  const [first = '', ...rest] = Object.entries(value).flatMap(([key, entry]) =>
    entry === undefined ? [] : renderBlockEntry(key, entry, column + 2)
  )
  return [`${' '.repeat(column)}- ${first.trimStart()}`, ...rest]
}

const setItem = (
  lines: Lines,
  block: YamlBlock,
  index: number,
  value: unknown
): Lines | undefined => {
  const items = sequenceItems(lines, block)
  const item = items[index]
  if (item === undefined) return undefined
  const line = lines[item.start] ?? ''
  const flow = readFlowItem(line)
  const isOneLine = item.end - item.start === 1
  const tail = flow?.suffix ?? commentAfter(line.trimStart().slice(1).trimStart())
  // An include is written as the other includes are, whatever stood in its place.
  const inBraces =
    includeOf(value) === undefined
      ? flow !== undefined
      : areFlowIncludes(
          lines,
          items.filter((each) => each !== item)
        )
  const rendered = itemLines(value, indentOf(line), inBraces)
  return spliced(
    lines,
    item.start,
    item.end,
    isOneLine && rendered.length === 1 ? [`${rendered[0] ?? ''}${tail}`] : rendered
  )
}

const isBlank = (line: string | undefined): boolean => line?.trim() === ''

const insertItem = (
  lines: Lines,
  block: YamlBlock,
  index: number,
  value: unknown
): Lines | undefined => {
  const items = sequenceItems(lines, block)
  const [first] = items
  if (first === undefined) return undefined
  const inBraces =
    includeOf(value) === undefined ? areFlowItems(lines, items) : areFlowIncludes(lines, items)
  const added = itemLines(value, indentOf(lines[first.start] ?? ''), inBraces)
  // A blank line stands between two items where one stands between all the others.
  const isSpaced = items.length > 1 && items.slice(0, -1).every((item) => isBlank(lines[item.end]))
  const previous = items[index - 1]
  return previous === undefined
    ? insertLines(lines, first.start, isSpaced ? [...added, ''] : added)
    : insertLines(lines, previous.end, isSpaced ? ['', ...added] : added)
}

const removeKey = (lines: Lines, block: YamlBlock, key: string): Lines | undefined => {
  const found = onlyKey(lines, block, key)
  if (found === undefined) return undefined
  const { end } = endOfValue(lines, block, found)
  if (block.item !== true || found.line !== block.start) return spliced(lines, found.line, end, [])
  // The first key of an item: the next one takes the marker.
  const marker = (lines[found.line] ?? '').slice(0, block.indent)
  return spliced(lines, found.line, end + 1, [`${marker}${(lines[end] ?? '').trimStart()}`])
}

const removeItem = (lines: Lines, block: YamlBlock, index: number): Lines | undefined => {
  const items = sequenceItems(lines, block)
  const item = items[index]
  if (item === undefined) return undefined
  // The blank line that set it apart goes with it.
  const isApart =
    isBlank(lines[item.end]) &&
    (isBlank(lines[item.start - 1]) || (index === 0 && items.length > 1))
  return spliced(lines, item.start, isApart ? item.end + 1 : item.end, [])
}

const editBlock = (lines: Lines, block: YamlBlock, edit: TreeEdit): Lines | undefined => {
  if (edit.kind === 'add')
    return insertLines(
      lines,
      appendPoint(lines, block),
      entryLines(edit.key, edit.value, block.indent)
    )
  if (edit.kind === 'insert') return insertItem(lines, block, edit.index, edit.value)
  const { step } = edit
  if (edit.kind === 'remove')
    return typeof step === 'string' ? removeKey(lines, block, step) : removeItem(lines, block, step)
  return typeof step === 'string'
    ? setKey(lines, block, step, edit.value)
    : setItem(lines, block, step, edit.value)
}

// ---------------------------------------------------------------------------
// In brackets
// ---------------------------------------------------------------------------

const editFlow = (text: string, start: number, edit: TreeEdit): string | undefined => {
  const flow = scanFlow(text, start)
  if (flow === undefined) return undefined
  if (edit.kind === 'add')
    return insertFlowEntry(
      text,
      flow,
      flow.entries.length,
      `${renderKey(edit.key)}: ${renderFlowValue(edit.value)}`
    )
  if (edit.kind === 'insert')
    return insertFlowEntry(text, flow, edit.index, renderFlowValue(edit.value))
  const found = flowEntryAt(text, flow, edit.step)
  if (found === undefined) return undefined
  if (edit.kind === 'remove') return removeFlowEntry(text, flow, found.index)
  const { value, end } = found.entry
  return value === undefined
    ? `${text.slice(0, end)}: ${renderFlowValue(edit.value)}${text.slice(end)}`
    : `${text.slice(0, value.start)}${renderFlowValue(edit.value)}${text.slice(value.end)}`
}

const applyEdit = (lines: Lines, edit: TreeEdit): Lines | undefined => {
  const place = placeAt(lines, edit.at)
  if (place === undefined) return undefined
  return place.kind === 'block'
    ? editBlock(lines, place.block, edit)
    : editFlow(lines.join('\n'), place.start, edit)?.split('\n')
}

/**
 * `text` made to read as `next`, every line that already says it kept.
 *
 * @param text - the file's bytes, in any layout YAML reads.
 * @param next - the document it is to read as.
 * @returns the edited bytes; `undefined` when a place cannot be edited with certainty.
 */
export const editToTree = (text: string, next: unknown): string | undefined => {
  if (sameTree(readYaml(text), next)) return text
  const edited = editInAnyLayout(
    text,
    () => [],
    (lines, doc) =>
      editsBetween(doc, next)?.reduce<Lines | undefined>(
        (current, edit) => (current === undefined ? undefined : applyEdit(current, edit)),
        lines
      )
  )
  return edited.ok && sameTree(readYaml(edited.text), next) ? edited.text : undefined
}
