/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Putting an earlier state of the app's files back, all of it or none: what
 * going back in the History tab of a builder window writes, through the guarded
 * writer. It is judged first (`judgeBack`), so the person is asked only about a
 * going back that can be made.
 */

import { createHash } from 'node:crypto'
import {
  writeBackWithData,
  type FilesPutBack,
  type TakenByWrite,
  type ValuesToPutBack,
} from './app-prelude-dropped-data'
import { pathsToPutBack, type AppFiles } from './assist-history-files'
import { writeContextOf } from './mcp-apps-write-context'
import { DATABASE_REFUSAL_MARK } from './mcp-config-write-boot-checks'
import {
  answerInsteadOfWriting,
  writeConfigFiles,
  type FilesWriteRequest,
  type FilesWritten,
} from './mcp-config-write-files'
import { isHeldWrite, type HeldWrite, type HeldWriteContext } from './mcp-config-write-hold'
import { putBack } from './mcp-config-write-put-back'
import type { PutBack } from './assist-history-created'
import type { MadeFiles } from './config-history-versions'
import type { ServedApp } from './mcp-apps-list'
import type { PlannedFile } from './mcp-config-write-plan'

/**
 * Why a write back does not happen: the person's yes it needs first, or a
 * refusal, the database's own when the records it holds do not fit the app put
 * back.
 */
export type NotWritten =
  | { readonly kind: 'held'; readonly held: HeldWrite }
  | { readonly kind: 'refused'; readonly byDatabase: boolean }

/** An earlier state put back over the app's files as they are now. */
export interface WriteBack {
  readonly now: AppFiles
  readonly earlier: PutBack
  /** Every detail the card of the going back covers: the writer refuses to let go of another. */
  readonly covered?: readonly string[] | undefined
}

/** A state put back: the values this write took itself, and those that went back in the records. */
export interface WrittenBack<Values> {
  readonly kind: 'written'
  readonly taken: TakenByWrite | undefined
  readonly returned: readonly Values[]
}

const digest = (text: string): string => createHash('sha256').update(text, 'utf-8').digest('hex')

/** The files putting `earlier` back over `now` writes, and those it takes away. */
export const plannedBack = (
  { files, removed }: Pick<PutBack, 'files' | 'removed'>,
  now: AppFiles
): readonly PlannedFile[] => {
  const heldNow = (path: string): string | undefined => {
    const text = now[path]
    return text === undefined ? undefined : digest(text)
  }
  return [
    ...pathsToPutBack(files, now).map((path) => ({
      path,
      expectedSha: heldNow(path),
      content: files[path] ?? '',
    })),
    ...removed
      .filter((path) => now[path] !== undefined)
      .map((path) => ({ path, expectedSha: heldNow(path), content: undefined })),
  ]
}

/** The project and the write, as the guarded writer takes them; nothing for an app with no config. */
const writeOf = (
  app: ServedApp,
  { now, earlier, covered }: WriteBack,
  consentedPlanHash: string | undefined
): { readonly context: HeldWriteContext; readonly request: FilesWriteRequest } | undefined =>
  app.configPath === undefined
    ? undefined
    : {
        context: {
          ...writeContextOf(app, app.configPath),
          consentedPlanHash,
          covered,
          askEvenWhenEmpty: true,
          desktop: true,
        },
        // The card of the going back counts all that goes: a detail that holds nothing goes unsaid.
        request: {
          files: plannedBack(earlier, now),
          made: earlier.made,
          acknowledgeDataLoss: true,
        },
      }

const notWrittenOf = ({
  outcome,
}: Extract<FilesWritten, { readonly kind: 'stopped' }>): NotWritten =>
  outcome.kind === 'result' && isHeldWrite(outcome.payload)
    ? { kind: 'held', held: outcome.payload }
    : {
        kind: 'refused',
        byDatabase: outcome.kind === 'refused' && outcome.message.includes(DATABASE_REFUSAL_MARK),
      }

/**
 * What putting `back` would meet, writing nothing: a refusal, a hold (any
 * write that lets anyone see a kind of thing, sends records out or changes what
 * runs by itself), or nothing when it can be written as it is.
 */
export const judgeBack = async (
  app: ServedApp,
  back: WriteBack
): Promise<NotWritten | undefined> => {
  const write = writeOf(app, back, undefined)
  if (write === undefined) return { kind: 'refused', byDatabase: false }
  if (write.request.files.length === 0) return undefined
  const stopped = await answerInsteadOfWriting(write.context, write.request)
  return stopped === undefined ? undefined : notWrittenOf(stopped)
}

/** The files `write` lands, and how they are taken away again when the app cannot run on them. */
const filesPutBack = (
  { context, request }: NonNullable<ReturnType<typeof writeOf>>,
  now: AppFiles,
  keepTaken: (taken: TakenByWrite) => Promise<void>
): FilesPutBack<NotWritten> => {
  const landed: { madeBefore: MadeFiles; holdsEarlier: boolean } = {
    madeBefore: {},
    holdsEarlier: false,
  }
  return {
    write: async () => {
      const keep = async (taken: TakenByWrite): Promise<void> => {
        landed.holdsEarlier = taken.holdsEarlier === true
        await keepTaken(taken)
      }
      const written = await writeConfigFiles({ ...context, keepTaken: keep }, request)
      if (written.kind === 'stopped') return notWrittenOf(written)
      landed.madeBefore = written.madeBefore
      return undefined
    },
    takeBack: async () => {
      const changes = request.files.map(({ path, content }) => ({
        path,
        before: now[path],
        after: content,
      }))
      const held = await putBack(context, { changes, madeBefore: landed.madeBefore })
      return held === 'previous' ? { kind: 'refused', byDatabase: false } : undefined
    },
    holdsEarlier: () => landed.holdsEarlier,
  }
}

/**
 * Put `back`, the files created since taken away with it: refused when one
 * changed since it was read or when the app cannot run on them, held
 * unless `consentedPlanHash` is the hold the person allowed. What it takes is
 * handed to `starting` just before the files are written. Written, `values`,
 * which the changes since had taken, go back in the records; with no file left
 * to write, as after a going back that was cut short, they still do.
 */
export const writeBack = async <Values extends ValuesToPutBack>(
  app: ServedApp,
  back: WriteBack & { readonly values: readonly Values[] },
  consentedPlanHash: string | undefined,
  starting: (taken: TakenByWrite) => Promise<void>
): Promise<NotWritten | WrittenBack<Values>> => {
  const write = writeOf(app, back, consentedPlanHash)
  if (write === undefined) return { kind: 'refused', byDatabase: false }
  const kept: { taken: TakenByWrite | undefined } = { taken: undefined }
  const keepTaken = async (taken: TakenByWrite): Promise<void> => {
    kept.taken = taken
    await starting(taken)
  }
  const files =
    write.request.files.length === 0 ? undefined : filesPutBack(write, back.now, keepTaken)
  const done = await writeBackWithData(write.context, back.values, files)
  return 'stopped' in done
    ? done.stopped
    : { kind: 'written', taken: kept.taken, returned: done.returned }
}
