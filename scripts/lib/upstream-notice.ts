/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A file under `licenses/` that carries an upstream's own notice word for word,
 * between two ruled lines, with our text above and below them.
 *
 * `bun run vendor:fetch --update-pins` writes the middle and records its hash in
 * `scripts/baselines/vendored-snapshots.json`; `Vendored Snapshot Drift` compares
 * the two. Both read the file through here, so they cannot disagree about where
 * the notice starts.
 */

import { createHash } from 'node:crypto'
import { toLf } from './line-endings'
import type { SnapshotNotice } from './vendored-snapshots'

/** The delimiter as the licence files hold it: searched for, never printed. */
export const NOTICE_RULE = '-----------------------------------------------------------'
const RULED = `${NOTICE_RULE}\n`

/** CRLF folded, trailing blank space dropped: neither survives being framed. */
const canonical = (text: string): string => toLf(text).trimEnd()

/** For an upstream file with no trailing newline, what `shasum -a 256` prints. */
export const noticeHash = (text: string): string =>
  createHash('sha256').update(canonical(text)).digest('hex')

/** Where the notice starts and ends; the LAST rule closes it, as upstream may rule lines too. */
const frame = (text: string): readonly [number, number] | undefined => {
  const open = text.indexOf(RULED)
  const close = text.lastIndexOf(`\n\n${RULED}`)
  const start = open + RULED.length
  return open === -1 || close <= start ? undefined : [start, close]
}

/** The upstream notice `text` carries, `undefined` when nothing stands between two rules. */
export const noticeIn = (text: string): string | undefined => {
  const lf = toLf(text)
  const at = frame(lf)
  return at === undefined ? undefined : lf.slice(...at)
}

/** `text` carrying `upstream` instead, every byte outside the rules kept. */
export const withNotice = (text: string, upstream: string): string | undefined => {
  const lf = toLf(text)
  const at = frame(lf)
  return at === undefined
    ? undefined
    : `${lf.slice(0, at[0])}${canonical(upstream)}${lf.slice(at[1])}`
}

/** What is wrong with the notice of an upstream recorded at `commit`; `undefined` when nothing is. */
export const noticeProblem = (
  notice: SnapshotNotice,
  commit: string,
  text: string | undefined
): string | undefined => {
  if (text === undefined) return `${notice.file} is missing`
  const carried = noticeIn(text)
  if (carried === undefined) return `${notice.file} has no notice between two ruled lines`
  if (notice.commit !== commit)
    return `${notice.file} was last read at ${notice.commit.slice(0, 12)}, and the record is at ${commit.slice(0, 12)}`
  return noticeHash(carried) === notice.sha256
    ? undefined
    : `${notice.file} is not the upstream ${notice.upstream}, word for word`
}
