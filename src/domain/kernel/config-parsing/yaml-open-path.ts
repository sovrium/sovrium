/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Edit one place of a YAML text whatever layout it is written in.
 *
 * YAML lets one document be written one key per line, on one line in brackets
 * and braces, or as JSON, with quoted keys, with Windows line endings. The line
 * editor (`yaml-line-edit.ts`) changes the first; so a change first opens the
 * collections in brackets on the way to its place, one entry per line, and is
 * then the same change in every layout. Nothing else is opened: an entry beside
 * the way keeps its text, a comment stays by the entry it was written with, and
 * each line keeps its ending.
 *
 * The opened text must read back as the document it was, or the edit is
 * refused with the place that could not be opened. Pure: strings in, strings out.
 */

import { isRecord } from './plain-object'
import { childOf, sameTree, type Pointer, type PointerStep } from './ref-tree-compare'
import { scanFlow, type FlowCollection, type FlowEntry } from './yaml-flow-scan'
import {
  findKey,
  indentOf,
  keyLines,
  readFlowItem,
  readKey,
  rootBlock,
  sequenceItems,
  type YamlBlock,
  type YamlKey,
} from './yaml-line-edit'

type Lines = readonly string[]

/** A place to open, from the root of the document. */
export interface LayoutPath {
  readonly steps: Pointer
  /**
   * What the last step is opened to: `open` one entry per line, to receive
   * another; `keep` as it is, except an item in brackets over several lines.
   */
  readonly last: 'open' | 'keep'
}

/** Why a place cannot be edited: its key is written twice, it is another file's, or no line reads as it. */
export interface LayoutProblem {
  readonly kind: 'twice' | 'elsewhere' | 'unreadable'
  /** The place, `tables[0].fields`; empty for the document as a whole. */
  readonly at: string
  /** The lines of the file it is written on, from 1, when they are known. */
  readonly lines: readonly number[]
}

/** The edited text, or why there is none: no problem when the edit itself found nothing to change. */
export type LayoutEdit =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly problem: LayoutProblem | undefined }

/** Where a collection in brackets opens: after its key, after the `- ` of its item, or on a line of its own. */
export interface FlowPlace {
  readonly line: number
  readonly column: number
  readonly opens: 'key' | 'item' | 'line'
  /** The column its entries are written at once opened. */
  readonly indent: number
}

type Sought =
  | { readonly kind: 'opened' }
  | { readonly kind: 'flow'; readonly place: FlowPlace; readonly at: string }
  | { readonly kind: 'problem'; readonly problem: LayoutProblem }

const OPENED: Sought = { kind: 'opened' }

/** A place in words a person finds in the file: `tables[0].fields`. */
export const placeName = (steps: Pointer): string =>
  steps
    .map((step, index) =>
      typeof step === 'number' ? `[${String(step)}]` : `${index === 0 ? '' : '.'}${step}`
    )
    .join('')

const problemAt = (
  kind: LayoutProblem['kind'],
  steps: Pointer,
  lines: readonly number[] = []
): Sought => ({
  kind: 'problem',
  problem: { kind, at: placeName(steps), lines: lines.map((line) => line + 1) },
})

const isCollection = (node: unknown): boolean => isRecord(node) || Array.isArray(node)

/** Whether a value holds nothing: empty brackets have no entry to open, and read otherwise without them. */
const isEmpty = (node: unknown): boolean =>
  isCollection(node) && Object.keys(node as object).length === 0

