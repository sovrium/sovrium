/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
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
import {
  StorageError,
  storageObjectNotFound,
  StorageService,
} from '@/application/ports/services/storage-service'
import { DatabaseError } from '@/domain/errors'
import {
  NEUTRAL_REACH,
  reachOfOrganization,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { RECORD_CAPTURE_FLOW_PREFIX } from '@/domain/models/app/signatures/signature-capture-service'
import { engineFileOpensTo } from './engine-file-owner'
import type { App } from '@/domain/models/app'

const text = (id: number, name: string) => ({ id, name, type: 'single-line-text' })

/** An app keeping signed leases, its table read as `read` says and its fields as `fields` says. */
const appOf = (
  read: 'all' | readonly string[] = ['admin', 'member'],
  fields: readonly object[] = []
): App =>
  ({
    name: 'lettings',
    auth: { strategies: [{ type: 'emailAndPassword' }] },
    signatures: [
      {
        name: 'lease',
        table: 'leases',
        output: { signedFile: 'signed_lease', proofFile: 'proof' },
      },
    ],
    tables: [
      {
        id: 1,
        name: 'leases',
        fields: [
          text(1, 'tenant'),
          text(2, 'signed_lease'),
          text(3, 'proof'),
          text(4, 'handover_mark'),
        ],
        permissions: { read, ...(fields.length === 0 ? {} : { fields }) },
      },
    ],
  }) as unknown as App

interface World {
  readonly flowName?: string
  /** The record is gone. */
  readonly purged?: boolean
  readonly failing?: boolean
  readonly reach?: OrganizationReach
  /** The organisation the request was sent in. */
  readonly sentIn?: string
  /** The bucket the file is asked for in; `contracts` when unsaid. */
  readonly bucket?: string
  /** The catalogue's rows in that bucket: a key, and who uploaded it. */
  readonly rows?: Readonly<Record<string, string | undefined>>
  /** How the session was opened. */
  readonly signInMethod?: string
}

/** A run Nadia started by hand, and nobody else's to read but an administrator. */
const NADIA_RUN = {
  id: 'run-1',
  automationName: 'snap-search',
  startedByHand: true,
  triggeredByUserId: 'nadia',
}

/** Whether `key` opens to `userId`, and what was read to say so. */
const ask = async (
  app: App,
  key: string,
  userId: string | undefined,
  world: World = {}
): Promise<{ readonly opens: boolean; readonly reads: readonly string[] }> => {
  const reads: string[] = []
  const noted = <A>(name: string, value: A) =>
    Effect.sync(() => {
      reads.push(name)
      return value
    })
  const opens = await Effect.runPromise(
    engineFileOpensTo(
      {
        ...{ app, userId, signInMethod: world.signInMethod },
        bucket: { name: world.bucket ?? 'contracts' },
      },
      key
    ).pipe(
      withinReach(world.reach ?? NEUTRAL_REACH),
      Effect.provideService(StorageService, {
        getMetadata: (stored: string) =>
          world.failing === true
            ? Effect.fail(new StorageError({ cause: new Error('connection lost') }))
            : Object.hasOwn(world.rows ?? {}, stored)
              ? noted('row', { key: stored, uploadedBy: world.rows?.[stored] })
              : Effect.fail(new StorageError({ cause: storageObjectNotFound(stored) })),
      } as unknown as StorageService['Service']),
      Effect.provideService(AutomationRunRepository, {
        findReadable: (id: string) => noted('run', id === 'run-1' ? NADIA_RUN : undefined),
      } as unknown as AutomationRunRepository['Service']),
      Effect.provideService(AutomationApprovalRepository, {
        listRunApprovers: () => noted('approvers', []),
      } as unknown as AutomationApprovalRepository['Service']),
      Effect.provideService(SignatureRequestRepository, {
        read: (requestId: string) =>
          world.failing === true
            ? Effect.fail(new DatabaseError('connection lost'))
            : noted(
                'request',
                requestId === 'r-1' || requestId === 'mark-1'
                  ? { tableName: 'leases', recordId: '7', flowName: world.flowName ?? 'lease' }
                  : undefined
              ),
        organizationOf: () => noted('organisation', world.sentIn),
      } as unknown as SignatureRequestRepository['Service']),
      Effect.provideService(TableRepository, {
        getRecord: () =>
          noted('record', world.purged === true ? null : { id: '7', tenant: 'Ada Morel' }),
      } as unknown as TableRepository['Service']),
      Effect.provideService(AuthRepository, {
        isActiveUser: () => noted('active', true),
        getUserRole: (id: string) => noted('role', id === 'ada' ? 'admin' : id),
        getUserGroups: () => noted('groups', []),
        findUserEmailById: () => noted('email', undefined),
      } as unknown as AuthRepository['Service']),
      Effect.provideService(DataSourceRepository, {
        fetchUserAssignments: () => Effect.succeed([]),
        fetchUserAccessRoles: () => Effect.succeed([]),
      } as unknown as DataSourceRepository['Service'])
    )
  )
  return { opens, reads }
}

const SIGNED = 'signature-evidence/requests/r-1/signed.pdf'
const PROOF = 'signature-evidence/requests/r-1/proof.pdf'
const MARK = 'signature-evidence/mark-1.png'

const opens = async (...asked: Parameters<typeof ask>) => (await ask(...asked)).opens

describe('engineFileOpensTo — a file no feature keeps', () => {
  test('is left to its bucket, nothing read', async () => {
    expect(await ask(appOf(), 'leases/plan.pdf', undefined)).toEqual({ opens: true, reads: [] })
  })
})

describe('engineFileOpensTo — a chat or comment file', () => {
  test('is served by its own route only, an administrator included', async () => {
    for (const key of ['ai-chat/0f5c', 'record-comments/0f5c/quote.pdf']) {
      expect(await ask(appOf(), key, 'ada')).toEqual({ opens: false, reads: [] })
    }
  })
})

describe('engineFileOpensTo — a signing file', () => {
  test('opens for whoever reads the record and the field it is in', async () => {
    const app = appOf(['admin', 'member'])
    expect(await opens(app, SIGNED, 'member')).toBe(true)
    expect(await opens(app, PROOF, 'member')).toBe(true)
    expect(await opens(app, SIGNED, 'viewer')).toBe(false)
    expect(await opens(app, SIGNED, undefined)).toBe(false)
  })

  test('opens for a visitor where the table is read by everyone', async () => {
    expect(await opens(appOf('all'), SIGNED, undefined)).toBe(true)
    // An account id the engine reserves for nobody is a visitor too.
    expect(await opens(appOf('all'), SIGNED, 'guest')).toBe(true)
  })

  test('follows its own field: withheld from her, the file is too', async () => {
    const withheld = appOf(['admin', 'member'], [{ field: 'signed_lease', read: ['admin'] }])
    expect(await opens(withheld, SIGNED, 'member')).toBe(false)
    expect(await opens(withheld, PROOF, 'member')).toBe(true)
    expect(await opens(withheld, SIGNED, 'ada')).toBe(true)
  })

  test('a mark captured on a record follows the signature field it was given in', async () => {
    const flowName = `${RECORD_CAPTURE_FLOW_PREFIX}handover_mark`
    expect(await opens(appOf(), MARK, 'member', { flowName })).toBe(true)
    const withheld = appOf(['admin', 'member'], [{ field: 'handover_mark', read: ['admin'] }])
    expect(await opens(withheld, MARK, 'member', { flowName })).toBe(false)
    // The mark of a request sent to a signer was written for no field.
    expect(await opens(appOf(), MARK, 'member')).toBe(false)
  })

  test('every spelling of its key is judged as one file', async () => {
    const key = 'Signature-Evidence/Requests/r-1/Signed.PDF'
    expect(await opens(appOf(), key, 'member')).toBe(true)
    expect(await opens(appOf(), key, 'viewer')).toBe(false)
  })

  test("is an administrator's once its record or its flow is gone", async () => {
    for (const world of [{ purged: true }, { flowName: 'retired' }]) {
      expect(await opens(appOf('all'), SIGNED, undefined, world)).toBe(false)
      expect(await opens(appOf(), SIGNED, 'member', world)).toBe(false)
      expect(await opens(appOf(), SIGNED, 'ada', world)).toBe(true)
    }
  })

  test("the files written for no field are an administrator's", async () => {
    for (const name of ['requests/r-1/document.pdf', 'requests/r-1/evidence.json', 'notes.txt']) {
      const key = `signature-evidence/${name}`
      expect(await opens(appOf('all'), key, undefined)).toBe(false)
      expect(await opens(appOf(), key, 'member')).toBe(false)
      expect(await opens(appOf(), key, 'ada')).toBe(true)
    }
  })

  test('an administrator held to one organisation reads the requests sent in it', async () => {
    const app = {
      ...appOf(['admin']),
      auth: { strategies: [{ type: 'emailAndPassword' }], organizations: {} },
    } as unknown as App
    const reach = reachOfOrganization(app, { id: 'org-a' })
    const asked = (sentIn: string) => opens(app, SIGNED, 'ada', { reach, sentIn, purged: true })
    expect(await asked('org-a')).toBe(true)
    expect(await asked('org-b')).toBe(false)
  })

  test('a lookup that fails opens it to nobody but an administrator', async () => {
    expect(await opens(appOf('all'), SIGNED, undefined, { failing: true })).toBe(false)
    expect(await opens(appOf(), SIGNED, 'member', { failing: true })).toBe(false)
    expect(await opens(appOf(), SIGNED, 'ada', { failing: true })).toBe(true)
  })

  test('asks an administrator her role and nothing else', async () => {
    expect((await ask(appOf(), SIGNED, 'ada')).reads).toEqual(['role'])
  })

  test('reads the request and the record once for anyone else', async () => {
    expect((await ask(appOf('all'), SIGNED, undefined)).reads).toEqual(['request', 'record'])
    const { reads } = await ask(appOf(), SIGNED, 'member')
    for (const name of ['request', 'record']) {
      expect(reads.filter((read) => read === name)).toHaveLength(1)
    }
  })
})

describe('engineFileOpensTo — a browser screenshot', () => {
  const PICTURE = 'browser-runs/run-1/01-home.png'
  const kept = { bucket: 'system', rows: { [PICTURE]: undefined } }

  test('in the system bucket opens for whoever reads its run', async () => {
    expect(await opens(appOf(), PICTURE, 'nadia', kept)).toBe(true)
    expect(await opens(appOf(), PICTURE, 'ada', kept)).toBe(true)
    expect(await opens(appOf(), PICTURE, 'hugo', kept)).toBe(false)
    expect(await opens(appOf(), PICTURE, undefined, kept)).toBe(false)
  })

  test('is read by an administrator on the session that reads her the run', async () => {
    const base = appOf()
    const app = { ...base, auth: { ...base.auth, passkeys: { requireForAdmin: true } } } as App
    expect(await opens(app, PICTURE, 'ada', kept)).toBe(false)
    expect(await opens(app, PICTURE, 'ada', { ...kept, signInMethod: 'passkey' })).toBe(true)
    expect(await opens(app, PICTURE, 'nadia', kept)).toBe(true)
  })

  test('opens to nobody once its run is gone', async () => {
    const key = 'browser-runs/run-9/01-home.png'
    const world = { bucket: 'system', rows: { [key]: undefined } }
    expect(await opens(appOf(), key, 'ada', world)).toBe(false)
  })

  test('in a bucket the author named is left to that bucket, nothing read', async () => {
    const world = { bucket: 'captures', rows: { [PICTURE]: undefined } }
    expect(await ask(appOf(), PICTURE, 'hugo', world)).toEqual({ opens: true, reads: [] })
  })

  test('a file an app stored beside them is left to the bucket', async () => {
    const rows = { [PICTURE]: 'hugo', 'browser-runs/plan.pdf': undefined }
    for (const key of Object.keys(rows)) {
      expect(await opens(appOf(), key, 'hugo', { bucket: 'system', rows })).toBe(true)
    }
  })

  test('a key nothing is stored under is left to the bucket, the run read all the same', async () => {
    const { opens: open, reads } = await ask(appOf(), PICTURE, 'hugo', { bucket: 'system' })
    expect(open).toBe(true)
    expect(reads).toContain('run')
  })

  test('a lookup that fails opens it to nobody', async () => {
    expect(await opens(appOf(), PICTURE, 'nadia', { ...kept, failing: true })).toBe(false)
  })
})
