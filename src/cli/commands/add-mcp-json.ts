/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Merge one server into a project's `.mcp.json`, as text.
 *
 * The file is the person's: their other servers, keys, key order, indentation
 * and line endings stay as they wrote them. So the merge does not re-serialise
 * the document. It finds where `mcpServers` closes (or where the root object
 * closes, when there is no `mcpServers` yet), inserts the one new member there
 * in the file's own indentation, and then proves the result: it must parse to
 * exactly the old document plus the new server, or nothing is written.
 *
 * Pure: text in, a verdict out. Reading and writing the file is the command's.
 */

import { isDeepStrictEqual } from 'node:util'
import { parseJsonWithoutPrototypeKeys } from '@/domain/kernel/format/json-text'
import type { McpServerEntry } from './add-catalogue'

/** What merging one server into `.mcp.json` comes to. */
export type McpMergeOutcome =
  /** The new file text, the server added. */
  | { readonly kind: 'added'; readonly text: string }
  /** The same entry is already there: nothing to write. */
  | { readonly kind: 'already-there' }
  /** A server of that name with another entry: the person's, kept. */
  | { readonly kind: 'taken' }
  /** Not a JSON object, or `mcpServers` is not an object: the file is kept. */
  | { readonly kind: 'unreadable'; readonly reason: string }

type JsonObject = Readonly<Record<string, unknown>>

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Positions of every structural character outside strings, with its nesting depth. */
interface Structural {
  readonly index: number
  readonly char: string
  /** The depth BEFORE this character (an opening brace at the root is depth 0). */
  readonly depth: number
}

/**
 * The structural characters of a JSON text, skipping string contents. One
 * left-to-right pass; `reduce` carries whether we are in a string and the depth.
 */
const scan = (text: string): readonly Structural[] =>
  [...text].reduce<{
    readonly inString: boolean
    readonly escaped: boolean
    readonly depth: number
    readonly found: readonly Structural[]
  }>(
    (state, char, index) => {
      if (state.inString) {
        if (state.escaped) return { ...state, escaped: false }
        if (char === '\\') return { ...state, escaped: true }
        return char === '"' ? { ...state, inString: false } : state
      }
      if (char === '"')
        return {
          ...state,
          inString: true,
          found: [...state.found, { index, char, depth: state.depth }],
        }
      if (char === '{' || char === '[')
        return {
          ...state,
          depth: state.depth + 1,
          found: [...state.found, { index, char, depth: state.depth }],
        }
      if (char === '}' || char === ']')
        return {
          ...state,
          depth: state.depth - 1,
          found: [...state.found, { index, char, depth: state.depth - 1 }],
        }
      return state
    },
    { inString: false, escaped: false, depth: 0, found: [] }
  ).found

/** The index of the brace that closes the object opening at `open`. */
const closingBraceOf = (marks: readonly Structural[], open: Structural): number | undefined =>
  marks.find((mark) => mark.index > open.index && mark.char === '}' && mark.depth === open.depth)
    ?.index

/** The opening brace of the root object's `mcpServers` value, if it has one. */
const mcpServersOpening = (text: string, marks: readonly Structural[]): Structural | undefined => {
  const keyQuote = marks.find(
    (mark) =>
      mark.char === '"' &&
      mark.depth === 1 &&
      text.startsWith('"mcpServers"', mark.index) &&
      /^\s*:/.test(text.slice(mark.index + '"mcpServers"'.length))
  )
  if (keyQuote === undefined) return undefined
  return marks.find((mark) => mark.index > keyQuote.index && mark.char === '{' && mark.depth === 1)
}

/** The leading whitespace of the line holding `index`. */
const indentOfLine = (text: string, index: number): string => {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1
  return /^[ \t]*/.exec(text.slice(lineStart))?.[0] ?? ''
}

/** The file's indentation unit: the first indented line's leading whitespace, else two spaces. */
const indentUnitOf = (text: string): string => /\n([ \t]+)\S/.exec(text)?.[1] ?? '  '

/** `value` as JSON, its continuation lines indented under `indent`. */
const serialise = (value: unknown, unit: string, indent: string, eol: string): string =>
  JSON.stringify(value, null, unit).split('\n').join(`${eol}${indent}`)

/**
 * Insert `"name": value` as the last member of the object whose braces sit at
 * `open` and `close`, in the file's indentation.
 */
const insertMember = (
  text: string,
  bounds: { readonly open: number; readonly close: number },
  member: { readonly name: string; readonly value: unknown }
): string => {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const unit = indentUnitOf(text)
  const outerIndent = indentOfLine(text, bounds.open)
  const memberIndent = `${outerIndent}${unit}`
  const body = text.slice(bounds.open + 1, bounds.close)
  const rendered = `${JSON.stringify(member.name)}: ${serialise(member.value, unit, memberIndent, eol)}`
  if (body.trim() === '')
    return `${text.slice(0, bounds.open + 1)}${eol}${memberIndent}${rendered}${eol}${outerIndent}${text.slice(bounds.close)}`
  const lastContent = bounds.open + 1 + body.trimEnd().length
  return `${text.slice(0, lastContent)},${eol}${memberIndent}${rendered}${text.slice(lastContent)}`
}

/** A fresh `.mcp.json` holding one server, in the scaffold's two-space form. */
const freshFile = (name: string, server: McpServerEntry): string =>
  `${JSON.stringify({ mcpServers: { [name]: server } }, null, 2)}\n`

/**
 * Insert the new server as text where `mcpServers` (or the root object) closes,
 * then prove the result parses to the old document plus that server.
 */
const insertServer = (
  current: string,
  document: { readonly parsed: JsonObject; readonly servers: JsonObject | undefined },
  name: string,
  server: McpServerEntry
): McpMergeOutcome => {
  const { parsed, servers } = document
  const marks = scan(current)
  const root = marks.find((mark) => mark.char === '{' && mark.depth === 0)
  const target = servers === undefined ? root : mcpServersOpening(current, marks)
  const close = target === undefined ? undefined : closingBraceOf(marks, target)
  if (target === undefined || close === undefined)
    return { kind: 'unreadable', reason: 'its structure could not be followed' }
  const member =
    servers === undefined
      ? { name: 'mcpServers', value: { [name]: server } }
      : { name, value: server }
  const text = insertMember(current, { open: target.index, close }, member)
  const expected = { ...parsed, mcpServers: { ...servers, [name]: server } }
  return isDeepStrictEqual(parseJsonWithoutPrototypeKeys(text), expected)
    ? { kind: 'added', text }
    : { kind: 'unreadable', reason: 'the server could not be added without rewriting the file' }
}

/**
 * Merge `server` into `.mcp.json` under `name`.
 *
 * @param current - the file's text, or `undefined` when there is no file.
 */
export const mergeMcpServer = (
  current: string | undefined,
  name: string,
  server: McpServerEntry
): McpMergeOutcome => {
  if (current === undefined) return { kind: 'added', text: freshFile(name, server) }
  const parsed = parseJsonWithoutPrototypeKeys(current)
  if (!isObject(parsed)) return { kind: 'unreadable', reason: 'it is not one JSON object' }
  const servers = parsed['mcpServers']
  if (servers !== undefined && !isObject(servers))
    return { kind: 'unreadable', reason: '"mcpServers" is not an object' }
  const existing = servers?.[name]
  if (existing !== undefined)
    return isDeepStrictEqual(existing, server) ? { kind: 'already-there' } : { kind: 'taken' }

  return insertServer(current, { parsed, servers }, name, server)
}
