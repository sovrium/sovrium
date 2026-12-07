/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the MCP call ledger keeps of an admin or internal read: the call, never
 * its answer.
 *
 * Those answers carry revealed submission bodies, export CSVs and directory
 * rows, and the ledger is read back by any admin through the ledger list tool,
 * behind no reveal gate. So every argument NAME is kept, a number or boolean
 * value as given (`limit`, `reveal`), and every other value — a string, an id,
 * a `where` object — is replaced by `"[withheld]"`. A successful answer becomes
 * `{ withheld: true, bytes }`, its size in UTF-8 bytes; a failure keeps its null
 * output and its error. This holds whatever `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED`
 * says: that switch governs the reveal itself, not the trail of it.
 *
 * User-table tools are not routed here and keep their full row, with one
 * exception for every tool: no write-only value is kept
 * ({@link withWriteOnlyValuesMasked}).
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import {
  isStoredValue,
  WRITE_ONLY_MASK,
  writeOnlyColumnsOf,
} from '@/domain/models/app/tables/write-only-field-service'
import type { McpToolResult } from './tool-call-helpers'
import type { App } from '@/domain/models/app'

/** What a withheld argument value is recorded as. */
const WITHHELD_VALUE = '[withheld]'

/** The text a tool answered, its parts joined. */
const answeredTextOf = (result: unknown): string => {
  const content = (result as Partial<McpToolResult> | undefined)?.content ?? []
  return content.map((part) => (part.type === 'text' ? part.text : '')).join('')
}

/** Keep each argument's name, and its value only when it is a number or a boolean. */
const withheldArguments = (args: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(args).map(([name, value]) => [
      name,
      typeof value === 'number' || typeof value === 'boolean' ? value : WITHHELD_VALUE,
    ])
  )

/**
 * The ledger entry of an admin or internal read: argument values withheld,
 * and a successful answer reduced to its size.
 */
export const withheldLedgerEntry = <O extends { readonly result: unknown }>(
  args: Record<string, unknown>,
  outcome: O
): { readonly inputArgs: Record<string, unknown>; readonly outcome: O } => ({
  inputArgs: withheldArguments(args),
  outcome:
    outcome.result === undefined
      ? outcome
      : {
          ...outcome,
          result: {
            withheld: true,
            bytes: Buffer.byteLength(answeredTextOf(outcome.result), 'utf8'),
          },
        },
})

/** How deep a value is searched for write-only names: a tool call is never nested deeper. */
const MAX_DEPTH = 12

/**
 * `value` with every string held under one of `names`, at any depth, replaced
 * by {@link WRITE_ONLY_MASK} (`''` when the string is empty). The name stays.
 */
const maskedUnder = (value: unknown, names: ReadonlySet<string>, depth: number): unknown => {
  if (depth > MAX_DEPTH) return value
  if (Array.isArray(value)) return value.map((item) => maskedUnder(item, names, depth + 1))
  if (!isRecord(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, held]) => [
      key,
      names.has(key) && typeof held === 'string'
        ? isStoredValue(held)
          ? WRITE_ONLY_MASK
          : ''
        : maskedUnder(held, names, depth + 1),
    ])
  )
}

/** A text part of a tool answer, masked when it holds JSON, kept as it is otherwise. */
const maskedText = (text: string, names: ReadonlySet<string>): string => {
  const parsed = parseJsonText(text)
  // Not JSON: plain prose names no field, so there is nothing to mask.
  if (parsed === undefined) return text
  const masked = maskedUnder(parsed, names, 0)
  const respelled = JSON.stringify(masked, undefined, 2)
  return respelled === JSON.stringify(parsed, undefined, 2) ? text : respelled
}

/**
 * The ledger entry of any tool call with every write-only value masked: each
 * string held under the name of a field some table declares `writeOnly`, at
 * any depth of the arguments and of the answer, is kept as `"***"` (`""` when
 * empty), as the record history and the run history keep it. The field's name
 * stays, so the ledger still shows the secret was set.
 */
export const withWriteOnlyValuesMasked = <O extends { readonly result: unknown }>(
  app: App,
  args: Record<string, unknown>,
  outcome: O
): { readonly inputArgs: Record<string, unknown>; readonly outcome: O } => {
  const names = new Set([...writeOnlyColumnsOf(app).values()].flatMap((held) => [...held]))
  if (names.size === 0) return { inputArgs: args, outcome }
  const content = (outcome.result as Partial<McpToolResult> | undefined)?.content
  return {
    inputArgs: maskedUnder(args, names, 0) as Record<string, unknown>,
    outcome:
      content === undefined
        ? outcome
        : {
            ...outcome,
            result: {
              ...(outcome.result as McpToolResult),
              content: content.map((part) =>
                part.type === 'text' ? { ...part, text: maskedText(part.text, names) } : part
              ),
            },
          },
  }
}
