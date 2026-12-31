/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Layer } from 'effect'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import {
  StorageError,
  StorageService,
  UNATTRIBUTED_BUCKET,
} from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { createRunWrittenFiles, RUN_BYTES } from './run-written-files'
import { gatedFileList } from './starter-file-list'
import type { ActionOutcome, AutomationContext } from './shared'
import type { App } from '@/domain/models/app'

/**
 * A hand-started `file/list` reads the store a page at a time, judges each page
 * with ONE catalog read, and stops at the page that fills its `limit`. The
 * read counts are not observable end to end, so they are pinned here.
 */

const app: App = { name: 'staff-desk', tables: [] }

const PAGE = 5
const PAGES = 5

/**
 * A store of five pages under `handover/`: the first page holds files in a
 * bucket no configuration declares (which serves no one), every later page
 * files no bucket records, which the run reaches because it wrote them.
 */
const pagedStore = (
  options: {
    readonly catalogDown?: boolean
    readonly ignoresCursor?: boolean
    readonly rewindsAfterPage?: number
  } = {}
) => {
  const keys = Array.from(
    { length: PAGE * PAGES },
    (_, n) => `handover/${String(n).padStart(3, '0')}.txt`
  )
  const refused = new Set(keys.slice(0, PAGE))
  const writtenFiles = createRunWrittenFiles()
  keys.slice(PAGE).forEach((key) => writtenFiles.record(UNATTRIBUTED_BUCKET, key, RUN_BYTES))
  /** A run a member started by hand, judged with nobody signed in behind it. */
  const handStarted: AutomationContext = {
    name: 'list-handover',
    id: 'a-1',
    startedByHand: true,
    writtenFiles,
  }
  const reads = { pages: 0, catalog: 0 }
  const layer = Layer.succeed(
    StorageService,
    StorageService.of({
      fileUnderOrganization: () => Effect.die('unexpected fileUnderOrganization'),
      upload: () => Effect.die('unexpected upload'),
      downloadBounded: () => Effect.die('unexpected downloadBounded'),
      delete: () => Effect.die('unexpected delete'),
      deleteUncataloguedBytes: () => Effect.die('unexpected deleteUncataloguedBytes'),
      getSignedUrl: () => Effect.die('unexpected getSignedUrl'),
      getMetadata: () => Effect.die('a page is judged in one catalog read, never key by key'),
      objectIdentity: () => Effect.die('unexpected objectIdentity'),
      hashObject: () => Effect.die('unexpected hashObject'),
      statObject: () => Effect.die('unexpected statObject'),
      findOtherSpelling: () => Effect.die('unexpected findOtherSpelling'),
      list: () => Effect.die('a hand-started listing never reads the whole prefix'),
      listPage: ({ after }) =>
        Effect.sync(() => {
          reads.pages += 1
          // A store that ignores the cursor hands back the first page every time.
          // A store that rewinds goes back to the start once it has served that many pages.
          const rewinds =
            options.rewindsAfterPage !== undefined && reads.pages > options.rewindsAfterPage
          const start =
            after === undefined || options.ignoresCursor === true || rewinds
              ? 0
              : keys.indexOf(after) + 1
          const page = keys.slice(start, start + PAGE)
          return { keys: page, after: start + PAGE < keys.length ? page.at(-1) : undefined }
        }),
      catalogBuckets: (page) =>
        options.catalogDown === true
          ? Effect.fail(new StorageError({ cause: 'the catalog is down' }))
          : Effect.sync(() => {
              reads.catalog += 1
              return new Map(
                page.filter((key) => refused.has(key)).map((key) => [key, 'payroll'] as const)
              )
            }),
      catalogFacts: () => Effect.die('unexpected catalogFacts'),
      getTotalBytes: Effect.die('unexpected getTotalBytes'),
    })
  )
  return { keys, reads, layer, handStarted }
}

const listAs = (
  automation: AutomationContext,
  props: Readonly<Record<string, unknown>>,
  layer: Layer.Layer<StorageService>
): Promise<ActionOutcome> => {
  const declared = gatedFileList(
    { name: 'list', type: 'file', operator: 'list', props },
    app,
    automation
  )
  // `ActionHandler` declares every port a handler might need; a run with no
  // signed-in starter reads no role, so only the store is provided. An
  // unprovided tag dies at runtime, so a wrong narrowing fails the test.
  // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- deliberate harness narrowing, see above
  const program = declared as Effect.Effect<
    ActionOutcome,
    never,
    StorageService | OrganizationBoundary
  >
  return Effect.runPromise(program.pipe(Effect.provide(layer), withinReach(NEUTRAL_REACH)))
}

describe('file/list in a hand-started run — paged, and stopped once its limit is filled', () => {
  test('a limit filled on the second page reads two pages and the catalog twice', async () => {
    const { keys, reads, layer, handStarted } = pagedStore()

    const outcome = await listAs(handStarted, { prefix: 'handover/', limit: 3 }, layer)

    expect(outcome).toEqual({
      status: 'success',
      output: { files: keys.slice(PAGE, PAGE + 3).map((key) => ({ key })) },
    })
    expect(reads).toEqual({ pages: 2, catalog: 2 })
  })

  test('with no limit every page is read, and every reachable key listed in order', async () => {
    const { keys, reads, layer, handStarted } = pagedStore()

    const outcome = await listAs(handStarted, { prefix: 'handover/' }, layer)

    expect(outcome).toEqual({
      status: 'success',
      output: { files: keys.slice(PAGE).map((key) => ({ key })) },
    })
    expect(reads).toEqual({ pages: PAGES, catalog: PAGES })
  })

  test('a catalog that cannot be read leaves its page out, never shows it unjudged', async () => {
    const { layer, handStarted } = pagedStore({ catalogDown: true })

    const outcome = await listAs(handStarted, { prefix: 'handover/', limit: 2 }, layer)

    expect(outcome).toEqual({ status: 'success', output: { files: [] } })
  })

  test('a store that hands back the cursor it was given fails the listing, never loops', async () => {
    const { reads, layer, handStarted } = pagedStore({ ignoresCursor: true })

    const outcome = await listAs(handStarted, { prefix: 'handover/', limit: 2 }, layer)

    expect(outcome).toEqual({
      status: 'success',
      output: { error: 'failed to list files under handover/' },
    })
    expect(reads.pages).toBe(2)
  })

  test('a store whose cursor steps back to an earlier page fails the listing, never cycles', async () => {
    const { reads, layer, handStarted } = pagedStore({ rewindsAfterPage: 2 })

    const outcome = await listAs(handStarted, { prefix: 'handover/' }, layer)

    expect(outcome).toEqual({
      status: 'success',
      output: { error: 'failed to list files under handover/' },
    })
    expect(reads.pages).toBe(3)
  })
})
