/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { StorageService } from '@/application/ports/services/storage-service'
import { bucketAdmitsStoredFiles } from '@/application/use-cases/buckets/file-rule-judgement'
import { isHeldToOrganization } from '@/domain/models/app/auth/organization-reach-service'
import { logError } from '@/infrastructure/logging/logger'
import { decodedHandler, type DecodedAction } from './decoded-handler'
import { listFilesUnder } from './file/ops'
import { FileListSettings } from './file/settings'
import { actionAttributes } from './shared'
import { isAskedOfItsFeature, ruledBucketOf } from './starter-file-condition'
import {
  starterMayReach,
  starterStanding,
  type StarterGateRequirements,
  type StarterStanding,
} from './starter-file-gate'
import type { ActionHandler, ActionOutcome, AutomationContext } from './shared'
import type { App } from '@/domain/models/app'

/**
 * `file/list` in a run someone started by hand: what its starter may reach,
 * and nothing else, judged by THE one decision of `starter-file-gate.ts`.
 *
 * The store is read a page at a time, each page judged with ONE catalog read,
 * and the walk stops at the page that fills `limit` with keys she may reach:
 * a limit of two behind a thousand keys she may not reach reads the pages that
 * hold them, never the whole prefix past them.
 */

type Storage = Effect.Success<typeof StorageService>

/** A `file/list` step, its settings decoded where it was dispatched. */
type FileListAction = DecodedAction<typeof FileListSettings>

/** How many keys one page of a hand-started listing reads. */
export const STARTER_LIST_PAGE = 1000

/**
 * The keys among one page the starter may reach, in order, judged with one
 * catalog read, then narrowed by each bucket's download condition with one
 * more read per bucket that states one ({@link conditionAdmitted}). A file a
 * feature of the engine keeps is left out: it is found from its record or its
 * run, never by asking that feature about each key of a page. A page
 * whose catalog rows cannot be read is left out whole: an unjudged key is never
 * shown.
 */
const reachableInPage = (
  storage: Storage,
  judge: { readonly app: App; readonly automation: AutomationContext },
  standing: Extract<StarterStanding, { readonly kind: 'judged' }>,
  keys: readonly string[]
) =>
  Effect.gen(function* () {
    const rows = yield* storage.catalogBuckets(keys)
    const env = yield* ProcessEnv
    const reached = keys
      .map((key) => ({ key, bucket: rows.get(key), recorded: rows.has(key) }))
      .filter((entry) => !isAskedOfItsFeature(judge.automation, entry))
      .filter((entry) => starterMayReach({ ...judge, env }, entry, standing))
    const admitted = yield* conditionAdmitted(judge, standing, reached)
    return reached.filter((entry) => admitted.has(entry.key)).map((entry) => entry.key)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[automations] a listing page could not be judged for its starter', cause)
      )
    ),
    // effect-swallow: an unreadable catalog leaves the page out, which only narrows the listing; logged just above.
    Effect.orElseSucceed((): readonly string[] => [])
  )

/**
 * The keys among `entries` the download condition of their bucket admits to
 * the starter: ONE catalogue read per bucket that states one. A file this run
 * wrote, a file in no bucket and a bucket with no condition are admitted.
 */
const conditionAdmitted = (
  judge: { readonly app: App; readonly automation: AutomationContext },
  standing: Extract<StarterStanding, { readonly kind: 'judged' }>,
  entries: readonly { readonly key: string; readonly bucket: string | undefined }[]
) =>
  Effect.gen(function* () {
    const { app, automation } = judge
    const ofOrganizations = isHeldToOrganization(yield* OrganizationBoundary)
    const ruled = (entry: { readonly key: string; readonly bucket: string | undefined }) =>
      ruledBucketOf(app, automation, entry, { action: 'download', ofOrganizations })
    const free = entries.filter((entry) => ruled(entry) === undefined).map((entry) => entry.key)
    const buckets = [...new Set(entries.map(ruled).filter((bucket) => bucket !== undefined))]
    const verdicts = yield* Effect.forEach(buckets, (bucket) => {
      const keys = entries.filter((entry) => ruled(entry) === bucket).map((entry) => entry.key)
      const caller = { app, bucket, userId: automation.userId, role: standing.caller?.role }
      return Effect.map(bucketAdmitsStoredFiles(caller, 'download', keys), (judged) =>
        keys.filter((key) => judged.get(key) === true)
      )
    })
    return new Set([...free, ...verdicts.flat()])
  })

