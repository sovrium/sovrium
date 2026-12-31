/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A file another act let go is removed only when both answers are yes: the
 * person who acted may delete it, asked first, and nothing names it any more.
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
import { DatabaseError } from '@/domain/errors'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { removeFilesLetGo, removeFilesNobodyActedOn, removeThenSettle } from './remove-files-let-go'
import type { FileRemovalRight } from './remove-files-let-go'
import type { App } from '@/domain/models/app'

const app = {
  name: 'agency',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  buckets: [{ name: 'contracts' }],
} as unknown as App

const SIGNATURE = 'signature-evidence/r1/mark.png'
const file = (key: string) => ({ key, bucket: 'contracts' })

/** Let `keys` go; answers the keys whose removal was asked, and those whose variants were forgotten. */
const letGo = async (keys: readonly string[], right: FileRemovalRight) => {
  const asked: string[] = []
  const together: (readonly string[])[] = []
  const forgotten: string[] = []
  const settled: (readonly string[])[] = []
  const tables = {
    settleRemovedFiles: (gone: readonly string[]) =>
      Effect.sync(() => {
        // In one pass, once every file was asked about.
        expect(asked).toEqual([...new Set(keys)])
        settled.push(gone)
      }),
    removeFileUnlessNamed: (_app: App, { key }: { readonly key: string }) => {
      asked.push(key)
      if (key.startsWith('broken')) return Effect.fail(new DatabaseError('unreachable'))
      return Effect.succeed(key.startsWith('named') ? 'named' : 'removed')
    },
    removeFilesUnlessNamed: (_app: App, some: readonly { readonly key: string }[]) => {
      together.push(some.map(({ key }) => key))
      // One file that cannot be judged fails the question asked of them all.
      if (some.some(({ key }) => key.startsWith('broken'))) {
        return Effect.fail(new DatabaseError('unreachable'))
      }
      asked.push(...some.map(({ key }) => key))
      return Effect.succeed(some.map(({ key }) => (key.startsWith('named') ? 'named' : 'removed')))
    },
  } as unknown as TableRepository['Service']
  const storage = {
    catalogFacts: (names: readonly string[]) =>
      Effect.succeed(
        new Map(names.map((key) => [key, { contentType: 'x', size: 1, uploadedBy: 'anna' }]))
      ),
  } as unknown as StorageService['Service']
  const input = {
    app,
    files: keys.map(file),
    forgetDerivedVariants: (key: string) => void forgotten.push(key),
  }
  const program =
    right.asks === 'nobody'
      ? removeFilesNobodyActedOn({ ...input, right })
      : removeFilesLetGo({ ...input, right })
  await Effect.runPromise(
    program.pipe(
      Effect.provideService(TableRepository, tables),
      Effect.provideService(
        AutomationApprovalRepository,
        {} as AutomationApprovalRepository['Service']
      ),
      Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
      Effect.provideService(
        SignatureRequestRepository,
        {} as SignatureRequestRepository['Service']
      ),
      Effect.provideService(StorageService, storage),
      Effect.provideService(AuthRepository, {
        getUserRole: () => Effect.succeed('member'),
      } as unknown as AuthRepository['Service']),
      Effect.provideService(DataSourceRepository, {} as DataSourceRepository['Service']),
      withinReach(NEUTRAL_REACH)
    )
  )
  return { asked, together, forgotten, settled }
}

describe('removeFilesLetGo', () => {
  test('a person who may not delete the file: what names it is not even asked', async () => {
    expect((await letGo(['a.pdf'], { asks: 'person', userId: 'ben' })).asked).toEqual([])
    expect((await letGo(['a.pdf'], { asks: 'person', userId: undefined })).asked).toEqual([])
  })

  test('a person who may: removed once nothing names it, its variants forgotten with it', async () => {
    const { asked, forgotten } = await letGo(['a.pdf', 'named.pdf'], {
      asks: 'person',
      userId: 'anna',
    })
    expect(asked).toEqual(['a.pdf', 'named.pdf'])
    expect(forgotten).toEqual(['a.pdf'])
  })

  test('one removal that fails keeps its file and leaves the others to go', async () => {
    const { forgotten } = await letGo(['broken.pdf', 'a.pdf'], {
      asks: 'nobody',
      because: 'unattended-run',
    })
    expect(forgotten).toEqual(['a.pdf'])
  })

  test('the bytes of every file removed are settled in one pass, after the last removal', async () => {
    const gone = await letGo(['a.pdf', 'broken.pdf', 'named.pdf', 'b.pdf'], {
      asks: 'nobody',
      because: 'record-deleted',
    })
    expect(gone.settled).toEqual([['a.pdf', 'b.pdf']])
  })

  test('the files of a deleted record are asked about together, a few in each transaction', async () => {
    const keys = Array.from({ length: 23 }, (_, n) => `annex-${String(n)}.pdf`)
    const gone = await letGo(keys, { asks: 'nobody', because: 'record-deleted' })
    expect(gone.together.map((some) => some.length)).toEqual([10, 10, 3])
    expect(gone.asked).toEqual(keys)
    expect(gone.settled).toEqual([keys])
    expect(gone.forgotten).toEqual(keys)
  })

  test('among files asked about together, one still named stays and its variants with it', async () => {
    const gone = await letGo(['a.pdf', 'named.pdf', 'b.pdf'], {
      asks: 'nobody',
      because: 'record-deleted',
    })
    expect(gone.together).toHaveLength(1)
    expect(gone.settled).toEqual([['a.pdf', 'b.pdf']])
    expect(gone.forgotten).toEqual(['a.pdf', 'b.pdf'])
  })

  test('a file the record names in two fields is asked about once', async () => {
    const gone = await letGo(['a.pdf', 'b.pdf', 'a.pdf'], {
      asks: 'nobody',
      because: 'record-deleted',
    })
    expect(gone.asked).toEqual(['a.pdf', 'b.pdf'])
  })

  test('no file removed: there is nothing to settle', async () => {
    const kept = await letGo(['named.pdf'], { asks: 'nobody', because: 'record-deleted' })
    expect(kept.settled).toEqual([])
  })

  test('removals that stop half way still settle the files already removed', async () => {
    const settled: (readonly string[])[] = []
    const program = removeThenSettle([file('a.pdf'), file('b.pdf'), file('c.pdf')], ({ key }) =>
      key === 'b.pdf' ? Effect.fail('unreachable') : Effect.succeed('removed' as const)
    )
    const ended = await Effect.runPromise(
      Effect.result(program).pipe(
        Effect.provideService(TableRepository, {
          settleRemovedFiles: (gone: readonly string[]) =>
            Effect.sync(() => void settled.push(gone)),
        } as unknown as TableRepository['Service']),
        withinReach(NEUTRAL_REACH)
      )
    )
    expect(ended).toMatchObject({ failure: 'unreachable' })
    expect(settled).toEqual([['a.pdf']])
  })

  test('a signature’s file leaves with its record alone', async () => {
    const undone = await letGo([SIGNATURE], { asks: 'nobody', because: 'write-undone' })
    expect(undone.asked).toEqual([])
    const purged = await letGo([SIGNATURE], { asks: 'nobody', because: 'record-deleted' })
    expect(purged.asked).toEqual([SIGNATURE])
  })
})
