/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A call an AI wrote in its answer instead of making it. Small models do, each
 * in its own way: `{"name": "sovrium_add_field", "arguments": {…}}`,
 * `sovrium_add_field(entity="Quotes")`, `sovriumaddfield[ARGS]{…}`.
 *
 * {@link writtenCallIn} reads it when the answer is that one call and nothing
 * else, whose meaning is then plain; {@link showsMachinery} tells an answer no
 * person should read, whether or not a call can be read in it. An answer in
 * words that also holds a call is never run: the words may say not to. Pure.
 */

import { parseJsonRecord, parseJsonText } from '@/domain/kernel/format/json-text'

type Group = Readonly<Record<string, unknown>>

/** A call read in an answer: the served name of its tool, and its arguments. */
export interface WrittenCall {
  readonly name: string
  readonly arguments: Group
}

const isRecord = (value: unknown): value is Group =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A name as small models spell it: no capital, underscore, dot or hyphen counts. */
const spelt = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '')

/** `sovrium_add_field` without the prefix every tool of the window carries. */
const withoutPrefix = (served: string): string => served.replace(/^[^_]+_/, '')

const servedAs = (said: string, tools: readonly string[]): string | undefined =>
  tools.find((tool) => [spelt(tool), spelt(withoutPrefix(tool))].includes(spelt(said)))

interface Scan {
  readonly depth: number
  readonly start: number
  readonly quoted: boolean
  readonly escaped: boolean
  readonly spans: readonly string[]
}

const NO_SCAN: Scan = { depth: 0, start: 0, quoted: false, escaped: false, spans: [] }

/** One character inside quotes: only an unescaped quote ends them. */
const scanQuoted = (scan: Scan, char: string): Scan =>
  scan.escaped
    ? { ...scan, escaped: false }
    : { ...scan, escaped: char === '\\', quoted: char !== '"' }

const scanChar =
  (text: string) =>
  (scan: Scan, char: string, at: number): Scan => {
    if (scan.quoted) return scanQuoted(scan, char)
    if (char === '"' && scan.depth > 0) return { ...scan, quoted: true }
    if (char === '{')
      return { ...scan, depth: scan.depth + 1, start: scan.depth === 0 ? at : scan.start }
    if (char !== '}' || scan.depth === 0) return scan
    return scan.depth > 1
      ? { ...scan, depth: scan.depth - 1 }
      : { ...scan, depth: 0, spans: [...scan.spans, text.slice(scan.start, at + 1)] }
  }

/** Each group `text` holds in JSON, as it is written there, outermost ones only. */
const groupsIn = (text: string): readonly string[] =>
  text
    .split('')
    .reduce(scanChar(text), NO_SCAN)
    .spans.filter((span) => Object.keys(parseJsonRecord(span) ?? {}).length > 0)

const firstOf = (group: Group, keys: readonly string[]): unknown =>
  keys.map((key) => group[key]).find((value) => value !== undefined)

const argumentsIn = (sent: unknown): Group | undefined =>
  typeof sent === 'string' ? parseJsonRecord(sent) : isRecord(sent) ? sent : undefined

/** A group naming a tool beside its arguments, wrapped or not in what a provider wraps one in. */
const callOfGroup = (group: Group, tools: readonly string[]): WrittenCall | undefined => {
  const { function: wrapped, tool_calls: listed } = group
  if (isRecord(wrapped)) return callOfGroup(wrapped, tools)
  if (Array.isArray(listed) && listed.length === 1 && isRecord(listed[0]))
    return callOfGroup(listed[0], tools)
  const said = firstOf(group, ['name', 'tool', 'tool_name', 'function'])
  const name = typeof said === 'string' ? servedAs(said, tools) : undefined
  const args = argumentsIn(firstOf(group, ['arguments', 'parameters', 'args', 'input']))
  return name === undefined || args === undefined ? undefined : { name, arguments: args }
}

const TOOL_WORD = '([A-Za-z][\\w.-]*)'