const isFlowStart = (text: string): boolean => /^[{[]/.test(text)

/** The brackets a block consists of, when it is one: on the line of its item, or on a line of its own. */
export const flowOfBlock = (lines: Lines, block: YamlBlock): FlowPlace | undefined => {
  const first = lines[block.start] ?? ''
  if (block.item === true && first.slice(block.indent).trim() !== '')
    return isFlowStart(first.slice(block.indent))
      ? { line: block.start, column: block.indent, opens: 'item', indent: block.indent }
      : undefined
  const from = block.item === true ? block.start + 1 : block.start
  const offset = lines
    .slice(from, block.end)
    .findIndex((line) => line.trim() !== '' && !/^\s*#|^---\s*$|^%/.test(line))
  const line = from + offset
  const text = offset === -1 ? '' : (lines[line] ?? '')
  const column = indentOf(text)
  return isFlowStart(text.slice(column))
    ? { line, column, opens: 'line', indent: column }
    : undefined
}

/** A place on the way: the block reached, the value it holds, what is left to walk and what was. */
interface Way {
  readonly block: YamlBlock
  readonly node: unknown
  readonly steps: Pointer
  readonly walked: Pointer
}

/** The first collection in brackets on a path that must be opened, if there is one left. */
const seek = (lines: Lines, way: Way, last: LayoutPath['last']): Sought => {
  const { block, node, steps, walked } = way
  if (isEmpty(node)) return OPENED
  const flow = flowOfBlock(lines, block)
  if (flow !== undefined) return { kind: 'flow', place: flow, at: placeName(walked) }
  const [step, ...rest] = steps
  if (step === undefined || !isCollection(node)) return OPENED
  const next = { node: childOf(node, step), steps: rest, walked: [...walked, step] }
  return typeof step === 'number'
    ? seekItem(lines, { ...way, ...next }, step, last)
    : seekKey(lines, { ...way, ...next }, step, last)
}

/** `seek`, at an item: `way` already names the item, but for its block. */
const seekItem = (lines: Lines, way: Way, index: number, last: LayoutPath['last']): Sought => {
  const item = sequenceItems(lines, way.block)[index]
  if (item === undefined) return problemAt('unreadable', way.walked)
  const isKept = way.steps.length === 0 && last === 'keep'
  if (isKept && readFlowItem(lines[item.start] ?? '') !== undefined) return OPENED
  return seek(lines, { ...way, block: item }, last)
}

/** The brackets a key holds on its own line. */
const flowOfKey = (lines: Lines, block: YamlBlock, found: YamlKey): FlowPlace => {
  const after = block.indent + found.written.length
  const column = (lines[found.line] ?? '').indexOf(found.inline, after)
  return { line: found.line, column, opens: 'key', indent: block.indent + 2 }
}

/** `seek`, at a key: `way` already names the key, but for its block. */
const seekKey = (lines: Lines, way: Way, key: string, last: LayoutPath['last']): Sought => {
  const written = keyLines(lines, way.block, key)
  if (written.length > 1) return problemAt('twice', way.walked, written)
  const found = findKey(lines, way.block, key)
  if (found === undefined)
    return way.node === undefined ? OPENED : problemAt('unreadable', way.walked)
  const isKept = way.steps.length === 0 && last === 'keep'
  if (isKept || !isCollection(way.node) || isEmpty(way.node)) return OPENED
  if (found.inline === '') return seek(lines, { ...way, block: found.body }, last)
  return isFlowStart(found.inline)
    ? { kind: 'flow', place: flowOfKey(lines, way.block, found), at: placeName(way.walked) }
    : problemAt('unreadable', way.walked, written)
}

/** A tab indents a line as two spaces once it stands among lines indented by spaces. */
const spaced = (line: string): string => line.replace(/^\s+/, (lead) => lead.replaceAll('\t', '  '))

/**
 * The lines of a stretch of text moved with the entry it belongs to: the first
 * as it is, each other one shifted by as much, never left of the entry.
 */
const moved = (text: string, shift: number, column: number): readonly string[] => {
  const [first = '', ...rest] = text.split('\n')
  return [
    first,
    ...rest.map(spaced).map((line) => {
      const said = line.trimStart()
      if (said === '') return ''
      const least = /^[}\]]/.test(said) ? column : column + 1
      return `${' '.repeat(Math.max(least, indentOf(line) + shift))}${said}`
    }),
  ]
}

/** One entry of a collection in brackets as lines at `indent`, the comments of its own around it. */
const entryLines = (
  text: string,
  entry: FlowEntry,
  indent: number
): { readonly above: readonly string[]; readonly own: readonly string[] } => {
  const pad = ' '.repeat(indent)
  const lead = spaced(text.slice(text.lastIndexOf('\n', entry.start) + 1, entry.start))
  const column = entry.key === undefined ? indent + 2 : indent
  const value =
    entry.value === undefined ? '' : ` ${text.slice(entry.value.start, entry.value.end)}`
  const [first = '', ...rest] = moved(value, column - indentOf(lead), column)
  const head = entry.key === undefined ? '-' : `${text.slice(entry.key.start, entry.key.end)}:`
  const own = [`${pad}${head}${first}`, ...rest]
  const beside = entry.beside === undefined ? '' : ` ${entry.beside}`
  return {
    above: entry.above.map((said) => (said === '' ? '' : `${pad}${said}`)),
    own: own.map((said, index) => (index === own.length - 1 ? `${said}${beside}` : said)),
  }
}

/** The opened collection's lines, written where its brackets stood. */
const openedLines = (
  text: string,
  flow: FlowCollection,
  place: FlowPlace,
  after: string
): Lines => {
  const { opens, indent } = place
  const pad = ' '.repeat(indent)
  const prefix = text.slice(0, place.column)
  const entries = flow.entries.map((entry) => entryLines(text, entry, indent))
  const below = flow.below.map((said) => `${pad}${said}`)
  const all = [...entries.flatMap(({ above, own }) => [...above, ...own]), ...below]
  if (opens === 'key') return [`${prefix.trimEnd()}${after.trimEnd()}`, ...all]
  const note = after.trim() === '' ? [] : [after.trim()]
  if (opens === 'line') return [...note.map((said) => `${pad}${said}`), ...all]
  // An item: its first entry stands after the marker, the comments written before it above the item.
  const [first, ...others] = entries
  const [head = '', ...rest] = first?.own ?? []
  const outer = ' '.repeat(indentOf(prefix))
  return [
    ...[...note, ...(first?.above ?? [])].map((said) => `${outer}${said.trimStart()}`),
    `${prefix}${head.trimStart()}`,
    ...rest,
    ...others.flatMap(({ above, own }) => [...above, ...own]),
    ...below,
  ]
}

/** `lines` with the brackets at `place` opened, or `undefined` when no collection reads there. */
const openFlow = (lines: Lines, place: FlowPlace): Lines | 'elsewhere' | undefined => {
  const text = lines.slice(place.line).join('\n')
  const flow = scanFlow(text, place.column)
  if (flow === undefined) return undefined
  const isElsewhere = flow.entries.some(
    ({ key }) => key !== undefined && readKey(text.slice(key.start, key.end)) === '$ref'
  )
  if (isElsewhere) return 'elsewhere'
  const after = text.slice(flow.end).split('\n', 1)[0] ?? ''
  if (!/^\s*(?:\s#.*)?$/.test(after)) return undefined
  if (place.opens === 'item' && flow.entries.length === 0) return undefined
  const spanned = text.slice(0, flow.end).split('\n').length
  return [
    ...lines.slice(0, place.line),
    ...openedLines(text, flow, place, after),
    ...lines.slice(place.line + spanned),
  ]
}

type Opened =
  | { readonly ok: true; readonly lines: Lines }
  | { readonly ok: false; readonly problem: LayoutProblem }

/** `lines` with everything on `path` opened, one collection at a time, from the root down. */
const openPath = (lines: Lines, doc: unknown, path: LayoutPath, isUntouched: boolean): Opened => {
  const way = { block: rootBlock(lines), node: doc, steps: path.steps, walked: [] }
  const sought = seek(lines, way, path.last)
  if (sought.kind === 'opened') return { ok: true, lines }
  if (sought.kind === 'problem')
    // Once a collection was opened, the lines are no longer those of the file.
    return { ok: false, problem: isUntouched ? sought.problem : { ...sought.problem, lines: [] } }
  const opened = openFlow(lines, sought.place)
  if (opened === undefined || opened === 'elsewhere') {
    const at = isUntouched ? [sought.place.line + 1] : []
    return { ok: false, problem: { kind: opened ?? 'unreadable', at: sought.at, lines: at } }
  }
  return openPath(opened, doc, path, false)
}

const parsed = (text: string): { readonly value: unknown } | undefined => {
  try {
    return { value: Bun.YAML.parse(text) as unknown }
  } catch {
    return undefined
  }
}

/** The document a text reads as; `undefined` when it does not read. */
export const readYaml = (text: string): unknown => parsed(text)?.value

const openPaths = (lines: Lines, doc: unknown, paths: readonly LayoutPath[]): Opened => {
  const opened = paths.reduce<Opened>(
    (state, path) => (state.ok ? openPath(state.lines, doc, path, state.lines === lines) : state),
    { ok: true, lines }
  )
  if (!opened.ok || opened.lines === lines) return opened
  const back = parsed(opened.lines.join('\n'))
  if (back !== undefined && sameTree(back.value, doc)) return opened
  return {
    ok: false,
    problem: { kind: 'unreadable', at: placeName(paths[0]?.steps ?? []), lines: [] },
  }
}

const BYTE_ORDER_MARK = '\uFEFF'

/** What gives each line back the ending it had; a line added takes the one most lines have. */
const endingsOf = (body: string): ((line: string) => string) => {
  const lines = body.split('\n').slice(0, -1)
  const windows = lines.filter((line) => line.endsWith('\r'))
  if (windows.length === 0) return () => '\n'
  if (windows.length === lines.length) return () => '\r\n'
  const usual = windows.length * 2 > lines.length ? '\r\n' : '\n'
  const known = new Map(
    lines.map((line) =>
      line.endsWith('\r') ? ([line.slice(0, -1), '\r\n'] as const) : ([line, '\n'] as const)
    )
  )
  return (line) => known.get(line) ?? usual
}

/**
 * `text` with `edit` made on its lines, the places `pathsOf` names opened first.
 *
 * @param text - the file's bytes, in any layout YAML reads.
 * @param pathsOf - the places the edit changes, from the document as it reads;
 *   `undefined` when there is nothing there to change.
 * @param edit - the change, on lines without their endings; `undefined` when it cannot be made.
 */
export const editInAnyLayout = (
  text: string,
  pathsOf: (doc: unknown) => readonly LayoutPath[] | undefined,
  edit: (lines: Lines, doc: unknown) => Lines | undefined
): LayoutEdit => {
  const mark = text.startsWith(BYTE_ORDER_MARK) ? BYTE_ORDER_MARK : ''
  const body = text.slice(mark.length)
  const lines = body.split('\n').map((line) => (line.endsWith('\r') ? line.slice(0, -1) : line))
  const doc = parsed(lines.join('\n'))
  if (doc === undefined) return { ok: false, problem: { kind: 'unreadable', at: '', lines: [] } }
  const paths = pathsOf(doc.value)
  if (paths === undefined) return { ok: false, problem: undefined }
  const opened = openPaths(lines, doc.value, paths)
  if (!opened.ok) return opened
  const edited = edit(opened.lines, doc.value)
  if (edited === undefined) return { ok: false, problem: undefined }
  const endingOf = endingsOf(body)
  const last = edited.length - 1
  return {
    ok: true,
    text: `${mark}${edited.map((line, at) => (at === last ? line : `${line}${endingOf(line)}`)).join('')}`,
  }
}

/**
 * The block at a place of the lines, once opened: the keys of a mapping, the
 * items of a list, or an item. `undefined` when no line reads as it.
 */
export const blockAt = (lines: Lines, steps: Pointer): YamlBlock | undefined =>
  steps.reduce<YamlBlock | undefined>((block, step: PointerStep) => {
    if (block === undefined) return undefined
    if (typeof step === 'number') return sequenceItems(lines, block)[step]
    const found = findKey(lines, block, step)
    return found === undefined || found.inline !== '' ? undefined : found.body
  }, rootBlock(lines))

/** The item of the list `key` of `node` whose `match` is `value`, as steps from `node`. */
export const itemSteps = (
  node: unknown,
  key: string,
  match: string,
  value: string
): readonly [string, number] | undefined => {
  const list = isRecord(node) ? node[key] : undefined
  const at = Array.isArray(list)
    ? list.findIndex((item: unknown) => isRecord(item) && item[match] === value)
    : -1
  return at === -1 ? undefined : [key, at]
}
