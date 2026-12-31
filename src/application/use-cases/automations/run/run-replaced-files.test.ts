/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files a run replaced leave after the act that keeps its writes, never
 * before it, and stay when that act fails.
 */

import { describe, expect, test } from 'bun:test'
import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { StorageService } from '@/application/ports/services/storage-service'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { endingRun, replacedFilesIn } from './run-replaced-files'
import type { App } from '@/domain/models/app'

const app = {
  name: 'agency',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'contracts' }],
} as unknown as App

const unattended = { asks: 'nobody', because: 'unattended-run' } as const
const old = { key: 'old.pdf', bucket: 'contracts', right: unattended }

/** The journal text of a write that replaced `files`. */
const entry = (files: unknown): string =>
  JSON.stringify({ before: { contract: 'old.pdf' }, after: {}, filesLetGo: files })

describe('replacedFilesIn', () => {
  test('reads each file with the right its removal asks', () => {
    const hers = { ...old, right: { asks: 'person', userId: 'anna' } }
    expect(replacedFilesIn(entry([old, hers]))).toEqual([old, hers] as never)
    // A run nobody signed in started asks a person who is none: nothing is removed for her.
    expect(replacedFilesIn(entry([{ ...old, right: { asks: 'person' } }]))).toEqual([
      { ...old, right: { asks: 'person', userId: undefined } },
    ])
  })

  test('an entry of an older version lists none, nor does a file with no right', () => {
    expect(replacedFilesIn(JSON.stringify({ before: {}, after: {} }))).toEqual([])
    expect(replacedFilesIn('not json')).toEqual([])
    const odd = [{ key: 'a.pdf', bucket: 'contracts' }, { ...old, right: { asks: 'nobody' } }, 1]
    expect(replacedFilesIn(entry(odd))).toEqual([])
  })
})

/** End a run whose journal lists `old`, through an ending that `keeps` its writes or fails. */
const ended = async (run: { readonly forgetsWrites?: unknown; readonly fails?: boolean }) => {
  const happened: string[] = []
  const ending = Effect.suspend(() => {
    happened.push('ended')
    return run.fails === true ? Effect.fail('another server took the run') : Effect.succeed('done')
  })
  const { forgetsWrites } = run
  const result = await Effect.runPromise(
    Effect.result(endingRun({ app, finalise: { runId: 'run-1', forgetsWrites } }, ending)).pipe(
      Effect.provideService(
        AutomationApprovalRepository,
        {} as AutomationApprovalRepository['Service']
      ),
      Effect.provideService(AutomationRunRepository, {
        listRunWrites: (asked: { readonly replacingFiles?: boolean }) => {
          happened.push(asked.replacingFiles === true ? 'read the journal' : 'read every write')
          return Effect.succeed([{ previous: entry([old]) }])
        },
      } as unknown as AutomationRunRepository['Service']),
      Effect.provideService(TableRepository, {
        settleRemovedFiles: () => Effect.void,
        removeFileUnlessNamed: (_app: App, { key }: { readonly key: string }) => {
          happened.push(`removed ${key}`)
          return Effect.succeed('removed')
        },
      } as unknown as TableRepository['Service']),
      Effect.provideService(StorageService, {} as StorageService['Service']),
      Effect.provideService(AuthRepository, {} as AuthRepository['Service']),
      Effect.provideService(DataSourceRepository, {} as DataSourceRepository['Service']),
      Effect.provideService(
        SignatureRequestRepository,
        {} as SignatureRequestRepository['Service']
      ),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { happened, result }
}

describe('endingRun', () => {
  test('an end that keeps the writes: the replaced file goes after it', async () => {
    const { happened, result } = await ended({ forgetsWrites: true })
    expect(happened).toEqual(['read the journal', 'ended', 'removed old.pdf'])
    expect(result).toMatchObject({ _tag: 'Success', success: 'done' })
  })

  test('an end that is not written removes nothing, and fails as it did', async () => {
    const { happened, result } = await ended({ forgetsWrites: true, fails: true })
    expect(happened).toEqual(['read the journal', 'ended'])
    expect(result).toMatchObject({ _tag: 'Failure', failure: 'another server took the run' })
  })

  test('a pause, an undone run and a run with no journal read nothing more', async () => {
    expect((await ended({})).happened).toEqual(['ended'])
  })
})
