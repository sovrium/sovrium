/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files a run with a write journal (`onFailure: rollback`) replaced on a
 * record. Undone, the record names them again, so none goes while the run may
 * still give them back: the step lists them in the journal entry of its write,
 * with whose right their removal asks, and they are removed once the run's
 * writes are kept for good (its end, a cancel, a refusal, a `flow/commit`).
 *
 * They are read before the journal goes and removed after. A journal that did
 * not go (another server took the run) still names each of them, so nothing is
 * removed; a server stopped between the two leaves them stored.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import {
  OrganizationBoundary,
  withinReach,
} from '@/application/ports/services/organization-boundary'
import {
  removeFilesLetGo,
  type FileRemovalRight,
} from '@/application/use-cases/buckets/remove-files-let-go'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { logError } from '@/infrastructure/logging/logger'
import type { RunWriteJournalMethods } from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { JudgedFile } from '@/application/use-cases/buckets/stored-file-removal-right'
import type { App } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'

/** A file a step replaced on a record, and whose right its removal asks. */
export interface ReplacedFile extends JudgedFile {
  readonly right: FileRemovalRight
}

/** The right an entry lists for a file, or `undefined` when it is none a replacing step asks. */
const rightOf = (value: unknown): FileRemovalRight | undefined => {
  if (!isRecord(value)) return undefined
  const { asks, because, userId } = value
  if (asks === 'person') {
    return { asks, userId: typeof userId === 'string' ? userId : undefined }
  }
  return asks === 'nobody' && (because === 'unattended-run' || because === 'stored-by-this-run')
    ? { asks, because }
    : undefined
}

/** The replaced files one journal entry lists, keeping only well-formed ones. */
export const replacedFilesIn = (previous: string): readonly ReplacedFile[] => {
  const entry = parseJsonText(previous)
  if (!isRecord(entry) || !Array.isArray(entry['filesLetGo'])) return []
  return entry['filesLetGo'].flatMap((file: unknown) => {
    if (!isRecord(file)) return []
    const { key, bucket } = file
    const right = rightOf(file['right'])
    return typeof key === 'string' && typeof bucket === 'string' && right !== undefined
      ? [{ key, bucket, right }]
      : []
  })
}

/** Every file the run's journal says it replaced; none when the journal cannot be read. */
const replacedFilesOf = (
  store: Pick<RunWriteJournalMethods, 'listRunWrites'>,
  runId: string
): Effect.Effect<readonly ReplacedFile[]> =>
  store.listRunWrites({ runId, replacingFiles: true }).pipe(
    Effect.map((entries) => entries.flatMap(({ previous }) => replacedFilesIn(previous))),
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[automation] the files a run replaced could not be read; they stay', cause, {
          'sovrium.automation.run_id': runId,
        })
      )
    ),
    // effect-swallow: the run ends as it would; its replaced files stay stored, logged just above.
    Effect.orElseSucceed(() => [])
  )

/**
 * Run `keeping`, the act that keeps the run's writes and deletes its journal,
 * then remove the files the run had replaced, each one kept while anything
 * still names it or the person who started the run may not delete it. `wrote`
 * says where the run wrote, for a road ending it from elsewhere (staff cancelling
 * the run of an organisation); it is read first, since `keeping` may drop the run.
 */
export const removingReplacedFiles = Effect.fn('automations.removing-replaced-files')(function* <
  A,
  E,
  R,
  W = never,
>(
  run: {
    readonly app: App
    readonly runId: string
    readonly store: Pick<RunWriteJournalMethods, 'listRunWrites'>
    readonly wrote?: Effect.Effect<OrganizationReach, never, W>
  },
  keeping: Effect.Effect<A, E, R>
) {
  const { app, wrote } = run
  const replaced = yield* replacedFilesOf(run.store, run.runId)
  if (replaced.length === 0) return yield* keeping
  const reach = wrote === undefined ? yield* OrganizationBoundary : yield* wrote
  const kept = yield* keeping
  yield* Effect.forEach(
    replaced,
    ({ key, bucket, right }) => removeFilesLetGo({ app, files: [{ key, bucket }], right }),
    { discard: true }
  ).pipe(withinReach(reach))
  return kept
})

/**
 * Write the end of a run through `ending`; when that end keeps the run's
 * writes, the files they replaced go after it ({@link removingReplacedFiles}).
 * A run without a journal, a pause and an undone run read nothing more.
 */
export const endingRun = Effect.fn('automations.ending-run')(function* <A, E, R>(
  run: {
    readonly app: App
    readonly finalise: { readonly runId: string; readonly forgetsWrites?: unknown }
  },
  ending: Effect.Effect<A, E, R>
) {
  const { app, finalise } = run
  if (finalise.forgetsWrites === undefined) return yield* ending
  const store = yield* AutomationRunRepository
  return yield* removingReplacedFiles({ app, runId: finalise.runId, store }, ending)
})
