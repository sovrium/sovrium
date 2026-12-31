/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The builder's transcript: one JSON line per event of a
 * request, in the folder the desktop app names in `hello`, never inside the
 * app's folder, so it reaches no export, bundle or report. A folder that leads
 * there through a link counts as inside: links are followed before the two
 * are compared. The folder is readable by the person alone (0700) and so is
 * each file in it (0600), whatever modes it was created with.
 *
 * Every text is redacted with the engine's credential shapes before it is
 * written (`CODE_TOKEN_SHAPES`): a key pasted into a message reaches no file.
 * Neither a provider key nor a consent token is ever handed to this module.
 *
 * Lines older than 90 days are dropped when the builder starts. A request the
 * desktop left mid-way is written as `interrupted`, and listed the next time
 * the builder starts for the app, once (`reported`).
 */

import { appendFile, chmod, mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { redactStringContent } from '@/domain/models/import/code-credential-redaction-service'

/** How long a transcript line is kept, and a change's way back beside it. */
export const KEEP_MS = 90 * 24 * 60 * 60 * 1000

const FILE_NAME = 'transcript.jsonl'

/** One line of the transcript. */
export interface TranscriptEntry {
  readonly type: string
  readonly turnId?: string | undefined
  readonly text?: string | undefined
  readonly done?: ReadonlyArray<string> | undefined
  readonly notDone?: ReadonlyArray<string> | undefined
  /** Where the AI that said it answers (`providerPlaceOf`, a kind and an origin), on its words. */
  readonly place?: string | undefined
  /** On a change card: the page it is seen on. */
  readonly show?: string | undefined
  /** On a change card: the change, the line History lists it on. */
  readonly changeId?: string | undefined
  /** On a change card an earlier version wrote: what it kept before the whole request. */
  readonly checkpointId?: string | undefined
}

/** A request the desktop left mid-way, as the next start lists it. */
export interface InterruptedRequest {
  readonly turnId: string
  readonly done: ReadonlyArray<string>
  readonly notDone: ReadonlyArray<string>
}

/** Text with every credential shape removed. */
export const redact = (text: string): string => redactStringContent(text).code

/** Whether `dir` is the app's folder or inside it, where no transcript may go. */
export const isInsideFolder = (dir: string, folder: string): boolean => {
  const inside = relative(resolve(folder), resolve(dir))
  return inside === '' || (!inside.startsWith('..') && !isAbsolute(inside))
}

/** Where `path` really is: its nearest existing folder with every link followed, then the rest. */
const realLocation = async (path: string): Promise<string> => {
  const absolute = resolve(path)
  const real = await realpath(absolute).catch(() => undefined)
  if (real !== undefined) return real
  const parent = dirname(absolute)
  return parent === absolute ? absolute : join(await realLocation(parent), basename(absolute))
}

/** Whether `dir` is, or leads by a link to, the app's folder or a folder inside it. */
export const leadsInsideFolder = async (dir: string, folder: string): Promise<boolean> =>
  isInsideFolder(dir, folder) || isInsideFolder(await realLocation(dir), await realLocation(folder))

/** Readable and writable by the person alone. */
const OWNER_ONLY_DIR = 0o700
const OWNER_ONLY_FILE = 0o600

const redactEntry = (entry: TranscriptEntry): TranscriptEntry => ({
  ...entry,
  ...(entry.text === undefined ? {} : { text: redact(entry.text) }),
  ...(entry.done === undefined ? {} : { done: entry.done.map(redact) }),
  ...(entry.notDone === undefined ? {} : { notDone: entry.notDone.map(redact) }),
})

/** One stored line: an entry and when it was written. */
export interface StoredLine extends TranscriptEntry {
  readonly at: string
}

const readLines = async (path: string): Promise<readonly StoredLine[]> => {
  const text = await readFile(path, 'utf-8').catch(() => '')
  return text
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => parseJsonText(line))
    .filter(
      (value): value is StoredLine =>
        typeof value === 'object' &&
        value !== null &&
        typeof (value as Record<string, unknown>)['at'] === 'string' &&
        typeof (value as Record<string, unknown>)['type'] === 'string'
    )
}

const strings = (value: unknown): ReadonlyArray<string> =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** The transcript of one app's window. */
export interface Transcript {
  readonly append: (entry: TranscriptEntry) => Promise<void>
  /** The requests left mid-way and not yet listed; listing them marks them listed. */
  readonly takeInterrupted: () => Promise<ReadonlyArray<InterruptedRequest>>
  /** Every line kept, oldest first, as stored (redacted). */
  readonly lines: () => Promise<readonly StoredLine[]>
}

/** Open the transcript in `dir`, dropping what is older than 90 days. */
export const openTranscript = async (dir: string, now: number): Promise<Transcript> => {
  await mkdir(dir, { recursive: true, mode: OWNER_ONLY_DIR })
  await chmod(dir, OWNER_ONLY_DIR)
  const path = join(dir, FILE_NAME)
  const kept = (await readLines(path)).filter((line) => now - Date.parse(line.at) < KEEP_MS)
  await writeFile(path, kept.map((line) => `${JSON.stringify(line)}\n`).join(''), {
    encoding: 'utf-8',
    mode: OWNER_ONLY_FILE,
  })
  await chmod(path, OWNER_ONLY_FILE)
  const append = async (entry: TranscriptEntry): Promise<void> =>
    appendFile(
      path,
      `${JSON.stringify({ at: new Date().toISOString(), ...redactEntry(entry) })}\n`,
      { encoding: 'utf-8', mode: OWNER_ONLY_FILE }
    )
  return {
    append,
    lines: async () => readLines(path),
    takeInterrupted: async () => {
      const lines = await readLines(path)
      const reported = new Set(
        lines.filter((line) => line.type === 'reported').map((line) => line.turnId)
      )
      const left = lines
        .filter((line) => line.type === 'interrupted' && line.turnId !== undefined)
        .filter((line) => !reported.has(line.turnId))
        .map((line) => ({
          turnId: line.turnId as string,
          done: strings(line.done),
          notDone: strings(line.notDone),
        }))
      await Promise.all(left.map(async (item) => append({ type: 'reported', turnId: item.turnId })))
      return left
    },
  }
}