/** What may stand around a call that is the whole answer: a code fence, a tag, brackets. */
const AROUND = /```\w*|<\/?\|?[\w ]+\|?>|\[\/?[A-Z_]+\]|[\s[\]();.`]/g

const isWhole = (rest: string): boolean => rest.replace(AROUND, '') === ''

/** `{"name": …, "arguments": …}`, or a tool's name and its arguments (`add_field[ARGS]{…}`). */
const callWithGroup = (text: string, tools: readonly string[]): WrittenCall | undefined => {
  const [span, ...more] = groupsIn(text)
  const group = span === undefined ? undefined : parseJsonRecord(span)
  if (span === undefined || group === undefined || more.length > 0) return undefined
  const rest = text.replace(span, () => '')
  if (isWhole(rest)) return callOfGroup(group, tools)
  const [, word = ''] =
    new RegExp(`${TOOL_WORD}\\s*(?:\\[ARGS\\])?[\\s(]*$`).exec(text.slice(0, text.indexOf(span))) ??
    []
  const name = servedAs(word, tools)
  return name !== undefined && isWhole(rest.replace(word, () => ''))
    ? { name, arguments: group }
    : undefined
}

const QUOTED = `"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'`

/** One `key="value"` of a call written as a function's, and the comma after it. */
const PAIR = new RegExp(
  `\\s*(\\w+)\\s*[=:]\\s*(${QUOTED}|\\[[^\\]]*\\]|[^\\s,"'[\\]]+)\\s*(?:,|$)`,
  'g'
)

const FUNCTION_CALL = new RegExp(`${TOOL_WORD}\\s*\\(((?:${QUOTED}|[^()"'])*)\\)`)

const WORDS: Readonly<Record<string, boolean>> = { True: true, False: false }

/** A value as the call writes it: JSON, text in either quote, or a bare word. */
const valueOf = (written: string): unknown => {
  if (Object.hasOwn(WORDS, written)) return WORDS[written]
  if (/^'.*'$/s.test(written)) return written.slice(1, -1).replace(/\\'/g, "'")
  return parseJsonText(written) ?? written
}

/** `add_field(entity="Quotes", name="Due")`. */
const callAsFunction = (text: string, tools: readonly string[]): WrittenCall | undefined => {
  const [whole = '', word = '', inside = ''] = FUNCTION_CALL.exec(text) ?? []
  const name = servedAs(word, tools)
  const pairs = [...inside.matchAll(PAIR)]
  if (name === undefined || pairs.length === 0) return undefined
  if (inside.replace(PAIR, '').trim() !== '' || !isWhole(text.replace(whole, () => '')))
    return undefined
  return {
    name,
    arguments: Object.fromEntries(pairs.map(([, key = '', value = '']) => [key, valueOf(value)])),
  }
}

/** The one call `text` is, for one of `tools` (served names); `undefined` when it is not plainly one. */
export const writtenCallIn = (text: string, tools: readonly string[]): WrittenCall | undefined =>
  callWithGroup(text, tools) ?? callAsFunction(text, tools)

/** What providers mark a call with in the text of a reply. */
const CALL_MARK = /\[(?:ARGS|TOOL_CALLS?)\]|<\/?(?:tool_call|function)\b/i

/** Whether a word is a tool's name: whole, or an operation's own when no plain word is spelt so. */
const isToolWord =
  (tools: readonly string[]) =>
  (word: string): boolean =>
    tools.some(
      (tool) =>
        spelt(word) === spelt(tool) ||
        (word.includes('_') && spelt(word) === spelt(withoutPrefix(tool)))
    )

/** Whether an answer holds a tool's name, a call or its arguments: words no person should read. */
export const showsMachinery = (text: string, tools: readonly string[]): boolean =>
  CALL_MARK.test(text) ||
  (text.match(/[A-Za-z][\w.-]*/g) ?? []).some(isToolWord(tools)) ||
  groupsIn(text).length > 0 ||
  writtenCallIn(text, tools) !== undefined
