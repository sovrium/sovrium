/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveTranscribeSource } from '../ai-transcribe-source'

/**
 * The files a `file/compress` step names, read off its props. Read here once
 * for both readers: the gate that judges each file for the person who started
 * the run, and the handler that archives them. They must never read two
 * different lists.
 */

/** The most files one archive takes, whether listed in the config or by an earlier step. */
export const COMPRESS_MAX_FILES = 1000

/** The keys to archive, or why the step archives none (`keys` is then empty). */
export interface CompressSources {
  readonly keys: readonly string[]
  readonly refusal?: string
}

const refused = (refusal: string): CompressSources => ({ keys: [], refusal })

/**
 * The key one item names: a key as it is, or the key of a file an earlier step
 * returned (`{ key }`, an attachment's value). `undefined` for an item naming
 * no file, a nested list included: one of its files would stand for all.
 */
const keyOfItem = (item: unknown): string | undefined => {
  if (item === null || item === undefined || Array.isArray(item)) return undefined
  return typeof item === 'object' ? resolveTranscribeSource(item, undefined)?.key : String(item)
}

/**
 * `props.keys`, or `props.files` (the list a template names), as keys. The
 * count is judged before anything is looked up, so a longer list costs nothing.
 */
export const compressSourcesOf = (props: {
  readonly keys?: unknown
  readonly files?: unknown
}): CompressSources => {
  const listed = props.keys ?? props.files
  if (!Array.isArray(listed) || listed.length === 0) return refused('file.compress requires keys')
  if (listed.length > COMPRESS_MAX_FILES) {
    return refused(
      `file.compress takes at most ${String(COMPRESS_MAX_FILES)} files, and was given ${String(listed.length)}`
    )
  }
  const keys = listed.map(keyOfItem)
  const unnamed = keys.indexOf(undefined)
  return unnamed === -1
    ? { keys: keys.filter((key) => key !== undefined) }
    : refused(`file.compress: item ${String(unnamed + 1)} of the list names no file`)
}
