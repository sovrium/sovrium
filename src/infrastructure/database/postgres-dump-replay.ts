/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How `restore` hands a PostgreSQL dump to `psql`: as SQL, and nothing else.
 *
 * `psql` has commands of its own, lines that start with a backslash. A dump
 * needs none but the end of a `COPY`, so the replay runs in the mode `psql`
 * has for this, where it refuses every other one. The mode is opened with a key
 * and closed by naming the same key. `pg_dump` writes such a pair of lines
 * around what it dumps, whose key can be read in the dump; the one that holds
 * the replay is drawn here at each restore, and no dump knows it.
 *
 * The replay is kept only when it is whole. The script ends with a line that
 * leaves a second key, drawn the same way, in its transaction, and the last
 * statement refuses to go on without it: a script cut anywhere, by an engine that
 * was stopped or a pipe that broke, is undone and never committed.
 *
 * `psql` reads no settings file of the person or of the machine here: one could
 * turn off the stop at the first error, or run commands of its own.
 */

import { randomBytes } from 'node:crypto'
import { withAppObjectsReplaced } from '@/infrastructure/database/postgres-restore-target'

const NEWLINE = 0x0a

/** How far from its end its own closing line may be. */
const TAIL_BYTES = 1024

interface Line {
  readonly start: number
  readonly end: number
  readonly text: string
}

/** The lines from an offset on, their line ending left out of the text and in the range. */
function* linesFrom(bytes: Uint8Array, from: number): Generator<Line> {
  let start = from
  while (start < bytes.length) {
    const newline = bytes.indexOf(NEWLINE, start)
    const end = newline === -1 ? bytes.length : newline + 1
    const text = new TextDecoder().decode(bytes.subarray(start, end)).replace(/\r?\n$/, '')
    yield { start, end, text }
    start = end
  }
}

const isBlank = ({ text }: Line): boolean => text.trim() === ''

/**
 * The dump without the pair of lines `pg_dump` put around it, which would close
 * or refuse the pair of the replay. Known by their places alone: the first line
 * that is no comment, and the last line, naming one key. The same words
 * anywhere else, in a function or a value, are a part of the dump.
 */
export const withoutItsOwnPair = (dump: Uint8Array): Uint8Array => {
  const opening = linesFrom(dump, 0).find((line) => !isBlank(line) && !line.text.startsWith('--'))
  const key = /^\\restrict ([A-Za-z0-9]+)$/.exec(opening?.text ?? '')?.[1]
  if (opening === undefined || key === undefined) return dump
  const lastLine = dump.lastIndexOf(NEWLINE, Math.max(0, dump.length - TAIL_BYTES)) + 1
  const closing = [...linesFrom(dump, Math.max(lastLine, opening.end))].findLast(
    (line) => !isBlank(line)
  )
  if (closing?.text !== `\\unrestrict ${key}`) return dump
  return Buffer.concat([
    dump.subarray(0, opening.start),
    dump.subarray(opening.end, closing.start),
    dump.subarray(closing.end),
  ])
}

/** A dump replay, ready to run. */
export interface DumpReplay {
  readonly argv: readonly ['psql', ...args: readonly string[]]
  readonly script: Uint8Array
  /** The advisory lock its transaction holds until it ends, a PostgreSQL `bigint`. */
  readonly lock: string
}

/** Refuses to go on unless the script's last line ran in this same transaction. */
const refuseUnlessWhole = (key: string): string =>
  `DO $$ BEGIN IF pg_catalog.current_setting('sovrium.whole', true) IS DISTINCT FROM '${key}' THEN RAISE EXCEPTION 'the dump did not arrive whole'; END IF; END $$`

/**
 * The call that replays `dump`, in one transaction that stops at the first
 * error. It first prints the number of its transaction, under a lock that lasts
 * as long. The mode is opened and closed around the script, not in it, so no line
 * of the script comes before it. With `replace`, the app's own objects are
 * dropped first. `address` is given to `psql` as it is.
 */
export const dumpReplay = (address: string, dump: Uint8Array, replace: boolean): DumpReplay => {
  const key = randomBytes(32).toString('hex')
  const whole = randomBytes(32).toString('hex')
  const lock = randomBytes(8).readBigInt64BE().toString()
  const sql = withoutItsOwnPair(dump)
  return {
    argv: [
      'psql',
      '--no-psqlrc',
      '--single-transaction',
      '--set=ON_ERROR_STOP=1',
      `--command=SELECT 'sovrium-replay ' || pg_catalog.txid_current() FROM pg_catalog.pg_advisory_xact_lock('${lock}'::bigint)`,
      `--command=\\restrict ${key}`,
      '--file=-',
      `--command=\\unrestrict ${key}`,
      `--command=${refuseUnlessWhole(whole)}`,
      `--dbname=${address}`,
    ],
    script: Buffer.concat([
      replace ? withAppObjectsReplaced(sql) : sql,
      Buffer.from(`\nSELECT pg_catalog.set_config('sovrium.whole', '${whole}', true);\n`),
    ]),
    lock,
  }
}