/**
 * The keys under `prefix` the starter may reach, page after page, until
 * `limit` of them are found (every page when there is no limit). `found`
 * holds one array per page read, so the walk copies no key twice; the
 * cursor's `seen` holds every cursor the store has given.
 */
const walkPages = (
  storage: Storage,
  scope: {
    readonly judge: { readonly app: App; readonly automation: AutomationContext }
    readonly standing: Extract<StarterStanding, { readonly kind: 'judged' }>
    readonly prefix: string
    readonly limit: number | undefined
  },
  cursor: { readonly after: string | undefined; readonly seen: ReadonlySet<string> },
  found: readonly (readonly string[])[]
): Effect.Effect<readonly string[] | undefined, never, StarterGateRequirements> =>
  Effect.gen(function* () {
    const { after, seen } = cursor
    // effect-swallow: a page that cannot be read fails the listing as a whole, as a repeated cursor does; the cause is logged on the way.
    const listed = yield* Effect.result(
      storage.listPage({ prefix: scope.prefix, after, size: STARTER_LIST_PAGE }).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() =>
            logError('[automations] a listing page could not be read; the listing fails', cause, {
              'sovrium.storage.prefix': scope.prefix,
            })
          )
        )
      )
    )
    if (listed._tag === 'Failure') return undefined
    // A store that hands back a cursor it already gave — the last one, or one
    // many pages back — would be read forever: the listing fails. Repeats are
    // detected, not order: the database provider's key order is its
    // collation's, which need not be the byte order of the object stores.
    const next = listed.success.after
    if (next !== undefined && (next === after || seen.has(next))) {
      yield* Effect.sync(() =>
        logError('[automations] a listing page repeated its cursor', undefined, {
          'sovrium.storage.prefix': scope.prefix,
        })
      )
      return undefined
    }
    const page = yield* reachableInPage(storage, scope.judge, scope.standing, listed.success.keys)
    const pages = [...found, page]
    const total = pages.reduce((sum, keys) => sum + keys.length, 0)
    const filled = scope.limit !== undefined && total >= scope.limit
    if (filled || next === undefined) return pages.flat()
    return yield* walkPages(storage, scope, { after: next, seen: new Set([...seen, next]) }, pages)
  })

/** The listing of a judged run: its reachable keys, `limit` applied, or the listing error. */
const pagedListing = (
  action: FileListAction,
  judge: { readonly app: App; readonly automation: AutomationContext },
  standing: Extract<StarterStanding, { readonly kind: 'judged' }>
): Effect.Effect<ActionOutcome, never, StarterGateRequirements> =>
  Effect.gen(function* () {
    const { prefix, limit } = action.props
    const storage = yield* StorageService
    const keys = yield* walkPages(
      storage,
      { judge, standing, prefix, limit },
      { after: undefined, seen: new Set() },
      []
    )
    if (keys === undefined) {
      return { status: 'success', output: { error: `failed to list files under ${prefix}` } }
    }
    const listed = limit !== undefined ? keys.slice(0, limit) : keys
    return { status: 'success', output: { files: listed.map((key) => ({ key })) } } as const
  })

/**
 * `file/list` behind the gate: a run started by hand lists only the keys its
 * starter may reach, and `limit` counts those, never the keys left out, so a
 * prefix holding only refused files lists like one holding nothing. A run
 * whose gate is open lists as `listFilesUnder` does.
 *
 * Its settings are decoded before either road is taken (`decoded-handler.ts`):
 * a list outside them — a `limit` given as text by a code step, an agent or
 * an MCP client — is refused on the hand-started road as on the open one.
 */
export const gatedFileList: ActionHandler = decodedHandler(
  FileListSettings,
  (action, app, automation) =>
    Effect.gen(function* () {
      const standing = yield* starterStanding(app, automation)
      if (standing.kind === 'open') return yield* listFilesUnder(action, Effect.succeed)
      return yield* pagedListing(action, { app, automation }, standing)
    }).pipe(
      Effect.withSpan('automations.gated-file-list', { attributes: actionAttributes(action) })
    )
)
