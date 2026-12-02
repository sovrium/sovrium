/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Looking a new password up in the operator's breach list
 * (`rejectBreachedPasswords`), and probing that list at boot.
 *
 * The list is in the Pwned Passwords format: one `SHA1:count` line per
 * password, ordered by hash, any letter case. SHA-1 here is the LIST's own
 * format, the key it is published under, never how Sovrium stores a password
 * (that is the auth library's slow hash): the SHA-1 below is computed only to
 * be looked up, and is never stored, logged, audited, traced or sent whole.
 *
 *  - A FILE is searched by bisection over its byte offsets, reading at most
 *    {@link PROBE_BYTES} per step and one bounded window at the end: never
 *    loaded whole, whatever its size.
 *  - A RANGE service receives the first five characters of the SHA-1, and
 *    nothing else, asking for padding (`Add-Padding: true`, so the answer's
 *    size says nothing of the prefix), through the outbound guard
 *    (`guardedFetch`: the egress allow-list and proxy), within three seconds,
 *    no redirect followed, at most {@link RANGE_BODY_MAX_BYTES} read. Padding
 *    lines carry a count of 0 and are not breaches.
 *
 * A list that cannot be read, or a service that does not answer as expected,
 * yields `unavailable`, which refuses the password: never `clear`. The warning
 * logged names the variable, never the password, its hash or the prefix.
 */

import {
  BREACHED_PASSWORDS_FILE_VAR,
  BREACHED_PASSWORDS_RANGE_URL_VAR,
  breachListOf,
  type BreachList,
} from '@/domain/models/process-env/breached-passwords'
import { guardedFetch } from '@/infrastructure/egress/guarded-fetch'
import { logWarning } from '@/infrastructure/logging/logger'
import type { BreachVerdict } from '@/domain/models/app/auth/breached-password-service'

/** Bytes read at each bisection step: more than one whole line. */
const PROBE_BYTES = 256

/** The window bisection stops at, then scanned line by line. */
const SCAN_WINDOW_BYTES = 4096

/** The longest answer a range service may send: padded, it is a few hundred lines. */
const RANGE_BODY_MAX_BYTES = 256 * 1024

/** The deadline of one range lookup. */
const RANGE_TIMEOUT_MS = 3000

/** How many lines of the file the boot reads to check its order. */
const SAMPLE_BYTES = 64 * 1024

const HASH_LINE = /^([0-9A-Fa-f]{40}):(\d+)\s*$/

/** The SHA-1 of a password, in capitals: the breach list's key (see the module note). */
const listKeyOf = (password: string): string =>
  new Bun.CryptoHasher('sha1').update(password).digest('hex').toUpperCase()

/** Read `[start, end)` of the file as text. */
const readRange = (path: string, start: number, end: number): Promise<string> =>
  Bun.file(path).slice(start, end).text()

/** The hash of the first whole line starting at or after `offset`, with that line's start. */
const lineAfter = async (
  path: string,
  offset: number,
  size: number
): Promise<{ readonly start: number; readonly hash: string } | undefined> => {
  const chunk = await readRange(path, offset, Math.min(size, offset + PROBE_BYTES))
  const newline = offset === 0 ? -1 : chunk.indexOf('\n')
  if (offset !== 0 && newline === -1) return undefined
  const rest = chunk.slice(newline + 1)
  const hash = rest.slice(0, 40).toUpperCase()
  return hash.length === 40 ? { start: offset + newline + 1, hash } : undefined
}

/** Whether the line holding `hash` in `text` names a count above zero. */
const holds = (text: string, hash: string): boolean =>
  text.split('\n').some((line) => {
    const match = HASH_LINE.exec(line.trim())
    return match?.[1]?.toUpperCase() === hash && Number(match[2]) > 0
  })

/** Narrow `[low, high)` around `hash` by bisection, one bounded read per step. */
const narrow = async (
  target: { readonly path: string; readonly hash: string; readonly size: number },
  low: number,
  high: number
): Promise<{ readonly low: number; readonly high: number }> => {
  const { path, hash, size } = target
  if (high - low <= SCAN_WINDOW_BYTES) return { low, high }
  const middle = Math.floor((low + high) / 2)
  const line = await lineAfter(path, middle, size)
  if (line === undefined || line.hash > hash) return narrow(target, low, middle)
  if (line.hash < hash) return narrow(target, line.start, high)
  return { low: line.start, high: Math.min(size, line.start + PROBE_BYTES) }
}

/** Whether the breach file at `path` holds `hash`. Rejects when the file cannot be read. */
export const fileHolds = async (path: string, hash: string): Promise<boolean> => {
  const { size } = Bun.file(path)
  const window = await narrow({ path, hash, size }, 0, size)
  const text = await readRange(path, window.low, Math.min(size, window.high + PROBE_BYTES))
  return holds(text, hash)
}

/**
 * The address of the range holding `prefix`: the service's address read with a
 * trailing slash whether or not the operator wrote one.
 */
export const rangeAddressOf = (url: string, prefix: string): string =>
  `${url.endsWith('/') ? url : `${url}/`}${prefix}`

/**
 * Whether the range service at `url` lists `hash`, sending it the first five
 * characters only. Rejects on any answer that is not a readable list.
 */
export const rangeHolds = async (url: string, hash: string): Promise<boolean> => {
  const sent = await guardedFetch(
    rangeAddressOf(url, hash.slice(0, 5)),
    { method: 'GET', headers: { 'Add-Padding': 'true', accept: 'text/plain' } },
    {
      timeoutMs: RANGE_TIMEOUT_MS,
      maxBodyBytes: RANGE_BODY_MAX_BYTES,
      followRedirects: false,
      wholeDeadline: true,
    }
  )
  if (!sent.ok) throw new Error(sent.message)
  const { response } = sent
  if (response.status !== 200 || response.truncated) {
    throw new Error(`the range service answered ${String(response.status)}`)
  }
  const suffix = hash.slice(5)
  return new TextDecoder()
    .decode(response.body)
    .split('\n')
    .some((line) => {
      const [lineSuffix, count] = line.trim().split(':')
      return lineSuffix?.toUpperCase() === suffix && Number(count) > 0
    })
}

const variableOf = (list: BreachList): string =>
  list.kind === 'file' ? BREACHED_PASSWORDS_FILE_VAR : BREACHED_PASSWORDS_RANGE_URL_VAR

/** Look `password` up in `list`. Any failure is `unavailable`, never `clear`. */
export const lookUpPassword = async (
  list: BreachList,
  password: string
): Promise<BreachVerdict> => {
  const hash = listKeyOf(password)
  try {
    const held =
      list.kind === 'file' ? await fileHolds(list.path, hash) : await rangeHolds(list.url, hash)
    return held ? 'breached' : 'clear'
  } catch {
    // Swallowed on purpose, and fail closed: the password is refused as
    // unchecked. The cause may quote the address it reached, never the
    // password, so only the variable is named.
    logWarning('[auth] the breach list could not be read; the password was refused', {
      source: variableOf(list),
    })
    return 'unavailable'
  }
}

/**
 * The check `rejectBreachedPasswords` runs on a new password, over the list
 * the environment names; `unavailable` when it names none (the boot refuses
 * that case first).
 */
export const breachedPasswordCheckOf =
  (env: Readonly<Record<string, string | undefined>>) =>
  (password: string): Promise<BreachVerdict> => {
    const list = breachListOf(env)
    return list === undefined ? Promise.resolve('unavailable') : lookUpPassword(list, password)
  }

/** Whether the sample's lines are breach-list lines in ascending hash order. */
const orderedSample = (sample: string, whole: boolean): boolean => {
  const lines = sample.split('\n')
  // A sample cut mid-file ends on a partial line, which is not read.
  const complete = (whole ? lines : lines.slice(0, -1)).map((line) => line.trim()).filter(Boolean)
  const hashes = complete.map((line) => HASH_LINE.exec(line)?.[1]?.toUpperCase())
  if (hashes.length === 0 || hashes.some((hash) => hash === undefined)) return false
  return hashes.every((hash, index) => index === 0 || (hashes[index - 1] ?? '') <= (hash ?? ''))
}

/**
 * The boot's refusal for a breach FILE that cannot serve: missing, unreadable,
 * or not ordered by hash, read on a bounded sample at its start. `undefined`
 * when it serves, and for a range service (probed by the environment check).
 */
export const breachFileRefusal = async (
  env: Readonly<Record<string, string | undefined>>
): Promise<string | undefined> => {
  const list = breachListOf(env)
  if (list?.kind !== 'file') return undefined
  try {
    const file = Bun.file(list.path)
    if (!(await file.exists()) || file.size === 0) {
      return `${BREACHED_PASSWORDS_FILE_VAR} names no readable breach list: the file is missing or empty.`
    }
    const sample = await readRange(list.path, 0, Math.min(file.size, SAMPLE_BYTES))
    return orderedSample(sample, file.size <= SAMPLE_BYTES)
      ? undefined
      : `${BREACHED_PASSWORDS_FILE_VAR} names a file that is not a breach list ordered by hash (one SHA-1:count line per password, in ascending order).`
  } catch {
    return `${BREACHED_PASSWORDS_FILE_VAR} names a file that cannot be read.`
  }
}
