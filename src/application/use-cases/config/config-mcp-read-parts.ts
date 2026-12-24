/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A write of a file this session read only in part is refused.
 *
 * `_config_read_file` answers a file over one answer's ceiling in parts of
 * whole lines, each carrying the whole file's `sha256`. A model that takes the
 * first part for the file and writes it back with that digest would pass the
 * stale-digest check and truncate the file, and a file cut at a line end often
 * still decodes. So the stdio session remembers, per file and digest, which
 * bytes it served, and refuses a write of that file at that digest until every
 * part was served. A file never read through `_config_read_file` (a program
 * holding its own bytes) is not concerned.
 *
 * Pure: the session keeps the record (`src/cli/commands/mcp-read-parts.ts`);
 * this module says which part an answer served and words the refusal.
 */

import {
  fitRefusal,
  readFileParts,
  readOffset,
  type ConfigFileBytes,
} from '@/application/use-cases/config/config-mcp-answers'
import { filePartEnd, partsNotServed, type ByteRange } from '@/domain/kernel/format/answer-window'
import type { ConfigToolOutcome } from '@/application/use-cases/config/config-mcp-tool-call'

/** JSON-RPC `Invalid params`, as every config tool's refusal. */
const INVALID_PARAMS = -32_602

/** The bytes one `_config_read_file` answer served, when the file came in parts. */
export interface ServedFilePart {
  readonly path: string
  readonly sha256: string
  readonly range: ByteRange
}

/**
 * The part a `_config_read_file` answer served, or `undefined` when the file
 * was answered whole (or the read was refused): only a file in parts is
 * remembered.
 */
export const servedFilePart = (
  outcome: ConfigToolOutcome,
  args: Readonly<Record<string, unknown>>
): ServedFilePart | undefined => {
  if (outcome.kind !== 'result') return undefined
  const { path, sha256 } = outcome.payload as Readonly<Record<string, unknown>>
  const end = filePartEnd(outcome.payload)
  if (typeof path !== 'string' || typeof sha256 !== 'string' || end === undefined) return undefined
  // The offset asked for, never earlier: an offset inside a character is served
  // from that character's start, so this can only under-count what was read.
  return { path, sha256, range: { start: Math.min(readOffset(args), end), end } }
}

/** Part numbers as runs: `2 to 4, 7`. */
const partRuns = (numbers: ReadonlyArray<number>): string =>
  numbers
    .reduce<ReadonlyArray<{ readonly from: number; readonly to: number }>>((runs, number) => {
      const last = runs.at(-1)
      return last !== undefined && number === last.to + 1
        ? [...runs.slice(0, -1), { from: last.from, to: number }]
        : [...runs, { from: number, to: number }]
    }, [])
    .map((run) => (run.from === run.to ? String(run.from) : `${run.from} to ${run.to}`))
    .join(', ')

/**
 * The refusal of a write of `file` when this session served only some of its
 * parts, naming the parts left and where the first of them starts; `undefined`
 * when every part was served.
 */
export const partialReadRefusal = (
  file: ConfigFileBytes,
  served: ReadonlyArray<ByteRange>
): ConfigToolOutcome | undefined => {
  const parts = readFileParts(file)
  const left = partsNotServed(parts, served)
  const first = left[0]
  if (first === undefined) return undefined
  const numbers = left.map((part) => parts.indexOf(part) + 1)
  return fitRefusal({
    kind: 'refused',
    code: INVALID_PARAMS,
    message:
      `Nothing was written: \`${file.path}\` comes in ${parts.length} parts and this session ` +
      `read ${parts.length - left.length} of them, so this content is not the whole file. ` +
      `Parts left: ${partRuns(numbers)}. Read them with \`_config_read_file\`, following ` +
      'partial.next, join every part in order, then send the whole file.',
    data: { partsLeft: numbers, next: { path: file.path, offset: first.start } },
  })
}
