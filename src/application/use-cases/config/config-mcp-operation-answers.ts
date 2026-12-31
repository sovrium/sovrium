/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the stdio MCP answers in the edit operations' own words: an operation's
 * result within one answer's ceiling, and a call to a tool this server does
 * not serve.
 *
 * A tool not served is a tool RESULT marked as an error, never a protocol
 * error a client may hide from the model: the operations' refusal shape, so a
 * weak model meets no new word. `unknown-name` names the tool asked for and
 * suggests the nearest served ones; `not-allowed-here` answers a tool this
 * server serves only when changing the app is switched on. An unknown JSON-RPC
 * METHOD is not a tool and keeps its protocol error.
 */

import {
  ANSWER_CEILING_BYTES,
  fitsWithin,
  utf8Bytes,
  windowList,
} from '@/domain/kernel/format/answer-window'
import { nearestNames, type NamedCandidate } from '@/domain/kernel/matching/nearest-names'
import {
  SUGGESTIONS_MAX,
  SUMMARY_MAX_BYTES,
  type EditOperationResult,
} from '@/domain/models/api/config'

/** One tool a server could answer to: its served name and the part after its prefix. */
export type ToolCandidate = NamedCandidate

/** What a server knows about the tools when a call names one it does not serve. */
export interface UnservedToolContext {
  /** The tools `tools/list` lists. */
  readonly served: ReadonlyArray<ToolCandidate>
  /** The tools it would list with changing the app switched on, and does not now. */
  readonly withheld: ReadonlyArray<ToolCandidate>
}

/** `text` cut to at most `max` bytes, on a character, marked when cut. */
const withinBytes = (text: string, max: number): string => {
  if (utf8Bytes(text) <= max) return text
  const characters = [...text]
  const count = characters
    .map((_, index) => characters.length - index)
    .find((candidate) => utf8Bytes(`${characters.slice(0, candidate).join('')}…`) <= max)
  return `${characters.slice(0, count ?? 0).join('')}…`
}

/** Whether `asked` names `candidate`, under its own prefix or another. */
const names = (asked: string, candidate: ToolCandidate): boolean =>
  asked === candidate.name || asked === candidate.suffix || asked.endsWith(`_${candidate.suffix}`)

/**
 * The refusal a call to a tool this server does not serve answers:
 * `not-allowed-here` for a tool it serves only when changing the app is
 * switched on, `unknown-name` for any other name; the suggestions are served
 * tools, nearest first.
 */
export const unservedToolRefusal = (
  asked: string,
  context: UnservedToolContext
): EditOperationResult => {
  const suggestions = nearestNames(asked, context.served, SUGGESTIONS_MAX)
  const shown = withinBytes(asked, 160)
  const withheld = context.withheld.some((candidate) => names(asked, candidate))
  const summary = withheld
    ? `${shown} changes the app, and changing the app is not switched on for this connection, so nothing was changed. The tools this connection offers are in suggestions; the app can be changed here once changing it is switched on for this connection.`
    : `No tool is named ${shown}, so nothing was done. The nearest tools this connection offers are in suggestions: call one of those.`
  return {
    status: 'refused',
    reason: withheld ? 'not-allowed-here' : 'unknown-name',
    summary: withinBytes(summary, SUMMARY_MAX_BYTES),
    ...(suggestions.length > 0 ? { suggestions } : {}),
  }
}

/**
 * An operation's result within the ceiling.
 *
 * The bounds the result schema sets (a 500-byte summary, at most 50 changed
 * parts, 10 places, 5 suggestions) do not bound the BYTES of a part: 50 parts
 * named in 60 characters each already pass 4,096. So when a result does not
 * fit, its list is cut to the first parts that do, with `partial` saying how
 * many there were. The change itself is never cut: it is written in full
 * before the answer is spelled.
 */
export const fitOperationResult = (result: EditOperationResult): unknown => {
  if (fitsWithin(result)) return result
  if (result.status === 'done')
    return windowList({
      items: result.changed,
      offset: 0,
      build: (changed, partial) => ({ ...result, changed, ...(partial ? { partial } : {}) }),
      how: 'The change is made in full; only the first parts it changed are named. Ask where_is about one to see it.',
      ceiling: ANSWER_CEILING_BYTES,
    })
  if (result.status === 'found')
    return windowList({
      items: result.places,
      offset: 0,
      build: (places, partial) => ({ ...result, places, ...(partial ? { partial } : {}) }),
      how: 'Only the first places fit one answer: ask again with a narrower name.',
      ceiling: ANSWER_CEILING_BYTES,
    })
  return result
}
